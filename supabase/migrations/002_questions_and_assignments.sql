alter table public.exams
  add column if not exists duration_minutes smallint not null default 40
    check (duration_minutes between 5 and 240),
  add column if not exists total_points numeric(5, 2) not null default 10
    check (total_points > 0 and total_points <= 10),
  add column if not exists level_distribution jsonb not null
    default '{"recognition":50,"comprehension":30,"application":20}'::jsonb,
  add column if not exists header jsonb not null default '{}'::jsonb,
  add column if not exists generation_source text not null default 'manual'
    check (generation_source in ('manual', 'math_template', 'ai_pdf'));

drop policy if exists "members_create_draft_exams" on public.exams;
create policy "members_create_draft_exams" on public.exams
  for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and status = 'draft'
    and exists (select 1 from public.profiles p where p.user_id = (select auth.uid()) and p.role = 'member')
  );

create table if not exists public.curriculum_topics (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (subject in ('math', 'vietnamese')),
  grade smallint not null check (grade between 1 and 5),
  semester smallint not null check (semester between 1 and 2),
  slug text not null,
  name text not null,
  description text not null default '',
  active boolean not null default true,
  curriculum_version text not null default 'GDPT2018',
  unique (subject, grade, semester, slug)
);

create table if not exists public.question_templates (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.curriculum_topics (id) on delete restrict,
  template_key text not null,
  prompt_template text not null,
  parameter_schema jsonb not null default '{}'::jsonb,
  answer_handler_key text not null,
  question_type text not null check (question_type in ('multiple_choice', 'short_answer', 'written')),
  difficulty_level text not null check (difficulty_level in ('recognition', 'comprehension', 'application')),
  active boolean not null default true,
  unique (topic_id, template_key)
);

create table if not exists public.exam_questions (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  topic_id uuid references public.curriculum_topics (id) on delete set null,
  template_id uuid references public.question_templates (id) on delete set null,
  template_key text,
  sequence_number smallint not null check (sequence_number between 1 and 200),
  question_type text not null check (question_type in ('multiple_choice', 'short_answer', 'written')),
  difficulty_level text not null check (difficulty_level in ('recognition', 'comprehension', 'application')),
  stimulus text not null default '',
  prompt text not null check (char_length(prompt) between 1 and 5000),
  choices jsonb not null default '[]'::jsonb check (jsonb_typeof(choices) = 'array'),
  correct_answer jsonb,
  explanation text not null default '',
  rubric jsonb not null default '{}'::jsonb,
  points numeric(5, 2) not null check (points > 0 and points <= 10),
  parameters jsonb not null default '{}'::jsonb,
  normalized_content text not null,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  number_set_hash text,
  created_at timestamptz not null default now(),
  unique (exam_id, sequence_number)
);
create index if not exists exam_questions_exam_idx on public.exam_questions (exam_id, sequence_number);
create index if not exists exam_questions_hash_idx on public.exam_questions (content_hash);

create table if not exists public.exam_matrices (
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references public.exams (id) on delete cascade,
  topic_id uuid references public.curriculum_topics (id) on delete set null,
  topic_name text not null,
  difficulty_level text not null check (difficulty_level in ('recognition', 'comprehension', 'application')),
  question_count smallint not null check (question_count > 0),
  points numeric(5, 2) not null check (points > 0 and points <= 10),
  unique (exam_id, topic_name, difficulty_level)
);

create table if not exists public.generation_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  usage_date date not null default (now() at time zone 'utc')::date,
  request_count smallint not null default 0 check (request_count between 1 and 100),
  primary key (user_id, usage_date)
);

create or replace function public.consume_generation_quota()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  insert into public.generation_usage (user_id, usage_date, request_count)
  values ((select auth.uid()), (now() at time zone 'utc')::date, 1)
  on conflict (user_id, usage_date)
  do update set request_count = public.generation_usage.request_count + 1
  where public.generation_usage.request_count < 100
  returning request_count into v_count;

  if v_count is null then
    raise exception 'Daily generation limit reached' using errcode = 'P0001';
  end if;
  return 100 - v_count;
end;
$$;

