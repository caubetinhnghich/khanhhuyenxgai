create table if not exists public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  created_at timestamptz not null default now()
);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), '')
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;

create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (char_length(title) between 3 and 160),
  description text not null default '' check (char_length(description) <= 2000),
  subject text not null check (subject in ('math', 'vietnamese')),
  grade smallint not null check (grade between 1 and 5),
  semester smallint not null check (semester between 1 and 2),
  exam_type text not null check (exam_type in ('practice', 'midterm', 'final', 'other')),
  school_year text not null check (school_year ~ '^[0-9]{4}-[0-9]{4}$'),
  source text not null default '' check (char_length(source) <= 160),
  status text not null default 'pending_review'
    check (status in ('draft', 'pending_review', 'published', 'hidden', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists exams_public_search_idx
  on public.exams (status, subject, grade, semester, created_at desc);
create index if not exists exams_owner_idx
  on public.exams (owner_id, created_at desc);

create table if not exists public.source_files (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null unique references public.exams (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  object_path text not null unique,
  original_name text not null check (char_length(original_name) <= 200),
  content_type text not null check (content_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 10485760),
  content_sha256 text not null unique check (content_sha256 ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  reporter_id uuid references auth.users (id) on delete set null,
  reason text not null check (char_length(reason) between 5 and 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by uuid references auth.users (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reports_status_created_idx on public.reports (status, created_at desc);

create table if not exists public.moderation_events (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references auth.users (id) on delete restrict,
  exam_id uuid,
  action text not null check (action in ('approve', 'reject', 'hide', 'delete')),
  note text not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.exams enable row level security;
alter table public.source_files enable row level security;
alter table public.reports enable row level security;
alter table public.moderation_events enable row level security;

drop policy if exists "profiles_read_self_or_admin" on public.profiles;
create policy "profiles_read_self_or_admin" on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "exams_read_published_owner_admin" on public.exams;
create policy "exams_read_published_owner_admin" on public.exams
  for select to anon, authenticated
  using (status = 'published' or owner_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists "members_submit_exams_for_review" on public.exams;
create policy "members_submit_exams_for_review" on public.exams
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and status = 'pending_review'
    and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.role = 'member')
  );

drop policy if exists "owners_edit_unpublished_exams" on public.exams;
create policy "owners_edit_unpublished_exams" on public.exams
  for update to authenticated
  using (owner_id = (select auth.uid()) and status in ('draft', 'pending_review'))
  with check (owner_id = (select auth.uid()) and status in ('draft', 'pending_review'));

drop policy if exists "owners_delete_unpublished_exams" on public.exams;
create policy "owners_delete_unpublished_exams" on public.exams
  for delete to authenticated
  using (owner_id = (select auth.uid()) and status in ('draft', 'pending_review'));

drop policy if exists "admins_manage_exams" on public.exams;
create policy "admins_manage_exams" on public.exams
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "source_files_read_authorized" on public.source_files;
create policy "source_files_read_authorized" on public.source_files
  for select to anon, authenticated
  using (
    owner_id = (select auth.uid())
    or (select public.is_admin())
    or exists (
      select 1 from public.exams e
      where e.id = exam_id and e.status = 'published'
    )
  );

drop policy if exists "members_add_own_exam_files" on public.source_files;
create policy "members_add_own_exam_files" on public.source_files
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.exams e
      where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'pending_review'
    )
  );

drop policy if exists "admins_manage_source_files" on public.source_files;
create policy "admins_manage_source_files" on public.source_files
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "reports_create_for_published_exam" on public.reports;
create policy "reports_create_for_published_exam" on public.reports
  for insert to anon, authenticated
  with check (
    (reporter_id is null or reporter_id = (select auth.uid()))
    and exists (select 1 from public.exams e where e.id = exam_id and e.status = 'published')
  );

drop policy if exists "admins_manage_reports" on public.reports;
create policy "admins_manage_reports" on public.reports
  for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists "admins_read_moderation_events" on public.moderation_events;
create policy "admins_read_moderation_events" on public.moderation_events
  for select to authenticated
  using ((select public.is_admin()));
drop policy if exists "admins_create_moderation_events" on public.moderation_events;
create policy "admins_create_moderation_events" on public.moderation_events
  for insert to authenticated
  with check (admin_id = (select auth.uid()) and (select public.is_admin()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-files',
  'exam-files',
  false,
  10485760,
  array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "exam_files_owner_upload" on storage.objects;
create policy "exam_files_owner_upload" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'exam-files'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "exam_files_authorized_read" on storage.objects;
create policy "exam_files_authorized_read" on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'exam-files'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
      or exists (
        select 1
        from public.source_files sf
        join public.exams e on e.id = sf.exam_id
        where sf.object_path = name and e.status = 'published'
      )
    )
  );

drop policy if exists "exam_files_owner_delete" on storage.objects;
create policy "exam_files_owner_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'exam-files'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
    )
  );
