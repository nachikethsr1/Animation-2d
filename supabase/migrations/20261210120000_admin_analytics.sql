-- ============================================================================
-- Admin analytics — question-level analysis of an assessment paper
-- ----------------------------------------------------------------------------
-- The principle of this portal is that the answer key never reaches a
-- participant. It lives in private.training_answer_keys, which the browser
-- role cannot read at all.
--
-- The Principal, however, has to be able to say "question 4: 25 students chose
-- B and that is the correct option". That needs the key, so this RPC is the
-- single doorway: security definer, an explicit is_admin() check, and execute
-- granted only to `authenticated`. A student calling it gets 42501 not-admin
-- and no data; anon cannot execute the function at all.
--
-- Nothing is written here. The function only reads questions, submissions and
-- the key, and returns counts that are already aggregated.
-- ============================================================================

create or replace function public.admin_post_test_analysis(p_training_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key        jsonb;
  v_questions  jsonb := '[]'::jsonb;
  v_counts     jsonb;
  v_q          record;
  v_answered   integer;
  v_correct_n  integer;
  v_expected   integer;
  v_submissions integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;
  if p_training_id is null or btrim(p_training_id) = '' then
    raise exception 'training-required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainings t where t.id = p_training_id) then
    raise exception 'training-not-found' using errcode = '23503';
  end if;

  select k.answer_key into v_key
  from private.training_answer_keys k
  where k.training_id = p_training_id;

  select count(*) into v_submissions
  from public.submissions s
  where s.training_id = p_training_id;

  for v_q in
    select q.id, q.position, q.text, q.options, q.marks
    from public.training_questions q
    where q.training_id = p_training_id
    order by q.position
  loop
    -- how many papers picked each option
    select coalesce(jsonb_agg(n order by i), '[]'::jsonb) into v_counts
    from (
      select idx.i as i,
             (select count(*)
                from public.submissions s
               where s.training_id = p_training_id
                 and (s.answers ->> v_q.id) ~ '^[0-9]+$'
                 and (s.answers ->> v_q.id)::integer = idx.i) as n
      from generate_series(0, greatest(coalesce(jsonb_array_length(v_q.options), 1) - 1, 0)) as idx(i)
    ) counted;

    -- how many papers answered it at all (a blank or out-of-range answer is
    -- "not answered", never silently counted as the first option)
    select count(*) into v_answered
    from public.submissions s
    where s.training_id = p_training_id
      and (s.answers ->> v_q.id) ~ '^[0-9]+$'
      and (s.answers ->> v_q.id)::integer
          between 0 and greatest(coalesce(jsonb_array_length(v_q.options), 1) - 1, 0);

    v_expected := null;
    if v_key is not null then
      begin
        v_expected := nullif(btrim(coalesce(v_key ->> v_q.id, '')), '')::integer;
      exception when others then
        v_expected := null;
      end;
    end if;

    v_correct_n := 0;
    if v_expected is not null then
      select count(*) into v_correct_n
      from public.submissions s
      where s.training_id = p_training_id
        and (s.answers ->> v_q.id) ~ '^[0-9]+$'
        and (s.answers ->> v_q.id)::integer = v_expected;
    end if;

    v_questions := v_questions || jsonb_build_object(
      'id',           v_q.id,
      'position',     v_q.position,
      'text',         v_q.text,
      'options',      coalesce(v_q.options, '[]'::jsonb),
      'marks',        v_q.marks,
      'correct',      v_expected,
      'answered',     v_answered,
      'counts',       v_counts,
      'correctCount', v_correct_n
    );
  end loop;

  return jsonb_build_object(
    'training_id', p_training_id,
    'submissions', v_submissions,
    'questions',   v_questions
  );
end;
$$;

comment on function public.admin_post_test_analysis(text) is
  'Admin only. Per-question answer distribution and the correct option for one training, read from private.training_answer_keys.';

revoke all on function public.admin_post_test_analysis(text) from public, anon;
grant execute on function public.admin_post_test_analysis(text) to authenticated;
