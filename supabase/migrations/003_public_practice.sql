create or replace function public.get_public_exam_questions(p_exam_id uuid)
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
    select 1 from public.exams e
    where e.id = p_exam_id and e.status = 'published'
  ) then
    raise exception 'Exam not available' using errcode = 'P0002';
  end if;

  return query
  select q.id, q.sequence_number, q.question_type, q.stimulus, q.prompt, q.choices, q.points
  from public.exam_questions q
  where q.exam_id = p_exam_id
  order by q.sequence_number;
end;
$$;

create or replace function public.score_public_exam_practice(
  p_exam_id uuid,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_question record;
  v_answer jsonb;
  v_auto_score numeric(6, 2) := 0;
  v_max_auto_points numeric(6, 2) := 0;
  v_correct_count integer := 0;
  v_multiple_choice_count integer := 0;
  v_manual_questions integer := 0;
begin
  if p_answers is null or jsonb_typeof(p_answers) is distinct from 'array' then
    raise exception 'Invalid answers' using errcode = '22023';
  end if;
  if jsonb_array_length(p_answers) > 200 then
    raise exception 'Invalid answers' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.exams e
    where e.id = p_exam_id and e.status = 'published'
  ) then
    raise exception 'Exam not available' using errcode = 'P0002';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_answers) item(value)
    where jsonb_typeof(item.value) is distinct from 'object'
      or jsonb_typeof(item.value -> 'question_id') is distinct from 'string'
      or jsonb_typeof(item.value -> 'answer') is distinct from 'string'
      or not exists (
        select 1 from public.exam_questions q
        where q.id::text = item.value ->> 'question_id' and q.exam_id = p_exam_id
      )
  ) then
    raise exception 'Answer references an unknown question' using errcode = '22023';
  end if;

  for v_question in
    select q.id, q.question_type, q.correct_answer, q.points
    from public.exam_questions q
    where q.exam_id = p_exam_id
    order by q.sequence_number
  loop
    if v_question.question_type = 'multiple_choice' then
      v_multiple_choice_count := v_multiple_choice_count + 1;
      v_max_auto_points := v_max_auto_points + v_question.points;
      select item.value -> 'answer' into v_answer
      from jsonb_array_elements(p_answers) item(value)
      where item.value ->> 'question_id' = v_question.id::text
      limit 1;
      if v_answer is not null and v_answer = v_question.correct_answer then
        v_correct_count := v_correct_count + 1;
        v_auto_score := v_auto_score + v_question.points;
      end if;
    else
      v_manual_questions := v_manual_questions + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'autoScore', v_auto_score,
    'maxAutoPoints', v_max_auto_points,
    'correctCount', v_correct_count,
    'multipleChoiceCount', v_multiple_choice_count,
    'manualQuestions', v_manual_questions
  );
end;
$$;

revoke all on function public.get_public_exam_questions(uuid) from public;
revoke all on function public.score_public_exam_practice(uuid, jsonb) from public;
grant execute on function public.get_public_exam_questions(uuid) to anon, authenticated;
grant execute on function public.score_public_exam_practice(uuid, jsonb) to anon, authenticated;