create table if not exists public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  subject text not null check (subject in ('math', 'vietnamese')),
  grade smallint not null check (grade between 1 and 5),
  semester smallint not null check (semester between 1 and 2),
  source_path text not null,
  source_sha256 text not null check (source_sha256 ~ '^[a-f0-9]{64}$'),
  status text not null default 'processing'
    check (status in ('processing', 'completed', 'rejected', 'failed')),
  result_exam_id uuid references public.exams (id) on delete set null,
  error_message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists generation_jobs_owner_idx on public.generation_jobs (owner_id, created_at desc);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  school_year text not null check (school_year ~ '^[0-9]{4}-[0-9]{4}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.assignments (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  exam_id uuid not null references public.exams (id) on delete restrict,
  access_code text not null unique check (access_code ~ '^[A-Z0-9]{6,12}$'),
  due_at timestamptz,
  status text not null default 'active' check (status in ('active', 'closed')),
  show_score_on_submit boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists assignments_owner_idx on public.assignments (owner_id, created_at desc);

create table if not exists public.assignment_questions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  source_question_id uuid references public.exam_questions (id) on delete set null,
  sequence_number smallint not null check (sequence_number between 1 and 200),
  question_type text not null check (question_type in ('multiple_choice', 'short_answer', 'written')),
  difficulty_level text not null check (difficulty_level in ('recognition', 'comprehension', 'application')),
  stimulus text not null default '',
  prompt text not null check (char_length(prompt) between 1 and 5000),
  choices jsonb not null default '[]'::jsonb check (jsonb_typeof(choices) = 'array'),
  correct_answer jsonb,
  rubric jsonb not null default '{}'::jsonb,
  points numeric(5, 2) not null check (points > 0 and points <= 10),
  template_key text,
  parameters jsonb not null default '{}'::jsonb,
  normalized_content text not null,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  number_set_hash text,
  unique (assignment_id, sequence_number)
);

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  student_label text not null check (char_length(student_label) between 1 and 80),
  access_token_hash text not null check (access_token_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  auto_score numeric(6, 2),
  manual_score numeric(6, 2),
  teacher_feedback text not null default ''
);
create index if not exists submissions_assignment_idx on public.submissions (assignment_id, started_at desc);

create table if not exists public.submission_answers (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions (id) on delete cascade,
  assignment_question_id uuid not null references public.assignment_questions (id) on delete cascade,
  answer_payload jsonb,
  auto_points numeric(5, 2),
  manual_points numeric(5, 2),
  feedback text not null default '',
  graded_by uuid references auth.users (id) on delete set null,
  graded_at timestamptz,
  unique (submission_id, assignment_question_id)
);

