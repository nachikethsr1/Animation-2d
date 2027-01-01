-- ============================================================================
-- training_session — the training's own date and time, set by the office
-- ----------------------------------------------------------------------------
-- The registration form used to ask every participant for the date and the
-- time they attended, even though both are properties of the *training*: they
-- differ per training and never per participant. They now live on the training
-- row (set once, editable any time) and the registration only records what the
-- training said at the moment it was submitted.
--
--   public.trainings.session_date   the date of the training day
--   public.trainings.session_slot   ಪೂರ್ವಾಹ್ನ / ಅಪರಾಹ್ನ (exactly one)
--
-- Nothing is deleted: participant_registrations.attendance_date /
-- attendance_time keep every value already stored, and submit_participant_
-- registration() keeps accepting them from an older page as a fallback.
-- ============================================================================

alter table public.trainings add column if not exists session_date date;
alter table public.trainings add column if not exists session_slot text not null default '';

/* an existing training already knows its dates: start with the first day so no
   training is left without a date, and let the office pick the exact day */
/* A project that has the newer training columns can copy the first day across.
   One that does not (the live project still keeps the whole period in the text
   column `date`) is left untouched: the page falls back to that period and the
   office picks the day the first time it saves the training. */
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'trainings' and column_name = 'start_date'
  ) then
    execute $m$
      update public.trainings
         set session_date = (start_date::text)::date
       where session_date is null
         and start_date is not null
         and (start_date::text) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    $m$;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.trainings'::regclass
       and conname  = 'trainings_session_slot_check'
  ) then
    alter table public.trainings
      add constraint trainings_session_slot_check
      check (session_slot in ('', 'ಪೂರ್ವಾಹ್ನ', 'ಅಪರಾಹ್ನ'));
  end if;
end $$;

comment on column public.trainings.session_date is
  'The training day shown to participants and copied into every registration of this training.';
comment on column public.trainings.session_slot is
  'The training session (ಪೂರ್ವಾಹ್ನ / ಅಪರಾಹ್ನ) shown to participants and copied into every registration of this training. Only one may be chosen.';

-- ---------------------------------------------------------------- write RPC
/* Same contract as before, one change: the training's own date/time win. The
   payload is only used when the training has none, so an older page that still
   asks the participant keeps working and nothing already stored changes. */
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
  v_slot     text;
  v_session_date date;
  v_session_slot text;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '42501';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;

  select t.title, t.session_date, t.session_slot
    into v_title, v_session_date, v_session_slot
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

  /* the training's date/time are the truth; the payload is only a fallback */
  if v_session_date is not null then
    v_date_a := v_session_date;
  elsif coalesce(v_payload ->> 'attendance_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    v_date_a := (v_payload ->> 'attendance_date')::date;
  end if;

  v_slot := coalesce(nullif(btrim(v_session_slot), ''), btrim(coalesce(v_payload ->> 'attendance_time', '')));

  if coalesce(v_payload ->> 'service_join_date', '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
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
    v_slot,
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

  update public.profiles p
     set official_name = case when btrim(p.official_name) = '' then v_row.participant_name else p.official_name end,
         designation   = case when btrim(p.designation)   = '' then v_row.designation     else p.designation   end,
         kgid          = case when btrim(p.kgid)          = '' then v_row.kgid            else p.kgid          end,
         department    = case when btrim(p.department)    = '' then v_row.department      else p.department    end
   where p.id = v_uid;

  return to_jsonb(v_row);
end;
$$;
