-- ============================================================================
-- pre_test_state
--   The pre-training assessment gets its own completion state, so that
--   "registered" (participant_registrations) and "finished the pre-test"
--   (public.pre_test_attempts) stop being the same thing.
--
--   Why: the gate used to open only when the participant had no registration
--   row, and that row is written by the same RPC that stores the answers. Any
--   account that had registered therefore never saw the pre-test again, and an
--   attempt interrupted before Submit left nothing behind that the next login
--   could recognise.
--
--   What this migration adds:
--
--   * public.pre_test_attempts — one row per (participant, training):
--       status 'in_progress'  the paper was started and not submitted
--       status 'completed'    submitted through submit_participant_registration
--     A participant with no row has never started ('not_started' is the
--     absence of a row, so nobody is locked out by a placeholder).
--     `draft` keeps the half-filled form so the attempt can be resumed on any
--     device; `student_name` / `account_email` are copied from the profile (at
--     start) and from the registration (at completion) instead of creating a
--     second, competing name record.
--
--   * Read-only for browsers: SELECT on your own row (administrators: all
--     rows), no INSERT/UPDATE/DELETE grant and no write policy. Every state
--     change goes through the security definer RPCs below, so a participant
--     cannot set status = 'completed' by hand.
--
--   * private.mark_pre_test_completed() — an AFTER trigger on
--     participant_registrations that marks the attempt completed. It is
--     SECURITY INVOKER, so inside it current_user is the role that is really
--     writing: 'authenticated'/'anon' for a row written straight from a
--     browser, and the function owner for submit_participant_registration()
--     (which is SECURITY DEFINER). The browser path therefore never reaches
--     the write below — and it has no table privilege either — so a paper can
--     only be completed by the submission RPC.
--
--   * public.start_pre_test() / save_pre_test_draft() — the participant's two
--     write paths (open or resume an attempt, keep a draft).
--   * public.admin_reset_pre_test() — the Vice Principal can reopen one
--     participant's paper (re-test an account, or invite a retake). Existing
--     answers in participant_registrations are never deleted.
--
--   Existing registrations with a complete paper are backfilled as 'completed'
--   with their original submission time, so nobody is forced to retake a paper
--   they already finished. Registrations whose paper is missing answers are
--   backfilled as 'in_progress', so those participants can finish it.
--
--   Nothing is dropped, no column of an existing table is changed, and the
--   pre-test questions, the answers already stored and the existing RLS
--   policies are untouched.
-- ============================================================================

create table if not exists public.pre_test_attempts (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users(id) on delete cascade,
  training_id    text not null references public.trainings(id) on delete cascade,
  status         text not null default 'in_progress'
                   check (status in ('in_progress','completed')),
  student_name   text not null default '',
  account_email  text not null default '',
  started_at     timestamptz not null default now(),
  completed_at   timestamptz,
  attempts       integer not null default 1 check (attempts >= 1),
  draft          jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint pre_test_attempts_unique unique (user_id, training_id),
  constraint pre_test_attempts_draft_object check (jsonb_typeof(draft) = 'object'),
  constraint pre_test_attempts_completed_at check (status <> 'completed' or completed_at is not null)
);

comment on table public.pre_test_attempts is
  'Pre-training assessment state per participant per training. No row = never started; in_progress = started, not submitted; completed = submitted through submit_participant_registration().';
comment on column public.pre_test_attempts.draft is
  'Half-filled form (page, registration fields, answers) so an interrupted attempt can be resumed on any device.';

create index if not exists pre_test_attempts_training_idx on public.pre_test_attempts (training_id);
create index if not exists pre_test_attempts_status_idx   on public.pre_test_attempts (status);
create index if not exists pre_test_attempts_user_idx     on public.pre_test_attempts (user_id);

drop trigger if exists pre_test_attempts_touch_updated_at on public.pre_test_attempts;
create trigger pre_test_attempts_touch_updated_at
before update on public.pre_test_attempts
for each row execute function public.set_updated_at();

grant select on public.pre_test_attempts to authenticated;
revoke all on public.pre_test_attempts from anon;

alter table public.pre_test_attempts enable row level security;

-- read only: your own row, or every row for an administrator. There is
-- deliberately no insert/update/delete policy and no write grant.
drop policy if exists pre_test_attempts_select on public.pre_test_attempts;
create policy pre_test_attempts_select on public.pre_test_attempts
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- ---------------------------------------------------------------- backfill
-- a paper counts as finished only when all ten questions carry an answer
with scored as (
  select r.user_id,
         r.training_id,
         r.participant_name,
         r.account_email,
         coalesce(r.submitted_at, r.updated_at, now()) as stamp,
         jsonb_array_length(r.pre_assessment) as n,
         (select count(*)
            from jsonb_array_elements(r.pre_assessment) e
           where coalesce(e ->> 'optionId', e ->> 'option_id', e ->> 'answer', '') <> '') as answered
    from public.participant_registrations r
   where jsonb_typeof(r.pre_assessment) = 'array'
)
insert into public.pre_test_attempts
  (user_id, training_id, status, student_name, account_email, started_at, completed_at, attempts, draft)
select s.user_id, s.training_id,
       case when s.n >= 10 and s.answered >= 10 then 'completed' else 'in_progress' end,
       coalesce(s.participant_name, ''),
       coalesce(s.account_email, ''),
       s.stamp,
       case when s.n >= 10 and s.answered >= 10 then s.stamp else null end,
       1,
       '{}'::jsonb
  from scored s
on conflict (user_id, training_id) do nothing;