create or replace function public.grade_submission_answer(
  p_submission_id uuid,
  p_assignment_question_id uuid,
  p_manual_points numeric,
  p_feedback text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner_id uuid;
  v_max_points numeric;
  v_question_type text;
  v_auto_score numeric;
  v_manual_score numeric;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  select a.owner_id, aq.points, aq.question_type
  into v_owner_id, v_max_points, v_question_type
  from public.submissions s
  join public.assignments a on a.id = s.assignment_id
  join public.assignment_questions aq on aq.assignment_id = a.id
  where s.id = p_submission_id and aq.id = p_assignment_question_id and s.status = 'submitted';

  if not found or (v_owner_id <> auth.uid() and not public.is_admin()) then
    raise exception 'Submission or question not available' using errcode = 'P0002';
  end if;
  if v_question_type = 'multiple_choice'
    or p_manual_points is null
    or p_manual_points < 0
    or p_manual_points > v_max_points
    or char_length(coalesce(p_feedback, '')) > 1000 then
    raise exception 'Invalid manual grade' using errcode = '22023';
  end if;

  update public.submission_answers
  set manual_points = p_manual_points,
      feedback = coalesce(p_feedback, ''),
      graded_by = auth.uid(),
      graded_at = now()
  where submission_id = p_submission_id
    and assignment_question_id = p_assignment_question_id;

  select coalesce(sum(sa.auto_points), 0), coalesce(sum(sa.manual_points), 0)
  into v_auto_score, v_manual_score
  from public.submission_answers sa
  where sa.submission_id = p_submission_id;

  update public.submissions
  set manual_score = v_manual_score
  where id = p_submission_id;

  return jsonb_build_object(
    'auto_score', v_auto_score,
    'manual_score', v_manual_score,
    'total_score', v_auto_score + v_manual_score
  );
end;
$$;

create table if not exists public.delivered_questions (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null references public.classes (id) on delete cascade,
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  assignment_question_id uuid not null references public.assignment_questions (id) on delete cascade,
  content_hash text not null check (content_hash ~ '^[a-f0-9]{64}$'),
  normalized_content text not null,
  template_key text,
  number_set_hash text,
  parameters jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (class_id, content_hash),
  unique (class_id, number_set_hash)
);
create index if not exists delivered_questions_class_idx on public.delivered_questions (class_id, created_at desc);

insert into public.curriculum_topics (subject, grade, semester, slug, name)
values
  ('math',1,1,'numbers-to-10','Số và phép tính trong phạm vi 10'),
  ('math',1,1,'shapes-and-position','Hình học và định hướng không gian'),
  ('math',1,1,'practical-problems','Bài toán thực tế'),
  ('math',1,2,'numbers-to-100','Số và phép tính trong phạm vi 100'),
  ('math',1,2,'measurement-time','Đo lường và thời gian'),
  ('math',1,2,'practical-problems','Bài toán thực tế'),
  ('math',2,1,'numbers-to-1000','Số và phép tính trong phạm vi 1000'),
  ('math',2,1,'measurement','Đo lường'),
  ('math',2,1,'practical-problems','Bài toán thực tế'),
  ('math',2,2,'multiplication-division','Nhân và chia'),
  ('math',2,2,'shapes-measurement','Hình học và đo lường'),
  ('math',2,2,'practical-problems','Bài toán thực tế'),
  ('math',3,1,'numbers-to-10000','Số và phép tính trong phạm vi 10 000'),
  ('math',3,1,'multiplication-division','Nhân và chia'),
  ('math',3,1,'measurement','Đo lường'),
  ('math',3,2,'numbers-to-100000','Số và phép tính trong phạm vi 100 000'),
  ('math',3,2,'geometry-measurement','Hình học và đo lường'),
  ('math',3,2,'practical-problems','Bài toán thực tế'),
  ('math',4,1,'large-numbers','Số tự nhiên và phép tính'),
  ('math',4,1,'geometry','Hình học'),
  ('math',4,1,'practical-problems','Bài toán thực tế'),
  ('math',4,2,'fractions','Phân số và phép tính'),
  ('math',4,2,'area-measurement','Diện tích và đo lường'),
  ('math',4,2,'practical-problems','Bài toán thực tế'),
  ('math',5,1,'fractions-decimals','Phân số và số thập phân'),
  ('math',5,1,'operations-decimals','Các phép tính với số thập phân'),
  ('math',5,1,'practical-problems','Bài toán thực tế'),
  ('math',5,2,'percentages','Tỉ số phần trăm'),
  ('math',5,2,'geometry-volume','Hình học và thể tích'),
  ('math',5,2,'practical-problems','Bài toán thực tế'),
  ('vietnamese',1,1,'read-and-understand','Đọc và hiểu văn bản ngắn'),
  ('vietnamese',1,1,'sounds-and-spelling','Âm, vần và chính tả cơ bản'),
  ('vietnamese',1,1,'writing','Viết chữ, từ và câu ngắn'),
  ('vietnamese',1,2,'read-and-understand','Đọc và hiểu văn bản'),
  ('vietnamese',1,2,'vocabulary-and-sentences','Từ ngữ và câu'),
  ('vietnamese',1,2,'writing','Viết câu và đoạn ngắn'),
  ('vietnamese',2,1,'read-and-understand','Đọc và hiểu văn bản'),
  ('vietnamese',2,1,'vocabulary-and-sentences','Từ ngữ và câu'),
  ('vietnamese',2,1,'spelling-writing','Chính tả và viết đoạn'),
  ('vietnamese',2,2,'read-and-understand','Đọc và hiểu văn bản'),
  ('vietnamese',2,2,'grammar','Kiến thức tiếng Việt'),
  ('vietnamese',2,2,'writing','Viết đoạn ngắn'),
  ('vietnamese',3,1,'read-and-understand','Đọc hiểu truyện và văn bản thông tin'),
  ('vietnamese',3,1,'vocabulary-grammar','Từ ngữ và câu'),
  ('vietnamese',3,1,'spelling-writing','Chính tả và viết đoạn'),
  ('vietnamese',3,2,'read-and-understand','Đọc hiểu văn bản'),
  ('vietnamese',3,2,'grammar','Kiến thức tiếng Việt'),
  ('vietnamese',3,2,'writing','Viết đoạn văn'),
  ('vietnamese',4,1,'read-and-understand','Đọc hiểu truyện, thơ và văn bản thông tin'),
  ('vietnamese',4,1,'vocabulary-grammar','Từ ngữ và ngữ pháp'),
  ('vietnamese',4,1,'writing','Viết bài văn theo yêu cầu'),
  ('vietnamese',4,2,'read-and-understand','Đọc hiểu văn bản'),
  ('vietnamese',4,2,'grammar','Kiến thức tiếng Việt'),
  ('vietnamese',4,2,'writing','Viết bài văn'),
  ('vietnamese',5,1,'read-and-understand','Đọc hiểu truyện, thơ và văn bản thông tin'),
  ('vietnamese',5,1,'vocabulary-grammar','Từ ngữ và ngữ pháp'),
  ('vietnamese',5,1,'writing','Viết bài văn'),
  ('vietnamese',5,2,'read-and-understand','Đọc hiểu và cảm thụ văn bản'),
  ('vietnamese',5,2,'grammar','Kiến thức tiếng Việt'),
  ('vietnamese',5,2,'writing','Viết bài văn theo mục đích')
on conflict (subject, grade, semester, slug) do nothing;

insert into public.question_templates
  (topic_id, template_key, prompt_template, parameter_schema, answer_handler_key, question_type, difficulty_level)
select t.id, template.template_key, template.prompt_template, template.parameter_schema,
       template.answer_handler_key, template.question_type, template.difficulty_level
from public.curriculum_topics t
cross join (values
  ('add_within_range','Tính: {a} + {b} = ?','{"parameters":["a","b"],"nonNegative":true}'::jsonb,'add','multiple_choice','recognition'),
  ('subtract_within_range','Tính: {a} - {b} = ?','{"parameters":["a","b"],"nonNegative":true}'::jsonb,'subtract','multiple_choice','recognition'),
  ('find_missing_addend','Tìm số thích hợp: {a} + ? = {total}','{"parameters":["a","total"],"nonNegative":true}'::jsonb,'missing_addend','short_answer','comprehension'),
  ('multiply_small','Tính: {a} × {b} = ?','{"parameters":["a","b"],"nonNegative":true}'::jsonb,'multiply','multiple_choice','recognition'),
  ('divide_exact','Tính: {dividend} ÷ {divisor} = ?','{"parameters":["dividend","divisor"],"remainder":0}'::jsonb,'divide_exact','multiple_choice','comprehension'),
  ('rectangle_perimeter','Hình chữ nhật có chiều dài {length} cm và chiều rộng {width} cm. Tính chu vi hình chữ nhật.','{"parameters":["length","width"],"unit":"cm"}'::jsonb,'rectangle_perimeter','short_answer','comprehension'),
  ('rectangle_area','Hình chữ nhật có chiều dài {length} cm và chiều rộng {width} cm. Tính diện tích hình chữ nhật.','{"parameters":["length","width"],"unit":"cm"}'::jsonb,'rectangle_area','short_answer','application'),
  ('word_problem_add','Một cửa hàng có {a} món đồ, sau đó nhận thêm {b} món. Hỏi cửa hàng có tất cả bao nhiêu món đồ?','{"parameters":["a","b"],"nonNegative":true}'::jsonb,'word_problem_add','multiple_choice','application')
) as template(template_key, prompt_template, parameter_schema, answer_handler_key, question_type, difficulty_level)
where t.subject = 'math'
  and (
    (template.template_key in ('add_within_range','subtract_within_range','find_missing_addend')
      and t.slug in ('numbers-to-10','numbers-to-100','numbers-to-1000','numbers-to-10000','numbers-to-100000','large-numbers','practical-problems'))
    or (template.template_key in ('multiply_small','divide_exact')
      and t.slug in ('multiplication-division','numbers-to-1000','numbers-to-10000','numbers-to-100000','large-numbers'))
    or (template.template_key in ('rectangle_perimeter','rectangle_area')
      and t.slug in ('geometry','geometry-measurement','area-measurement','geometry-volume'))
    or (template.template_key = 'word_problem_add' and t.slug = 'practical-problems')
  )
on conflict (topic_id, template_key) do nothing;

alter table public.curriculum_topics enable row level security;
alter table public.question_templates enable row level security;
alter table public.exam_questions enable row level security;
alter table public.exam_matrices enable row level security;
alter table public.generation_usage enable row level security;
alter table public.generation_jobs enable row level security;
alter table public.classes enable row level security;
alter table public.assignments enable row level security;
alter table public.assignment_questions enable row level security;
alter table public.submissions enable row level security;
alter table public.submission_answers enable row level security;
alter table public.delivered_questions enable row level security;

create policy "curriculum_topics_read_all" on public.curriculum_topics
  for select to anon, authenticated using (active);
create policy "admins_manage_curriculum_topics" on public.curriculum_topics
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));
create policy "question_templates_read_all" on public.question_templates
  for select to anon, authenticated using (active);
