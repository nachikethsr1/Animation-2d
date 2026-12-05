-- ============================================================================
-- certificate_approval
--   A training certificate is issued only after the Vice Principal approves
--   the participant's request.
--
--   What changes, and why:
--
--   * public.submit_assessment() no longer writes into public.certificates.
--     Marking, scoring, the answer key and the single-attempt rule are
--     untouched — the only removed statement is the certificate insert (and
--     the certificate_serial update that went with it). A passing participant
--     therefore owns a result and nothing else until the office approves.
--
--   * public.certificate_requests — one row per submission (one submission
--     already means one student + one training, so a duplicate request is
--     impossible by constraint, not by hope). status is 'pending', 'approved'
--     or 'rejected'; a rejected request can be reopened by the participant
--     (request_count records how often) but only while resubmit_allowed is
--     true, which rejection sets and the administrator controls.
--
--   * public.request_certificate() — the participant's only write path. It
--     checks ownership, the pass status and the previous decision itself.
--
--   * public.review_certificate_request() — the administrator's only write
--     path. It mints the serial through private.next_certificate_serial() and
--     inserts into public.certificates in the same transaction as the
--     approval, so an approved request always has a certificate and a
--     certificate never exists without an approval.
--
--   * public.admin_set_resubmission() — the "allow resubmission" switch.
--
--   Nothing is dropped, no existing row is rewritten and no policy is
--   weakened: the new table is readable by its owner and by an administrator
--   and writable by nobody (both RPCs are security definer). Existing
--   certificates stay exactly as they are — they were issued under the old
--   rules and remain valid.
--
--   Storage: certificates are drawn in the browser from the administrator's
--   saved design, and no certificate file is written to the private
--   certificate-assets bucket at any point, so there is no file a student
--   could download early. The bucket, its policies and the design are not
--   touched here.
-- ============================================================================

