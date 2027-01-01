-- ============================================================================
-- participant_registration
--   Two-page participant registration + pre-training assessment.
--
--   * trainings.require_registration — the administrator decides, per
--     training, whether a participant must register before entering the
--     portal. Existing rows keep working (default true only gates the newest
--     such training, see the page logic).
--   * participant_registrations — one row per (participant, training), so the
--     same person can register for a future training without touching the
--     previous record. The unique constraint is what makes a double click on
--     Submit harmless.
--   * public.submit_participant_registration() — the only write path. It
--     re-checks the caller, the training and the payload server-side (never
--     trusts a user id from the browser) and upserts through the unique key.
--
--   Nothing is dropped and no existing row is rewritten. The post-training
--   MCQ assessment (training_questions / submit_assessment), feedback,
--   certificates and the certificate designer are untouched.
-- ============================================================================

-- ---------------------------------------------------------------- flag
alter table public.trainings
  add column if not exists require_registration boolean not null default true;

comment on column public.trainings.require_registration is
  'true = a participant must complete registration + pre-training assessment before entering the portal for this training.';

-- ---------------------------------------------------------------- table
create table if not exists public.participant_registrations (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  account_email       text not null default '',
  participant_name    text not null default '',
  training_id         text not null references public.trainings(id) on delete cascade,
  training_title      text not null default '',
  designation         text not null default '',
  designation_grade   text not null default '',
  qualification       text not null default '',
  gender              text not null default '',
  caste_category      text not null default '',
  department          text not null default '',
  mobile              text not null default '',
  personal_email      text not null default '',
  attendance_date     date,
  attendance_time     text not null default '',
  service_join_date   date,
  kgid                text not null default '',
  appointment_type    text not null default '',
  office_address      text not null default '',
  office_phone        text not null default '',
  office_email        text not null default '',
  previous_training   text not null default '',
  pre_assessment      jsonb not null default '[]'::jsonb,
  pre_test_version    integer not null default 1,
  submitted_at        timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint participant_registrations_unique unique (user_id, training_id),
  constraint participant_registrations_assessment_array
    check (jsonb_typeof(pre_assessment) = 'array')
);

comment on table public.participant_registrations is
  'One registration + pre-training assessment per participant per training. Contains personal data: readable by its owner and by administrators only.';
comment on column public.participant_registrations.pre_assessment is
  'jsonb array: [{ qid, question, optionId, optionText, position }] — the question/option snapshot as displayed.';

create index if not exists participant_registrations_training_idx
  on public.participant_registrations (training_id);
create index if not exists participant_registrations_kgid_idx
  on public.participant_registrations (kgid);

drop trigger if exists participant_registrations_touch_updated_at on public.participant_registrations;
create trigger participant_registrations_touch_updated_at
before update on public.participant_registrations
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------- grants
grant select, insert, update on public.participant_registrations to authenticated;
revoke all on public.participant_registrations from anon;

-- ---------------------------------------------------------------- RLS
alter table public.participant_registrations enable row level security;

drop policy if exists participant_registrations_select on public.participant_registrations;
create policy participant_registrations_select on public.participant_registrations
  for select to authenticated
  using (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists participant_registrations_insert on public.participant_registrations;
create policy participant_registrations_insert on public.participant_registrations
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_approved());

drop policy if exists participant_registrations_update on public.participant_registrations;
create policy participant_registrations_update on public.participant_registrations
  for update to authenticated
  using (user_id = (select auth.uid()) or public.is_admin())
  with check (user_id = (select auth.uid()) or public.is_admin());

drop policy if exists participant_registrations_delete on public.participant_registrations;
create policy participant_registrations_delete on public.participant_registrations
  for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------- write RPC