create policy "admins_manage_question_templates" on public.question_templates
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "exam_questions_read_owner_admin" on public.exam_questions
  for select to authenticated
  using (
    exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );
create policy "exam_questions_insert_owner_draft" on public.exam_questions
  for insert to authenticated
  with check (
    exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft')
  );
create policy "exam_questions_update_owner_draft" on public.exam_questions
  for update to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'))
  with check (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'));
create policy "exam_questions_delete_owner_draft" on public.exam_questions
  for delete to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'));
create policy "admins_manage_exam_questions" on public.exam_questions
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "exam_matrices_read_owner_admin" on public.exam_matrices
  for select to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid())) or (select public.is_admin()));
create policy "exam_matrices_insert_owner_draft" on public.exam_matrices
  for insert to authenticated
  with check (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'));
create policy "exam_matrices_update_owner_draft" on public.exam_matrices
  for update to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'))
  with check (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'));
create policy "exam_matrices_delete_owner_draft" on public.exam_matrices
  for delete to authenticated
  using (exists (select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid()) and e.status = 'draft'));
create policy "admins_manage_exam_matrices" on public.exam_matrices
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "generation_usage_read_self" on public.generation_usage
  for select to authenticated using (user_id = (select auth.uid()));
create policy "generation_jobs_read_owner_admin" on public.generation_jobs
  for select to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()));