-- ---------------------------------------------------------------- completion
create or replace function private.mark_pre_test_completed()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  /* SECURITY INVOKER on purpose: current_user is the caller here, so this
     guard is true for every browser write and false only inside the
     SECURITY DEFINER submission RPC. Nothing a student can send from the
     browser is able to mark a paper completed. */
  if current_user in ('authenticated', 'anon') then
    return new;
  end if;
  if jsonb_typeof(new.pre_assessment) <> 'array'
     or jsonb_array_length(new.pre_assessment) = 0 then
    return new;
  end if;

  insert into public.pre_test_attempts
    (user_id, training_id, status, student_name, account_email, started_at, completed_at, attempts, draft)
  values (
    new.user_id, new.training_id, 'completed',
    coalesce(new.participant_name, ''), coalesce(new.account_email, ''),
    coalesce(new.submitted_at, now()), coalesce(new.submitted_at, now()), 1, '{}'::jsonb
  )
  on conflict (user_id, training_id) do update
     set status        = 'completed',
         student_name  = case when coalesce(excluded.student_name, '') = ''
                              then public.pre_test_attempts.student_name
                              else excluded.student_name end,
         account_email = case when coalesce(excluded.account_email, '') = ''
                              then public.pre_test_attempts.account_email
                              else excluded.account_email end,
         completed_at  = coalesce(new.submitted_at, now()),
         draft         = '{}'::jsonb,
         updated_at    = now();

  return new;
end;
$$;

drop trigger if exists participant_registrations_mark_pre_test on public.participant_registrations;
create trigger participant_registrations_mark_pre_test
after insert or update of pre_assessment on public.participant_registrations
for each row execute function private.mark_pre_test_completed();

-- ---------------------------------------------------------------- start / resume
create or replace function public.start_pre_test(
  p_training_id text,
  p_restart     boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_t      public.trainings%rowtype;
  v_row    public.pre_test_attempts%rowtype;
  v_name   text := '';
  v_email  text := '';
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;

  select * into v_t from public.trainings t where t.id = p_training_id;
  if not found then
    raise exception 'training-not-found' using errcode = 'P0002';
  end if;
  if not v_t.published or v_t.archived then
    raise exception 'training-not-open' using errcode = '42501';
  end if;

  select p.official_name, p.email into v_name, v_email
    from public.profiles p where p.id = v_uid;

  select * into v_row
    from public.pre_test_attempts a
   where a.user_id = v_uid and a.training_id = p_training_id
   for update;

  if found then
    /* a finished paper is never reopened by simply opening the page again;
       only an administrator can ask for a retake */
    if v_row.status = 'completed' then
      return to_jsonb(v_row);
    end if;
    if coalesce(p_restart, false) then
      update public.pre_test_attempts
         set status       = 'in_progress',
             started_at   = now(),
             completed_at = null,
             draft        = '{}'::jsonb,
             attempts     = v_row.attempts + 1,
             updated_at   = now()
       where id = v_row.id
       returning * into v_row;
    end if;
    return to_jsonb(v_row);
  end if;

  insert into public.pre_test_attempts
    (user_id, training_id, status, student_name, account_email, draft)
  values (v_uid, p_training_id, 'in_progress',
          coalesce(v_name, ''), coalesce(v_email, ''), '{}'::jsonb)
  on conflict (user_id, training_id) do update
     set updated_at = now()
   where public.pre_test_attempts.status = 'in_progress'
  returning * into v_row;

  if v_row.id is null then
    select * into v_row from public.pre_test_attempts a
     where a.user_id = v_uid and a.training_id = p_training_id;
  end if;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.save_pre_test_draft(
  p_training_id text,
  p_draft       jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_row   public.pre_test_attempts%rowtype;
  v_body  jsonb := coalesce(p_draft, '{}'::jsonb);
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;
  if jsonb_typeof(v_body) <> 'object' then
    raise exception 'draft-invalid' using errcode = '22023';
  end if;
  if length(v_body::text) > 32768 then
    raise exception 'draft-too-large' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainings t where t.id = p_training_id) then
    raise exception 'training-not-found' using errcode = 'P0002';
  end if;

  insert into public.pre_test_attempts
    (user_id, training_id, status, draft)
  values (v_uid, p_training_id, 'in_progress', v_body)
  on conflict (user_id, training_id) do update
     set draft      = excluded.draft,
         updated_at = now()
   where public.pre_test_attempts.status = 'in_progress'
  returning * into v_row;

  if v_row.id is null then
    /* the paper is already completed — keep it, ignore the late draft */
    return jsonb_build_object('saved', false, 'status', 'completed');
  end if;

  return jsonb_build_object('saved', true, 'status', v_row.status);
end;
$$;

create or replace function public.admin_reset_pre_test(
  p_user_id     uuid,
  p_training_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.pre_test_attempts%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;

  update public.pre_test_attempts
     set status       = 'in_progress',
         started_at   = now(),
         completed_at = null,
         draft        = '{}'::jsonb,
         attempts     = attempts + 1,
         updated_at   = now()
   where user_id = p_user_id and training_id = p_training_id
   returning * into v_row;

  if not found then
    raise exception 'pre-test-not-found' using errcode = 'P0002';
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.start_pre_test(text, boolean) from public, anon;
revoke all on function public.save_pre_test_draft(text, jsonb) from public, anon;
revoke all on function public.admin_reset_pre_test(uuid, text) from public, anon;
grant execute on function public.start_pre_test(text, boolean) to authenticated;
grant execute on function public.save_pre_test_draft(text, jsonb) to authenticated;
grant execute on function public.admin_reset_pre_test(uuid, text) to authenticated;