create or replace function public.submit_participant_registration(
  p_training_id text,
  p_payload     jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_email    text;
  v_title    text;
  v_payload  jsonb := coalesce(p_payload, '{}'::jsonb);
  v_doc      jsonb := coalesce(p_payload -> 'pre_assessment', '[]'::jsonb);
  v_row      public.participant_registrations;
  v_date_a   date;
  v_date_s   date;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '42501';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;

  select t.title into v_title
    from public.trainings t
   where t.id = p_training_id and not t.archived;
  if not found then
    raise exception 'training-not-found' using errcode = 'P0002';
  end if;

  if btrim(coalesce(v_payload ->> 'participant_name', '')) = '' then
    raise exception 'name-required' using errcode = '22023';
  end if;
  if btrim(coalesce(v_payload ->> 'kgid', '')) = '' then
    raise exception 'kgid-required' using errcode = '22023';
  end if;
  if jsonb_typeof(v_doc) <> 'array' or jsonb_array_length(v_doc) = 0 then
    raise exception 'assessment-required' using errcode = '22023';
  end if;

  /* a date that is not ISO simply becomes null instead of failing the write */
  if coalesce(v_payload ->> 'attendance_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_date_a := (v_payload ->> 'attendance_date')::date;
  end if;
  if coalesce(v_payload ->> 'service_join_date', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    v_date_s := (v_payload ->> 'service_join_date')::date;
  end if;

  select p.email into v_email from public.profiles p where p.id = v_uid;

  insert into public.participant_registrations (
    user_id, account_email, participant_name, training_id, training_title,
    designation, designation_grade, qualification, gender, caste_category, department,
    mobile, personal_email, attendance_date, attendance_time, service_join_date,
    kgid, appointment_type, office_address, office_phone, office_email,
    previous_training, pre_assessment, pre_test_version
  ) values (
    v_uid,
    coalesce(v_email, ''),
    btrim(v_payload ->> 'participant_name'),
    p_training_id,
    coalesce(nullif(btrim(coalesce(v_payload ->> 'training_title', '')), ''), v_title),
    btrim(coalesce(v_payload ->> 'designation', '')),
    btrim(coalesce(v_payload ->> 'designation_grade', '')),
    btrim(coalesce(v_payload ->> 'qualification', '')),
    btrim(coalesce(v_payload ->> 'gender', '')),
    btrim(coalesce(v_payload ->> 'caste_category', '')),
    btrim(coalesce(v_payload ->> 'department', '')),
    btrim(coalesce(v_payload ->> 'mobile', '')),
    lower(btrim(coalesce(v_payload ->> 'personal_email', ''))),
    v_date_a,
    btrim(coalesce(v_payload ->> 'attendance_time', '')),
    v_date_s,
    btrim(coalesce(v_payload ->> 'kgid', '')),
    btrim(coalesce(v_payload ->> 'appointment_type', '')),
    btrim(coalesce(v_payload ->> 'office_address', '')),
    btrim(coalesce(v_payload ->> 'office_phone', '')),
    lower(btrim(coalesce(v_payload ->> 'office_email', ''))),
    btrim(coalesce(v_payload ->> 'previous_training', '')),
    v_doc,
    greatest(1, coalesce((v_payload ->> 'pre_test_version')::int, 1))
  )
  on conflict (user_id, training_id) do update set
    account_email     = excluded.account_email,
    participant_name  = excluded.participant_name,
    training_title    = excluded.training_title,
    designation       = excluded.designation,
    designation_grade = excluded.designation_grade,
    qualification     = excluded.qualification,
    gender            = excluded.gender,
    caste_category    = excluded.caste_category,
    department        = excluded.department,
    mobile            = excluded.mobile,
    personal_email    = excluded.personal_email,
    attendance_date   = excluded.attendance_date,
    attendance_time   = excluded.attendance_time,
    service_join_date = excluded.service_join_date,
    kgid              = excluded.kgid,
    appointment_type  = excluded.appointment_type,
    office_address    = excluded.office_address,
    office_phone      = excluded.office_phone,
    office_email      = excluded.office_email,
    previous_training = excluded.previous_training,
    pre_assessment    = excluded.pre_assessment,
    pre_test_version  = excluded.pre_test_version,
    updated_at        = now()
  returning * into v_row;

  /* keep the existing profile usable for certificates and the old
     feedback/assessment flow — only fill blanks, never overwrite a value the
     participant or the office already stored elsewhere */
  update public.profiles p
     set official_name = case when btrim(p.official_name) = '' then v_row.participant_name else p.official_name end,
         designation   = case when btrim(p.designation)   = '' then v_row.designation     else p.designation   end,
         kgid          = case when btrim(p.kgid)          = '' then v_row.kgid            else p.kgid          end,
         department    = case when btrim(p.department)    = '' then v_row.department      else p.department    end
   where p.id = v_uid;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.submit_participant_registration(text, jsonb) from public, anon;
grant execute on function public.submit_participant_registration(text, jsonb) to authenticated;