create policy "generation_jobs_insert_owner" on public.generation_jobs
  for insert to authenticated with check (owner_id = (select auth.uid()) and status = 'processing');
create policy "generation_jobs_update_owner" on public.generation_jobs
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy "admins_manage_generation_jobs" on public.generation_jobs
  for all to authenticated using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "classes_manage_owner" on public.classes
  for all to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (owner_id = (select auth.uid()) or (select public.is_admin()));
create policy "assignments_manage_owner" on public.assignments
  for all to authenticated using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (
    (owner_id = (select auth.uid()) and exists (
      select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid())
    ) and exists (
      select 1 from public.exams e where e.id = exam_id and e.owner_id = (select auth.uid())
    ))
    or (select public.is_admin())
  );
create policy "assignment_questions_read_teacher" on public.assignment_questions
  for select to authenticated using (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );
create policy "assignment_questions_write_teacher" on public.assignment_questions
  for all to authenticated using (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  ) with check (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );
create policy "submissions_read_teacher" on public.submissions
  for select to authenticated using (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );
create policy "submission_answers_read_teacher" on public.submission_answers
  for select to authenticated using (
    exists (
      select 1 from public.submissions s
      join public.assignments a on a.id = s.assignment_id
      where s.id = submission_id and a.owner_id = (select auth.uid())
    )
    or (select public.is_admin())
  );