-- ---------------------------------------------------------------- 1. marking
create or replace function public.submit_assessment(
  p_training_id   text,
  p_answers       jsonb,
  p_feedback      jsonb default '{"ratings":{},"answers":{}}'::jsonb,
  p_official_name text default '',
  p_kgid          text default '',
  p_email         text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_profile      public.profiles%rowtype;
  v_training     public.trainings%rowtype;
  v_key          jsonb;
  v_q            record;
  v_given        integer;
  v_expected     integer;
  v_questions    integer := 0;
  v_correct      integer := 0;
  v_total_marks  integer := 0;
  v_earned       integer := 0;
  v_pct          integer := 0;
  v_passed       boolean := false;
  v_submission   uuid;
  v_name         text;
  v_serial       text := null;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'no-profile' using errcode = '42501';
  end if;
  if v_profile.status <> 'approved' then
    raise exception 'not-approved' using errcode = '42501';
  end if;

  select * into v_training from public.trainings where id = p_training_id;
  if not found then
    raise exception 'training-not-found' using errcode = '23503';
  end if;
  if not v_training.published or v_training.archived then
    raise exception 'training-not-open' using errcode = '42501';
  end if;

  if exists (select 1 from public.submissions s
             where s.student_id = v_uid and s.training_id = p_training_id) then
    raise exception 'already-submitted' using errcode = '23505';
  end if;

  select k.answer_key into v_key
  from private.training_answer_keys k
  where k.training_id = p_training_id;
  if v_key is null then
    raise exception 'answer-key-missing' using errcode = '55000';
  end if;

  for v_q in
    select q.id, q.marks
    from public.training_questions q
    where q.training_id = p_training_id
    order by q.position
  loop
    v_questions   := v_questions + 1;
    v_total_marks := v_total_marks + v_q.marks;

    begin
      v_given := nullif(btrim(coalesce(p_answers ->> v_q.id, '')), '')::integer;
    exception when others then
      v_given := null;
    end;

    begin
      v_expected := nullif(btrim(coalesce(v_key ->> v_q.id, '')), '')::integer;
    exception when others then
      v_expected := null;
    end;

    if v_given is not null and v_expected is not null and v_given = v_expected then
      v_correct := v_correct + 1;
      v_earned  := v_earned + v_q.marks;
    end if;
  end loop;

  if v_total_marks > 0 then
    v_pct := round(v_earned::numeric * 100 / v_total_marks)::integer;
  end if;
  v_passed := v_pct >= v_training.passing;
  v_name   := coalesce(nullif(btrim(p_official_name), ''), nullif(v_profile.official_name, ''), v_profile.email);

  insert into public.submissions (
    student_id, training_id, official_name, kgid, email, designation,
    answers, feedback, correct_count, wrong_count, total_marks, marks_obtained,
    percentage, passing_percent, pass_status, submitted_at, scored_at
  ) values (
    v_uid, p_training_id, v_name,
    coalesce(nullif(btrim(p_kgid), ''), v_profile.kgid),
    coalesce(nullif(btrim(p_email), ''), v_profile.email),
    v_profile.designation,
    coalesce(p_answers, '{}'::jsonb),
    coalesce(p_feedback, '{"ratings":{},"answers":{}}'::jsonb),
    v_correct, v_questions - v_correct, v_total_marks, v_earned,
    v_pct, v_training.passing, v_passed, now(), now()
  ) returning id into v_submission;

  /* The certificate is NOT minted here any more. A passing participant now
     requests it from the result screen and the Vice Principal approves or
     rejects that request; only public.review_certificate_request() writes
     into public.certificates. v_serial therefore stays null. */

  return jsonb_build_object(
    'submission_id', v_submission,
    'correct', v_correct,
    'wrong', v_questions - v_correct,
    'total_questions', v_questions,
    'total_marks', v_total_marks,
    'marks', v_earned,
    'percentage', v_pct,
    'passed', v_passed,
    'passing', v_training.passing,
    'certificate_serial', v_serial
  );
end;
$$;
-- ---------------------------------------------------------------- 2. requests
create table if not exists public.certificate_requests (
  id                uuid primary key default gen_random_uuid(),
  submission_id     uuid not null unique references public.submissions(id) on delete cascade,
  user_id           uuid not null references auth.users(id) on delete cascade,
  training_id       text not null references public.trainings(id) on delete cascade,
  student_name      text not null default '',
  account_email     text not null default '',
  status            text not null default 'pending'
                      check (status in ('pending','approved','rejected')),
  requested_at      timestamptz not null default now(),
  request_count     integer not null default 1 check (request_count >= 1),
  decided_at        timestamptz,
  decided_by        uuid references auth.users(id),
  rejection_reason  text not null default '',
  resubmit_allowed  boolean not null default false,
  certificate_id    uuid references public.certificates(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.certificate_requests is
  'Certificate approval workflow: one request per submission, decided by an administrator. Writable only through the two security definer RPCs.';
comment on column public.certificate_requests.resubmit_allowed is
  'true = the participant may request the certificate again after a rejection.';

create index if not exists certificate_requests_status_idx
  on public.certificate_requests (status);
create index if not exists certificate_requests_user_idx
  on public.certificate_requests (user_id);
create index if not exists certificate_requests_training_idx
  on public.certificate_requests (training_id);

drop trigger if exists certificate_requests_touch_updated_at on public.certificate_requests;
create trigger certificate_requests_touch_updated_at
before update on public.certificate_requests
for each row execute function public.set_updated_at();

grant select on public.certificate_requests to authenticated;
revoke all on public.certificate_requests from anon;

alter table public.certificate_requests enable row level security;

-- read only for the owner and for administrators; there is deliberately no
-- insert/update/delete policy, so a browser can neither create a request for
-- somebody else nor approve its own
drop policy if exists certificate_requests_select on public.certificate_requests;
create policy certificate_requests_select on public.certificate_requests
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

-- ---------------------------------------------------------------- 3. request
create or replace function public.request_certificate(p_submission_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_sub   public.submissions%rowtype;
  v_req   public.certificate_requests%rowtype;
  v_name  text;
  v_email text;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;

  select * into v_sub
    from public.submissions s
   where s.id = p_submission_id and s.student_id = v_uid;
  if not found then
    raise exception 'submission-not-found' using errcode = 'P0002';
  end if;
  if not v_sub.pass_status then
    raise exception 'not-passed' using errcode = '22023';
  end if;

  select p.official_name, p.email into v_name, v_email
    from public.profiles p where p.id = v_uid;

  select * into v_req
    from public.certificate_requests r
   where r.submission_id = v_sub.id
   for update;

  if found then
    if v_req.status = 'pending' then
      raise exception 'already-requested' using errcode = '23505';
    end if;
    if v_req.status = 'approved' then
      raise exception 'already-approved' using errcode = '23505';
    end if;
    if not v_req.resubmit_allowed then
      raise exception 'resubmission-not-allowed' using errcode = '42501';
    end if;
    update public.certificate_requests
       set status           = 'pending',
           requested_at     = now(),
           request_count    = v_req.request_count + 1,
           decided_at       = null,
           decided_by       = null,
           rejection_reason = '',
           resubmit_allowed = false,
           updated_at       = now()
     where id = v_req.id
     returning * into v_req;
    return to_jsonb(v_req);
  end if;

  insert into public.certificate_requests (
    submission_id, user_id, training_id, student_name, account_email, status
  ) values (
    v_sub.id,
    v_uid,
    v_sub.training_id,
    coalesce(nullif(btrim(v_sub.official_name), ''), nullif(btrim(coalesce(v_name, '')), ''), coalesce(v_email, '')),
    coalesce(v_email, ''),
    'pending'
  )
  returning * into v_req;

  return to_jsonb(v_req);
end;
$$;

-- ---------------------------------------------------------------- 4. review
create or replace function public.review_certificate_request(
  p_request_id uuid,
  p_approve    boolean,
  p_reason     text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin  uuid := (select auth.uid());
  v_req    public.certificate_requests%rowtype;
  v_sub    public.submissions%rowtype;
  v_cert   public.certificates%rowtype;
  v_title  text := '';
  v_topic  text := '';
  v_date   text := '';
  v_serial text;
  v_reason text;
begin
  if v_admin is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;

  select * into v_req
    from public.certificate_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'request-not-found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'request-already-decided' using errcode = '55000';
  end if;

  if not coalesce(p_approve, false) then
    v_reason := left(btrim(coalesce(p_reason, '')), 500);
    update public.certificate_requests
       set status           = 'rejected',
           decided_at       = now(),
           decided_by       = v_admin,
           rejection_reason = v_reason,
           resubmit_allowed = true,
           updated_at       = now()
     where id = v_req.id
     returning * into v_req;
    return to_jsonb(v_req);
  end if;

  select * into v_sub from public.submissions s where s.id = v_req.submission_id;
  if not found then
    raise exception 'submission-not-found' using errcode = 'P0002';
  end if;
  if not v_sub.pass_status then
    raise exception 'not-passed' using errcode = '22023';
  end if;

  select coalesce(t.title, v_sub.official_name), coalesce(t.topic, ''), coalesce(t.date, '')
    into v_title, v_topic, v_date
    from public.trainings t where t.id = v_sub.training_id;

  /* a submission can carry a certificate from before this workflow existed;
     that one is reused instead of minting a second serial for the same paper */
  select * into v_cert from public.certificates c where c.submission_id = v_sub.id;

  if not found then
    v_serial := private.next_certificate_serial();
    insert into public.certificates (
      serial, submission_id, student_id, student_name, kgid,
      training_id, training_title, training_topic, training_date,
      marks, total, percentage
    ) values (
      v_serial,
      v_sub.id,
      v_sub.student_id,
      coalesce(nullif(btrim(v_req.student_name), ''), v_sub.official_name),
      v_sub.kgid,
      v_sub.training_id,
      coalesce(v_title, ''),
      coalesce(v_topic, ''),
      coalesce(v_date, ''),
      v_sub.marks_obtained,
      v_sub.total_marks,
      v_sub.percentage
    )
    returning * into v_cert;

    update public.submissions
       set certificate_serial = v_cert.serial
     where id = v_sub.id;
  end if;

  update public.certificate_requests
     set status           = 'approved',
         decided_at       = now(),
         decided_by       = v_admin,
         rejection_reason = '',
         resubmit_allowed = false,
         certificate_id   = v_cert.id,
         updated_at       = now()
   where id = v_req.id
   returning * into v_req;

  return to_jsonb(v_req);
end;
$$;

-- ------------------------------------------------------- 5. resubmission
create or replace function public.admin_set_resubmission(
  p_request_id uuid,
  p_allow      boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.certificate_requests%rowtype;
begin
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;

  select * into v_req
    from public.certificate_requests r
   where r.id = p_request_id
   for update;
  if not found then
    raise exception 'request-not-found' using errcode = 'P0002';
  end if;
  if v_req.status <> 'rejected' then
    raise exception 'request-not-rejected' using errcode = '55000';
  end if;

  update public.certificate_requests
     set resubmit_allowed = coalesce(p_allow, true),
         updated_at       = now()
   where id = v_req.id
   returning * into v_req;

  return to_jsonb(v_req);
end;
$$;

revoke all on function public.request_certificate(uuid) from public, anon;
revoke all on function public.review_certificate_request(uuid, boolean, text) from public, anon;
revoke all on function public.admin_set_resubmission(uuid, boolean) from public, anon;
grant execute on function public.request_certificate(uuid) to authenticated;
grant execute on function public.review_certificate_request(uuid, boolean, text) to authenticated;
grant execute on function public.admin_set_resubmission(uuid, boolean) to authenticated;