create policy "delivered_questions_read_teacher" on public.delivered_questions
  for select to authenticated using (
    exists (select 1 from public.classes c where c.id = class_id and c.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );
create policy "delivered_questions_write_teacher" on public.delivered_questions
  for all to authenticated using (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  ) with check (
    exists (select 1 from public.assignments a where a.id = assignment_id and a.owner_id = (select auth.uid()))
    or (select public.is_admin())
  );

create or replace function public.start_assignment(
  p_access_code text,
  p_student_label text,
  p_access_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignment_id uuid;
  v_submission_id uuid;
begin
  if p_student_label is null or char_length(trim(p_student_label)) < 1 or char_length(trim(p_student_label)) > 80
    or p_access_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid submission details' using errcode = '22023';
  end if;
  select a.id into v_assignment_id
  from public.assignments a
  where a.access_code = upper(trim(p_access_code))
    and a.status = 'active'
    and (a.due_at is null or a.due_at > now());
  if v_assignment_id is null then
    raise exception 'Assignment not available' using errcode = 'P0002';
  end if;
  insert into public.submissions (assignment_id, student_label, access_token_hash)
  values (v_assignment_id, trim(p_student_label), p_access_token_hash)
  returning id into v_submission_id;
  return v_submission_id;
end;
$$;

create or replace function public.get_assignment_questions(
  p_access_code text,
  p_submission_id uuid,
  p_access_token_hash text
)
returns table (
  question_id uuid,
  sequence_number smallint,
  question_type text,
  stimulus text,
  prompt text,
  choices jsonb,
  points numeric
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.submissions s
    join public.assignments a on a.id = s.assignment_id
    where s.id = p_submission_id
      and s.access_token_hash = p_access_token_hash
      and a.access_code = upper(trim(p_access_code))
      and a.status = 'active'
      and s.status = 'in_progress'
  ) then
    raise exception 'Submission not available' using errcode = 'P0002';
  end if;

  return query
  select q.id, q.sequence_number, q.question_type, q.stimulus, q.prompt, q.choices, q.points
  from public.assignment_questions q
  join public.submissions s on s.assignment_id = q.assignment_id
  where s.id = p_submission_id
  order by q.sequence_number;
end;
$$;

create or replace function public.submit_assignment(
  p_access_code text,
  p_submission_id uuid,
  p_access_token_hash text,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_submission public.submissions%rowtype;
  v_assignment public.assignments%rowtype;
  v_question public.assignment_questions%rowtype;
  v_user_answer jsonb;
  v_auto_points numeric(6,2);
  v_total numeric(6,2) := 0;
  v_manual_count integer := 0;
begin
  if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) > 200 then
    raise exception 'Invalid answers' using errcode = '22023';
  end if;
  select s.* into v_submission
  from public.submissions s
  where s.id = p_submission_id and s.access_token_hash = p_access_token_hash
  for update;
  if not found or v_submission.status <> 'in_progress' then
    raise exception 'Submission not available' using errcode = 'P0002';
  end if;
  select a.* into v_assignment
  from public.assignments a
  where a.id = v_submission.assignment_id
    and a.access_code = upper(trim(p_access_code))
    and a.status = 'active'
    and (a.due_at is null or a.due_at >= now());
  if not found then
    raise exception 'Assignment closed or expired' using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_answers) item(value)
    where jsonb_typeof(item.value) <> 'object'
      or item.value ->> 'question_id' is null
      or not exists (
        select 1 from public.assignment_questions q
        where q.id::text = item.value ->> 'question_id'
          and q.assignment_id = v_assignment.id
      )
  ) then
    raise exception 'Answer references an unknown question' using errcode = '22023';
  end if;

  for v_question in
    select q.* from public.assignment_questions q
    where q.assignment_id = v_assignment.id
    order by q.sequence_number
  loop
    select item.value -> 'answer' into v_user_answer
    from jsonb_array_elements(p_answers) item(value)
    where item.value ->> 'question_id' = v_question.id::text
    limit 1;

    if v_question.question_type = 'multiple_choice' then
      v_auto_points := case
        when v_user_answer is not null and v_user_answer = v_question.correct_answer then v_question.points
        else 0
      end;
      v_total := v_total + v_auto_points;
    else
      v_auto_points := null;
      v_manual_count := v_manual_count + 1;
    end if;

    insert into public.submission_answers (submission_id, assignment_question_id, answer_payload, auto_points)
    values (v_submission.id, v_question.id, v_user_answer, v_auto_points)
    on conflict (submission_id, assignment_question_id)
    do update set answer_payload = excluded.answer_payload, auto_points = excluded.auto_points;
  end loop;

  update public.submissions
  set status = 'submitted', submitted_at = now(), auto_score = v_total
  where id = v_submission.id;

  return jsonb_build_object(
    'submitted', true,
    'score', case when v_assignment.show_score_on_submit and v_manual_count = 0 then v_total else null end,
    'manual_grading_pending', v_manual_count > 0
  );
end;
$$;

revoke all on function public.start_assignment(text,text,text) from public;
revoke all on function public.get_assignment_questions(text,uuid,text) from public;
revoke all on function public.submit_assignment(text,uuid,text,jsonb) from public;
revoke all on function public.grade_submission_answer(uuid,uuid,numeric,text) from public;
grant execute on function public.start_assignment(text,text,text) to anon, authenticated;
grant execute on function public.get_assignment_questions(text,uuid,text) to anon, authenticated;
grant execute on function public.submit_assignment(text,uuid,text,jsonb) to anon, authenticated;
grant execute on function public.grade_submission_answer(uuid,uuid,numeric,text) to authenticated;
revoke all on function public.consume_generation_quota() from public;
grant execute on function public.consume_generation_quota() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('generation-inputs', 'generation-inputs', false, 10485760, array['application/pdf'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "generation_input_owner_upload" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'generation-inputs' and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "generation_input_owner_read_delete" on storage.objects
  for select to authenticated using (
    bucket_id = 'generation-inputs' and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "generation_input_owner_delete" on storage.objects
  for delete to authenticated using (
    bucket_id = 'generation-inputs' and (storage.foldername(name))[1] = (select auth.uid())::text
  );
