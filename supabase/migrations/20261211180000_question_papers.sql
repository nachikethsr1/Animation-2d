-- ============================================================================
-- question_papers — one editable paper per training, versioned by publish
-- ----------------------------------------------------------------------------
-- Until now every training shared the same ten pre-test questions (a const in
-- the page) and the post-test rows lived in public.training_questions with a
-- single answer key per training. Both papers are now *versioned per training*:
--
--   public.training_papers        one row per version of a paper
--                                 (training_id, kind, version) -> draft /
--                                 published / retired
--   public.training_questions     + kind + version: the question rows of that
--                                 exact version (an immutable snapshot once
--                                 published)
--   private.training_answer_keys  + kind + version: the key of that snapshot
--
-- Rules enforced in the database, not in the page:
--   * at most one PUBLISHED version per (training, kind)   — unique index
--   * a published or retired version can never be edited   — triggers on the
--     question rows, the key rows and the paper row itself
--   * publishing moves forward only (draft -> published -> retired)
--   * a submission stores the version it was marked against, so a later edit
--     can never change an old score, and a paper edited while somebody is
--     still answering cannot change that attempt either.
--
-- Nothing here deletes or rewrites an existing answer: the backfill only adds
-- the two columns and the paper rows that describe the data that is already
-- stored. Every existing question row becomes (kind 'post', version 1) of its
-- training, and every existing key row becomes the key of that same version.
-- ============================================================================

-- ---------------------------------------------------------------- 1. papers
create table if not exists public.training_papers (
  training_id  text not null references public.trainings(id) on delete cascade,
  kind         text not null check (kind in ('pre','post')),
  version      integer not null check (version >= 1),
  status       text not null default 'draft' check (status in ('draft','published','retired')),
  note         text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  published_at timestamptz,
  published_by uuid references auth.users(id) on delete set null,
  primary key (training_id, kind, version)
);
comment on table public.training_papers is
  'One row per version of a training''s pre/post paper. A published version is an immutable snapshot; a draft is what the administrator is editing.';

-- exactly one live paper per training and kind
create unique index if not exists training_papers_one_published
  on public.training_papers (training_id, kind)
  where status = 'published';

-- at most one draft to edit at a time
create unique index if not exists training_papers_one_draft
  on public.training_papers (training_id, kind)
  where status = 'draft';

-- ---------------------------------------------------------------- 2. question rows
alter table public.training_questions add column if not exists kind text not null default 'post';
alter table public.training_questions add column if not exists version integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.training_questions'::regclass
       and conname  = 'training_questions_kind_check'
  ) then
    alter table public.training_questions
      add constraint training_questions_kind_check check (kind in ('pre','post'));
  end if;
end $$;

/* the primary key becomes (training, kind, version, id): the same question id
   may now exist in two versions — that is the whole point of a snapshot */
alter table public.training_questions drop constraint if exists training_questions_pkey;
alter table public.training_questions
  add constraint training_questions_pkey primary key (training_id, kind, version, id);

alter table public.training_questions drop constraint if exists training_questions_training_id_position_key;
alter table public.training_questions drop constraint if exists training_questions_position_key;
alter table public.training_questions
  add constraint training_questions_position_key unique (training_id, kind, version, position);

create index if not exists training_questions_paper_idx
  on public.training_questions (training_id, kind, version, position);

-- ---------------------------------------------------------------- 3. keys
alter table private.training_answer_keys add column if not exists kind text not null default 'post';
alter table private.training_answer_keys add column if not exists version integer not null default 1;

alter table private.training_answer_keys drop constraint if exists training_answer_keys_pkey;
alter table private.training_answer_keys
  add constraint training_answer_keys_pkey primary key (training_id, kind, version);

-- ---------------------------------------------------------------- 4. what a paper was marked against
alter table public.submissions add column if not exists paper_version integer not null default 1;
alter table public.participant_registrations add column if not exists pre_paper_version integer not null default 1;
/* the pre-test state table arrived in 20261127160000; a database that applies
   this file before that one simply gets the column from that migration */
do $$
begin
  if to_regclass('public.pre_test_attempts') is not null then
    alter table public.pre_test_attempts add column if not exists paper_version integer not null default 1;
  end if;
end $$;

comment on column public.submissions.paper_version is
  'The post-test paper version this submission was marked against. Never rewritten.';
comment on column public.participant_registrations.pre_paper_version is
  'The pre-test paper version this participant answered.';
do $$
begin
  if to_regclass('public.pre_test_attempts') is not null then
    execute $c$comment on column public.pre_test_attempts.paper_version is
      'The pre-test paper version pinned when the attempt started.'$c$;
  end if;
end $$;

-- ---------------------------------------------------------------- 5. backfill
/* every (training, kind, version) that already owns question rows gets its
   paper row: the newest version becomes the published one when the training
   has no live paper yet, anything else is described as retired (an old
   snapshot). No question row is copied or moved by this statement. */
with groups as (
  select g.training_id, g.kind, g.version,
         row_number() over (partition by g.training_id, g.kind order by g.version desc) as rn
    from (select distinct training_id, kind, version from public.training_questions) g
)
insert into public.training_papers (training_id, kind, version, status, note, published_at)
select g.training_id, g.kind, g.version,
       case
         when g.rn = 1 and not exists (
           select 1 from public.training_papers p
            where p.training_id = g.training_id and p.kind = g.kind
              and p.status = 'published'
         ) then 'published'
         else 'retired'
       end,
       'Backfilled from the questions that already existed',
       now()
  from groups g
 where not exists (
   select 1 from public.training_papers p
    where p.training_id = g.training_id and p.kind = g.kind and p.version = g.version
 )
on conflict (training_id, kind, version) do nothing;

/* the pre-test used to be a constant in the page, identical for every
   training. Each training now owns its copy so the administrator can change
   one training without touching another; the content is exactly what the
   students were already answering. */
insert into public.training_papers (training_id, kind, version, status, note)
select t.id, 'pre', 1, 'draft', 'Seeded from the original pre-test paper'
  from public.trainings t
 where not exists (
   select 1 from public.training_papers p
    where p.training_id = t.id and p.kind = 'pre'
 )
on conflict (training_id, kind, version) do nothing;

with seeded as (
  select t.id as training_id, q.*
    from public.trainings t
    cross join jsonb_to_recordset($PAPER${"questions":[{"id":"pq1","position":1,"text":"ರಜೆಯನ್ನು ಹಕ್ಕೆಂಬಂತೆ ಕೋರುವಂತಿಲ್ಲವೆಂದು ಕೆಸಿಎಸ್‌ಆರ್‌ ಯಾವ ನಿಯಮದಲ್ಲಿ ಹೇಳಲಾಗಿದೆ?","marks":1,"options":[{"id":"a","text":"ಅ) ನಿಯಮ 107"},{"id":"b","text":"ಆ) ನಿಯಮ 108"},{"id":"c","text":"ಇ) ನಿಯಮ 113"},{"id":"d","text":"ಈ) ನಿಯಮ 114"}]},{"id":"pq2","position":2,"text":"ಪರಿವರ್ತಿತ ರಜೆಯನ್ನು ಗಳಿಕೆ ರಜೆಯ ಜೊತೆ ಸಂಯೋಜನೆಯಡಿ ಎಷ್ಟು ದಿನಗಳ ವರೆಗೆ ರಜೆಯನ್ನು ಮಂಜೂರು ಮಾಡಬಹುದು?","marks":1,"options":[{"id":"a","text":"ಅ) 90 ದಿನ"},{"id":"b","text":"ಆ) 100 ದಿನ"},{"id":"c","text":"ಇ) 120 ದಿನ"},{"id":"d","text":"ಈ) 180 ದಿನ"}]},{"id":"pq3","position":3,"text":"ಕೇಂದ್ರ ಸ್ಥಳದಿಂದ ಎಷ್ಟು ಕಿ.ಮೀ ವ್ಯಾಪ್ತಿಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದಾಗ ಪ್ರಯಾಣದ ಭತ್ಯೆಗೆ ಅವಕಾಶವಿರುವುದಿಲ್ಲ?","marks":1,"options":[{"id":"a","text":"ಅ) 6"},{"id":"b","text":"ಆ) 10"},{"id":"c","text":"ಇ) 8"},{"id":"d","text":"ಈ) 18"}]},{"id":"pq4","position":4,"text":"ಕೆಸಿಎಸ್‌ಆರ್‌ ನಿಯಮ 514ರ ಪ್ರಕಾರ ದಿನ ಭತ್ಯೆ ಲೆಕ್ಕಾಚಾರದಲ್ಲಿ 6 ಗಂಟೆಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದ ಸಂದರ್ಭದಲ್ಲಿ ಲಭ್ಯವಾಗುವ ದಿನಭತ್ಯೆ ಎಷ್ಟು?","marks":1,"options":[{"id":"a","text":"ಅ) 1"},{"id":"b","text":"ಆ) 1/2"},{"id":"c","text":"ಇ) ಇಲ್ಲ"},{"id":"d","text":"ಈ) 1/4"}]},{"id":"pq5","position":5,"text":"ಕರ್ನಾಟಕ ನಾಗರಿಕ ಸೇವಾ ನಿಯಮಗಳು ಜಾರಿಗೆ ಬಂದ ವರ್ಷ ಯಾವುದು?","marks":1,"options":[{"id":"a","text":"ಅ) ಏಪ್ರಿಲ್ 1958"},{"id":"b","text":"ಆ) ಮೇ 1958"},{"id":"c","text":"ಇ) ಜನವರಿ 1957"},{"id":"d","text":"ಈ) ಡಿಸೆಂಬರ್ 1957"}]},{"id":"pq6","position":6,"text":"ವೇತನ ಎಂದರೆ ಈ ಕೆಳಕಂಡದನ್ನು ಒಳಗೊಂಡಿರುವುದಿಲ್ಲ?","marks":1,"options":[{"id":"a","text":"ಅ) ಮೂಲ ವೇತನ"},{"id":"b","text":"ಆ) ವೈಯಕ್ತಿಕ ವೇತನ"},{"id":"c","text":"ಇ) ಸ್ಥಗಿತ ವೇತನ"},{"id":"d","text":"ಈ) ಸ್ಥಳೀಯ ಭತ್ಯೆ"}]},{"id":"pq7","position":7,"text":"ನಿವೃತ್ತಿಯಾಗುವ ಸರ್ಕಾರಿ ನೌಕರನಿಗೆ ದೊರೆಯುವ ಗರಿಷ್ಠ ಉಪದಾನ ತಿಳಿಸಿ","marks":1,"options":[{"id":"a","text":"ಅ) 20 ಲಕ್ಷ"},{"id":"b","text":"ಆ) 10 ಲಕ್ಷ"},{"id":"c","text":"ಇ) 15 ಲಕ್ಷ"},{"id":"d","text":"ಈ) 50 ಲಕ್ಷ"}]},{"id":"pq8","position":8,"text":"ಸೇರಿಕೆ ಕಾಲದ ಬಗ್ಗೆ ತಿಳಿಸುವ ನಿಯಮಗಳು?","marks":1,"options":[{"id":"a","text":"ಅ) 76 ರಿಂದ 90"},{"id":"b","text":"ಆ) 106 ರಿಂದ 205"},{"id":"c","text":"ಇ) 8(1) ರಿಂದ 8 (50)"},{"id":"d","text":"ಈ) 449 ರಿಂದ 577"}]},{"id":"pq9","position":9,"text":"ಕುಟುಂಬ ನಿವೃತ್ತಿ ವೇತನದ ಗರಿಷ್ಟ ಮೊಬಲಗು?","marks":1,"options":[{"id":"a","text":"ಅ) ರೂ.80,400"},{"id":"b","text":"ಆ) ರೂ.90,000"},{"id":"c","text":"ಇ) ರೂ.50,000"},{"id":"d","text":"ಈ) ರೂ.20,000"}]},{"id":"pq10","position":10,"text":"ಲೆಕ್ಕಪರಿಶೋಧನಾಧಿಕಾರಿ ಎಂದರೆ ಯಾರು?","marks":1,"options":[{"id":"a","text":"ಅ) ಇಲಾಖಾ ಮುಖ್ಯಸ್ಥರು"},{"id":"b","text":"ಆ) ಮಹಾಲೇಖಪಾಲರು"},{"id":"c","text":"ಇ) ಸರ್ಕಾರದ ಕಾರ್ಯದರ್ಶಿ"},{"id":"d","text":"ಈ) ಇಲಾಖಾ ಸಚಿವರು"}]}]}$PAPER$::jsonb -> 'questions')
      as q(id text, position integer, text text, marks integer, options jsonb)
   where not exists (
     select 1 from public.training_questions tq
      where tq.training_id = t.id and tq.kind = 'pre' and tq.version = 1
   )
)
insert into public.training_questions (training_id, kind, version, id, position, text, options, marks)
select training_id, 'pre', 1, id, position, text, options, marks from seeded
on conflict (training_id, kind, version, id) do nothing;

/* the seeded copy is the paper the students were already answering, so it goes
   live straight away — the draft it was built as exists only so the guard
   trigger above can be in place on a re-run */
update public.training_papers p
   set status = 'published', published_at = now(), updated_at = now()
 where p.kind = 'pre' and p.status = 'draft' and p.version = 1
   and exists (
     select 1 from public.training_questions q
      where q.training_id = p.training_id and q.kind = 'pre' and q.version = 1
   );

-- ---------------------------------------------------------------- 6. immutability
create or replace function private.guard_paper_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_paper public.training_papers%rowtype;
begin
  /* a training that was never versioned (rows written straight into the table
     before this migration, or by an older page) keeps working: the paper row
     simply does not exist yet */
  if tg_table_name = 'training_papers' then
    if tg_op = 'DELETE' then
      if old.status <> 'draft' then
        raise exception 'paper-version-immutable' using errcode = '55000';
      end if;
      return old;
    end if;
    if tg_op = 'UPDATE' then
      if old.status = 'retired' then
        raise exception 'paper-version-immutable' using errcode = '55000';
      end if;
      if old.status = 'published' and new.status not in ('published','retired') then
        raise exception 'paper-version-immutable' using errcode = '55000';
      end if;
      if old.status <> 'draft' and new.status = 'draft' then
        raise exception 'paper-version-immutable' using errcode = '55000';
      end if;
      new.training_id := old.training_id;
      new.kind        := old.kind;
      new.version     := old.version;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    v_row := old;
  else
    v_row := new;
  end if;

  select * into v_paper
    from public.training_papers p
   where p.training_id = v_row.training_id
     and p.kind = v_row.kind
     and p.version = v_row.version;

  if found and v_paper.status <> 'draft' then
    raise exception 'paper-version-immutable' using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

drop trigger if exists training_papers_guard on public.training_papers;
create trigger training_papers_guard
  before insert or update or delete on public.training_papers
  for each row execute function private.guard_paper_write();

drop trigger if exists training_questions_guard on public.training_questions;
create trigger training_questions_guard
  before insert or update or delete on public.training_questions
  for each row execute function private.guard_paper_write();

drop trigger if exists training_answer_keys_guard on private.training_answer_keys;
create trigger training_answer_keys_guard
  before insert or update or delete on private.training_answer_keys
  for each row execute function private.guard_paper_write();

-- ============================================================================
-- 7. one reader for both papers (never includes the answer key)
-- ============================================================================
create or replace function private.paper_questions(
  p_training_id text,
  p_kind        text,
  p_version     integer,
  p_with_key    boolean
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_key  jsonb := '{}'::jsonb;
  v_out  jsonb;
begin
  if p_with_key then
    select k.answer_key into v_key
      from private.training_answer_keys k
     where k.training_id = p_training_id and k.kind = p_kind and k.version = p_version;
    v_key := coalesce(v_key, '{}'::jsonb);
  end if;

  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id',       q.id,
             'position', q.position,
             'text',     q.text,
             'marks',    q.marks,
             'options',  (
               select coalesce(jsonb_agg(
                        jsonb_build_object(
                          'id',   case when jsonb_typeof(o.elem) = 'object'
                                       then coalesce(nullif(o.elem ->> 'id', ''), (o.ord - 1)::text)
                                       else (o.ord - 1)::text end,
                          'text', case when jsonb_typeof(o.elem) = 'object'
                                       then coalesce(o.elem ->> 'text', '')
                                       else o.elem #>> '{}' end
                        ) order by o.ord), '[]'::jsonb)
                 from jsonb_array_elements(coalesce(q.options, '[]'::jsonb)) with ordinality as o(elem, ord)
             ),
             'correct', case when p_with_key and (v_key ->> q.id) ~ '^[0-9]+$'
                             then (v_key ->> q.id)::integer else null end
           ) order by q.position), '[]'::jsonb)
    into v_out
    from public.training_questions q
   where q.training_id = p_training_id
     and q.kind = p_kind
     and q.version = p_version;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;
revoke all on function private.paper_questions(text, text, integer, boolean) from public;

comment on function private.paper_questions(text, text, integer, boolean) is
  'Renders one paper version as jsonb. p_with_key=false is the participant view: no correct option is ever included.';

-- ============================================================================
-- 8. what a participant may load: the published paper, without the key
-- ============================================================================
create or replace function public.paper_for_student(
  p_training_id text,
  p_kind        text default 'post'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_t     public.trainings%rowtype;
  v_paper public.training_papers%rowtype;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_approved() then
    raise exception 'not-approved' using errcode = '42501';
  end if;
  if p_kind is distinct from 'pre' and p_kind is distinct from 'post' then
    raise exception 'invalid-kind' using errcode = '22023';
  end if;

  select * into v_t from public.trainings t where t.id = p_training_id;
  if not found then
    raise exception 'training-not-found' using errcode = 'P0002';
  end if;
  if not v_t.published or v_t.archived then
    raise exception 'training-not-open' using errcode = '42501';
  end if;

  select * into v_paper
    from public.training_papers p
   where p.training_id = p_training_id and p.kind = p_kind and p.status = 'published';
  if not found then
    /* a project that has not been migrated yet keeps the questions it always
       had; the page falls back to its own copy of the pre-test paper */
    raise exception 'paper-not-published' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'training_id',  p_training_id,
    'kind',         p_kind,
    'version',      v_paper.version,
    'published_at', v_paper.published_at,
    'questions',    private.paper_questions(p_training_id, p_kind, v_paper.version, false)
  );
end;
$$;
comment on function public.paper_for_student(text, text) is
  'The published paper of one training for an approved participant. Never returns a correct option.';

revoke all on function public.paper_for_student(text, text) from public, anon;
grant execute on function public.paper_for_student(text, text) to authenticated;

-- ============================================================================
-- 9. what an administrator may load: every version, with the key
-- ============================================================================
create or replace function public.admin_paper(
  p_training_id text,
  p_kind        text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_published public.training_papers%rowtype;
  v_draft     public.training_papers%rowtype;
  v_versions  jsonb := '[]'::jsonb;
  v_in_progress integer := 0;
  v_submissions integer := 0;
begin
  if (select auth.uid()) is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;
  if p_kind is distinct from 'pre' and p_kind is distinct from 'post' then
    raise exception 'invalid-kind' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainings t where t.id = p_training_id) then
    raise exception 'training-not-found' using errcode = '23503';
  end if;

  select * into v_published from public.training_papers p
   where p.training_id = p_training_id and p.kind = p_kind and p.status = 'published';
  select * into v_draft from public.training_papers p
   where p.training_id = p_training_id and p.kind = p_kind and p.status = 'draft';

  select coalesce(jsonb_agg(jsonb_build_object(
           'version',      v.version,
           'status',       v.status,
           'note',         v.note,
           'created_at',   v.created_at,
           'published_at', v.published_at,
           'questions',    (select count(*) from public.training_questions q
                             where q.training_id = p_training_id and q.kind = p_kind
                               and q.version = v.version)
         ) order by v.version desc), '[]'::jsonb)
    into v_versions
    from public.training_papers v
   where v.training_id = p_training_id and v.kind = p_kind;

  if p_kind = 'post' then
    select count(*) into v_submissions from public.submissions s where s.training_id = p_training_id;
  else
    select count(*) into v_in_progress from public.pre_test_attempts a
     where a.training_id = p_training_id and a.status = 'in_progress';
  end if;

  return jsonb_build_object(
    'training_id', p_training_id,
    'kind',        p_kind,
    'versions',    v_versions,
    'published', case when v_published.version is null then null else jsonb_build_object(
      'version',      v_published.version,
      'note',         v_published.note,
      'published_at', v_published.published_at,
      'questions',    private.paper_questions(p_training_id, p_kind, v_published.version, true)
    ) end,
    'draft', case when v_draft.version is null then null else jsonb_build_object(
      'version',    v_draft.version,
      'note',       v_draft.note,
      'updated_at', v_draft.updated_at,
      'questions',  private.paper_questions(p_training_id, p_kind, v_draft.version, true)
    ) end,
    'in_progress',  v_in_progress,
    'submissions',  v_submissions,
    'attempts',     case when p_kind = 'pre'
                         then (select count(*) from public.pre_test_attempts a where a.training_id = p_training_id)
                         else v_submissions end
  );
end;
$$;
comment on function public.admin_paper(text, text) is
  'Admin only. Every version of one training''s pre/post paper, including the correct option (the Principal sets it).';

revoke all on function public.admin_paper(text, text) from public, anon;
grant execute on function public.admin_paper(text, text) to authenticated;

-- ============================================================================
-- 10. save (and optionally publish) a paper
-- ============================================================================
create or replace function public.admin_save_paper(
  p_training_id text,
  p_kind        text,
  p_questions   jsonb,
  p_publish     boolean default false,
  p_note        text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_version   integer;
  v_count     integer;
  v_item      record;
  v_opts      jsonb;
  v_opt       record;
  v_key       jsonb := '{}'::jsonb;
  v_rows      integer := 0;
  v_new_id    text;
  v_correct   integer;
  v_published integer;
begin
  if v_uid is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;
  if p_kind is distinct from 'pre' and p_kind is distinct from 'post' then
    raise exception 'invalid-kind' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainings t where t.id = p_training_id) then
    raise exception 'training-not-found' using errcode = '23503';
  end if;
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then
    raise exception 'questions-must-be-an-array' using errcode = '22023';
  end if;

  v_count := jsonb_array_length(p_questions);
  if v_count = 0 then
    raise exception 'paper-needs-a-question' using errcode = '22023';
  end if;
  if v_count > 100 then
    raise exception 'paper-too-long' using errcode = '22023';
  end if;

  /* ---- validate every question before anything is written ---- */
  for v_item in
    select e.value, e.ord
      from jsonb_array_elements(p_questions) with ordinality as e(value, ord)
  loop
    if jsonb_typeof(v_item.value) <> 'object' then
      raise exception 'question % is not an object', v_item.ord using errcode = '22023';
    end if;
    if btrim(coalesce(v_item.value ->> 'text', '')) = '' then
      raise exception 'question-%:empty-text', v_item.ord using errcode = '22023';
    end if;
    if length(v_item.value ->> 'text') > 2000 then
      raise exception 'question-%:text-too-long', v_item.ord using errcode = '22023';
    end if;
    if jsonb_typeof(v_item.value -> 'options') is distinct from 'array'
       or jsonb_array_length(v_item.value -> 'options') <> 4 then
      raise exception 'question-%:four-options', v_item.ord using errcode = '22023';
    end if;
    for v_opt in
      select o.value, o.ord
        from jsonb_array_elements(v_item.value -> 'options') with ordinality as o(value, ord)
    loop
      if btrim(case when jsonb_typeof(v_opt.value) = 'object' then coalesce(v_opt.value ->> 'text', '')
                    else coalesce(v_opt.value #>> '{}', '') end) = '' then
        raise exception 'question-%:empty-option-%', v_item.ord, v_opt.ord using errcode = '22023';
      end if;
      if length(case when jsonb_typeof(v_opt.value) = 'object' then coalesce(v_opt.value ->> 'text', '')
                     else coalesce(v_opt.value #>> '{}', '') end) > 500 then
        raise exception 'question-%:option-too-long', v_item.ord using errcode = '22023';
      end if;
    end loop;

    begin
      v_correct := nullif(btrim(coalesce(v_item.value ->> 'correct', '')), '')::integer;
    exception when others then
      raise exception 'question-%:correct-must-be-an-index', v_item.ord using errcode = '22023';
    end;
    if v_correct is not null and (v_correct < 0 or v_correct > 3) then
      raise exception 'question-%:correct-must-be-an-index', v_item.ord using errcode = '22023';
    end if;
    if p_kind = 'post' and v_correct is null then
      raise exception 'question-%:correct-required', v_item.ord using errcode = '22023';
    end if;
    if coalesce((v_item.value ->> 'marks')::integer, 0) <= 0 then
      raise exception 'question-%:marks-required', v_item.ord using errcode = '22023';
    end if;
  end loop;

  /* ---- the draft version (create it on the first save) ---- */
  select version into v_version
    from public.training_papers
   where training_id = p_training_id and kind = p_kind and status = 'draft';

  if v_version is null then
    select coalesce(max(version), 0) + 1 into v_version
      from public.training_papers
     where training_id = p_training_id and kind = p_kind;

    insert into public.training_papers (training_id, kind, version, status, note)
    values (p_training_id, p_kind, v_version, 'draft', coalesce(p_note, ''));
  else
    update public.training_papers
       set note = coalesce(p_note, note), updated_at = now()
     where training_id = p_training_id and kind = p_kind and version = v_version;
  end if;

  /* ---- replace the draft's questions (the published ones are never touched) ---- */
  delete from public.training_questions
   where training_id = p_training_id and kind = p_kind and version = v_version;

  for v_item in
    select e.value, e.ord
      from jsonb_array_elements(p_questions) with ordinality as e(value, ord)
  loop
    v_rows := v_rows + 1;

    v_new_id := btrim(coalesce(v_item.value ->> 'id', ''));
    if v_new_id = '' or v_new_id !~ '^[A-Za-z0-9_-]{1,40}$'
       or exists (select 1 from public.training_questions q
                   where q.training_id = p_training_id and q.kind = p_kind
                     and q.version = v_version and q.id = v_new_id) then
      v_new_id := p_kind || v_rows;
      while exists (select 1 from public.training_questions q
                     where q.training_id = p_training_id and q.kind = p_kind
                       and q.version = v_version and q.id = v_new_id) loop
        v_new_id := v_new_id || 'x';
      end loop;
    end if;

    /* the post-test keeps the flat ["a","b"] shape the participant paper has
       always used; the pre-test keeps its a/b/c/d option ids because the
       registration snapshot stores the option id */
    if p_kind = 'post' then
      select coalesce(jsonb_agg(btrim(case when jsonb_typeof(o.value) = 'object'
                                            then coalesce(o.value ->> 'text', '')
                                            else coalesce(o.value #>> '{}', '') end) order by o.ord), '[]'::jsonb)
        into v_opts
        from jsonb_array_elements(v_item.value -> 'options') with ordinality as o(value, ord);
    else
      select coalesce(jsonb_agg(jsonb_build_object(
               'id',   case when jsonb_typeof(o.value) = 'object'
                            then coalesce(nullif(o.value ->> 'id', ''), chr((96 + o.ord)::int))
                            else chr((96 + o.ord)::int) end,
               'text', btrim(case when jsonb_typeof(o.value) = 'object'
                                   then coalesce(o.value ->> 'text', '')
                                   else coalesce(o.value #>> '{}', '') end)
             ) order by o.ord), '[]'::jsonb)
        into v_opts
        from jsonb_array_elements(v_item.value -> 'options') with ordinality as o(value, ord);
    end if;

    insert into public.training_questions (training_id, kind, version, id, position, text, options, marks)
    values (p_training_id, p_kind, v_version, v_new_id, v_rows,
            btrim(v_item.value ->> 'text'), v_opts,
            greatest(coalesce((v_item.value ->> 'marks')::integer, 1), 1));

    begin
      v_correct := nullif(btrim(coalesce(v_item.value ->> 'correct', '')), '')::integer;
    exception when others then
      v_correct := null;
    end;
    if v_correct is not null then
      v_key := v_key || jsonb_build_object(v_new_id, v_correct);
    end if;
  end loop;

  delete from private.training_answer_keys
   where training_id = p_training_id and kind = p_kind and version = v_version;
  if v_key <> '{}'::jsonb then
    insert into private.training_answer_keys (training_id, kind, version, answer_key, updated_at, updated_by)
    values (p_training_id, p_kind, v_version, v_key, now(), v_uid);
  end if;

  /* ---- publish ---- */
  if coalesce(p_publish, false) then
    if p_kind = 'post' then
      select count(*) into v_count
        from public.training_questions q
       where q.training_id = p_training_id and q.kind = p_kind and q.version = v_version
         and (v_key ->> q.id) ~ '^[0-9]+$';
      if v_count <> v_rows then
        raise exception 'every question needs a correct option before publishing'
          using errcode = '22023';
      end if;
    end if;

    /* retire the version in use first: the unique index allows one published
       paper per training and kind, and an edit must never leave the training
       without a live paper (hence both statements in one transaction) */
    update public.training_papers
       set status = 'retired', updated_at = now()
     where training_id = p_training_id and kind = p_kind and status = 'published';

    update public.training_papers
       set status = 'published', published_at = now(), published_by = v_uid, updated_at = now()
     where training_id = p_training_id and kind = p_kind and version = v_version;
  end if;

  select version into v_published
    from public.training_papers
   where training_id = p_training_id and kind = p_kind and status = 'published';

  return jsonb_build_object(
    'training_id',       p_training_id,
    'kind',              p_kind,
    'version',           v_version,
    'status',            case when coalesce(p_publish, false) then 'published' else 'draft' end,
    'published_version', v_published,
    'questions',         v_rows
  );
end;
$$;
comment on function public.admin_save_paper(text, text, jsonb, boolean, text) is
  'Admin only. Writes the editable draft of one training''s paper and, when asked, publishes it. Published versions are never modified.';

revoke all on function public.admin_save_paper(text, text, jsonb, boolean, text) from public, anon;
grant execute on function public.admin_save_paper(text, text, jsonb, boolean, text) to authenticated;

-- ============================================================================
-- 11. throw the draft away
-- ============================================================================
create or replace function public.admin_discard_paper_draft(
  p_training_id text,
  p_kind        text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_version integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not-authenticated' using errcode = '28000';
  end if;
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;

  select version into v_version
    from public.training_papers
   where training_id = p_training_id and kind = p_kind and status = 'draft';
  if v_version is null then
    return jsonb_build_object('discarded', false);
  end if;

  delete from public.training_questions
   where training_id = p_training_id and kind = p_kind and version = v_version;
  delete from private.training_answer_keys
   where training_id = p_training_id and kind = p_kind and version = v_version;
  delete from public.training_papers
   where training_id = p_training_id and kind = p_kind and version = v_version;

  return jsonb_build_object('discarded', true, 'version', v_version);
end;
$$;
revoke all on function public.admin_discard_paper_draft(text, text) from public, anon;
grant execute on function public.admin_discard_paper_draft(text, text) to authenticated;

-- ============================================================================
-- 12. marking is done against the version the participant actually saw
-- ============================================================================
drop function if exists public.submit_assessment(text, jsonb, jsonb, text, text, text);

create or replace function public.submit_assessment(
  p_training_id   text,
  p_answers       jsonb,
  p_feedback      jsonb default '{"ratings":{},"answers":{}}'::jsonb,
  p_official_name text default '',
  p_kgid          text default '',
  p_email         text default '',
  p_paper_version integer default null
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
  v_version      integer;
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

  /* Which paper is being marked? The version the participant's page was built
     from, so a paper edited (and published) while they were still answering
     cannot change what they are marked against. Without that hint the live
     published version is used. */
  if p_paper_version is null then
    select p.version into v_version
      from public.training_papers p
     where p.training_id = p_training_id and p.kind = 'post' and p.status = 'published';
  else
    select p.version into v_version
      from public.training_papers p
     where p.training_id = p_training_id and p.kind = 'post'
       and p.version = p_paper_version and p.status in ('published','retired');
  end if;

  if v_version is null then
    if exists (select 1 from public.training_papers p
                where p.training_id = p_training_id and p.kind = 'post') then
      raise exception 'paper-not-published' using errcode = '55000';
    end if;
    /* rows written before this migration (or straight into the table by an
       older page) keep being marked exactly as they were */
    select coalesce(max(q.version), 1) into v_version
      from public.training_questions q
     where q.training_id = p_training_id and q.kind = 'post';
  end if;

  select k.answer_key into v_key
  from private.training_answer_keys k
  where k.training_id = p_training_id and k.kind = 'post' and k.version = v_version;
  if v_key is null then
    raise exception 'answer-key-missing' using errcode = '55000';
  end if;

  for v_q in
    select q.id, q.marks
    from public.training_questions q
    where q.training_id = p_training_id and q.kind = 'post' and q.version = v_version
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

  if v_questions = 0 then
    raise exception 'paper-empty' using errcode = '55000';
  end if;

  if v_total_marks > 0 then
    v_pct := round(v_earned::numeric * 100 / v_total_marks)::integer;
  end if;
  v_passed := v_pct >= v_training.passing;
  v_name   := coalesce(nullif(btrim(p_official_name), ''), nullif(v_profile.official_name, ''), v_profile.email);

  insert into public.submissions (
    student_id, training_id, official_name, kgid, email, designation,
    answers, feedback, correct_count, wrong_count, total_marks, marks_obtained,
    percentage, passing_percent, pass_status, submitted_at, scored_at, paper_version
  ) values (
    v_uid, p_training_id, v_name,
    coalesce(nullif(btrim(p_kgid), ''), v_profile.kgid),
    coalesce(nullif(btrim(p_email), ''), v_profile.email),
    v_profile.designation,
    coalesce(p_answers, '{}'::jsonb),
    coalesce(p_feedback, '{"ratings":{},"answers":{}}'::jsonb),
    v_correct, v_questions - v_correct, v_total_marks, v_earned,
    v_pct, v_training.passing, v_passed, now(), now(), v_version
  ) returning id into v_submission;

  /* The certificate is NOT minted here. A passing participant requests it and
     the Principal approves that request; v_serial therefore stays null. */

  return jsonb_build_object(
    'submission_id', v_submission,
    'paper_version', v_version,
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

revoke all on function public.submit_assessment(text, jsonb, jsonb, text, text, text, integer) from public, anon;
grant execute on function public.submit_assessment(text, jsonb, jsonb, text, text, text, integer) to authenticated;

comment on function public.submit_assessment(text, jsonb, jsonb, text, text, text, integer) is
  'Grades one attempt against the exact paper version it was written on and stores that version with the result.';

-- ============================================================================
-- 13. the admin analysis follows the live paper (and says which version)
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
  v_analysed   integer;
  v_version    integer;
  v_versions   jsonb := '[]'::jsonb;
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

  select p.version into v_version
    from public.training_papers p
   where p.training_id = p_training_id and p.kind = 'post' and p.status = 'published';

  if v_version is null then
    select coalesce(max(q.version), 1) into v_version
      from public.training_questions q
     where q.training_id = p_training_id and q.kind = 'post';
  end if;

  select k.answer_key into v_key
  from private.training_answer_keys k
  where k.training_id = p_training_id and k.kind = 'post' and k.version = v_version;

  select count(*) into v_submissions
  from public.submissions s
  where s.training_id = p_training_id;

  /* only the papers written on this version are counted question by question;
     an older paper was a different set of questions */
  select count(*) into v_analysed
  from public.submissions s
  where s.training_id = p_training_id and s.paper_version = v_version;

  select coalesce(jsonb_agg(jsonb_build_object('version', s.paper_version, 'submissions', s.n)
                            order by s.paper_version desc), '[]'::jsonb)
    into v_versions
    from (select paper_version, count(*) as n
            from public.submissions
           where training_id = p_training_id
           group by paper_version) s;

  for v_q in
    select q.id, q.position, q.text, q.options, q.marks
    from public.training_questions q
    where q.training_id = p_training_id and q.kind = 'post' and q.version = v_version
    order by q.position
  loop
    select coalesce(jsonb_agg(n order by i), '[]'::jsonb) into v_counts
    from (
      select idx.i as i,
             (select count(*)
                from public.submissions s
               where s.training_id = p_training_id
                 and s.paper_version = v_version
                 and (s.answers ->> v_q.id) ~ '^[0-9]+$'
                 and (s.answers ->> v_q.id)::integer = idx.i) as n
      from generate_series(0, greatest(coalesce(jsonb_array_length(v_q.options), 1) - 1, 0)) as idx(i)
    ) counted;

    select count(*) into v_answered
    from public.submissions s
    where s.training_id = p_training_id
      and s.paper_version = v_version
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
        and s.paper_version = v_version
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
    'version',     v_version,
    'submissions', v_submissions,
    'analysed',    v_analysed,
    'versions',    v_versions,
    'questions',   v_questions
  );
end;
$$;

comment on function public.admin_post_test_analysis(text) is
  'Admin only. Per-question answer distribution and the correct option for the published paper of one training, read from private.training_answer_keys.';

revoke all on function public.admin_post_test_analysis(text) from public, anon;
grant execute on function public.admin_post_test_analysis(text) to authenticated;

-- ============================================================================
-- 14. the old answer-key entry point only ever touches a draft
-- ============================================================================
create or replace function public.admin_save_answer_key(p_training_id text, p_answer_key jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_bad     text;
  v_version integer;
begin
  if not public.is_admin() then
    raise exception 'not-admin' using errcode = '42501';
  end if;
  if p_answer_key is null or jsonb_typeof(p_answer_key) <> 'object' then
    raise exception 'answer key must be a JSON object' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainings t where t.id = p_training_id) then
    raise exception 'training-not-found' using errcode = '23503';
  end if;

  select version into v_version
    from public.training_papers
   where training_id = p_training_id and kind = 'post' and status = 'draft';

  if v_version is null then
    if exists (select 1 from public.training_papers p
                where p.training_id = p_training_id and p.kind = 'post') then
      /* a published paper's key is part of the snapshot: it can only be
         changed by publishing a new version */
      raise exception 'paper-version-immutable' using errcode = '55000';
    end if;
    select coalesce(max(q.version), 1) into v_version
      from public.training_questions q
     where q.training_id = p_training_id and q.kind = 'post';
  end if;

  select e.key into v_bad
  from jsonb_each_text(p_answer_key) as e(key, value)
  where e.value !~ '^[0-9]+$'
     or not exists (
       select 1 from public.training_questions q
       where q.training_id = p_training_id and q.kind = 'post'
         and q.version = v_version and q.id = e.key
     )
  limit 1;
  if v_bad is not null then
    raise exception 'answer key has an unknown question or non-numeric option: %', v_bad using errcode = '22023';
  end if;

  insert into private.training_answer_keys (training_id, kind, version, answer_key, updated_at, updated_by)
  values (p_training_id, 'post', v_version, p_answer_key, now(), (select auth.uid()))
  on conflict (training_id, kind, version) do update
    set answer_key = excluded.answer_key,
        updated_at = now(),
        updated_by = excluded.updated_by;
end;
$$;

-- ============================================================================
-- 15. pin the pre-test version when an attempt starts
-- ============================================================================
create or replace function private.stamp_pre_paper_version()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     or (tg_op = 'UPDATE' and new.started_at is distinct from old.started_at) then
    new.paper_version := coalesce((
      select p.version from public.training_papers p
       where p.training_id = new.training_id and p.kind = 'pre' and p.status = 'published'), 1);
  end if;
  return new;
end;
$$;

do $$
begin
  if to_regclass('public.pre_test_attempts') is not null then
    drop trigger if exists pre_test_attempts_pin_paper on public.pre_test_attempts;
    create trigger pre_test_attempts_pin_paper
      before insert or update on public.pre_test_attempts
      for each row execute function private.stamp_pre_paper_version();
  end if;
end $$;

create or replace function private.stamp_pre_registration_version()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT'
     or new.pre_assessment is distinct from old.pre_assessment then
    new.pre_paper_version := coalesce((
      select p.version from public.training_papers p
       where p.training_id = new.training_id and p.kind = 'pre' and p.status = 'published'), 1);
  end if;
  return new;
end;
$$;

drop trigger if exists participant_registrations_pin_paper on public.participant_registrations;
create trigger participant_registrations_pin_paper
  before insert or update on public.participant_registrations
  for each row execute function private.stamp_pre_registration_version();

-- ============================================================================
-- 16. who may read the papers
-- ============================================================================
alter table public.training_papers enable row level security;

revoke all on public.training_papers from anon, authenticated;
grant select on public.training_papers to authenticated;

drop policy if exists training_papers_select on public.training_papers;
create policy training_papers_select on public.training_papers
  for select to authenticated
  using (public.can_read_training(training_id) and (public.is_admin() or status = 'published'));

/* a participant may read the questions of a published paper only; an
   administrator reads every version, and rows that were never versioned
   (written before this migration) stay readable so nothing disappears.

   The status is read through a SECURITY DEFINER helper on purpose: a policy on
   training_questions that looked at public.training_papers directly would see
   only what *that* table's own policy allows, i.e. never a retired version,
   and would happily hand a participant last term's paper. */
create or replace function public.paper_visible(
  p_training_id text,
  p_kind        text,
  p_version     integer
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when public.is_admin() then true
    else coalesce((
      select p.status = 'published'
        from public.training_papers p
       where p.training_id = p_training_id and p.kind = p_kind and p.version = p_version
    ), true)   -- never versioned: the rows that existed before this migration
  end;
$$;
comment on function public.paper_visible(text, text, integer) is
  'True when the caller may read the questions of this paper version: an administrator always, a participant only for the published one.';
revoke all on function public.paper_visible(text, text, integer) from public, anon;
grant execute on function public.paper_visible(text, text, integer) to authenticated;

drop policy if exists training_questions_select on public.training_questions;
create policy training_questions_select on public.training_questions
  for select to authenticated
  using (public.can_read_training(training_id) and public.paper_visible(training_id, kind, version));

-- ============================================================================
-- 17. a brand-new training starts with the standard pre-test paper
-- ----------------------------------------------------------------------------
-- Before this migration every training shared one pre-test (a constant in the
-- page). The template is kept here in one place and copied into a training the
-- moment it is created, so a new training always has a working pre-test that
-- the Principal can then edit or replace — never an empty one.
-- ============================================================================
create table if not exists private.pre_paper_template (
  id        boolean primary key default true check (id),
  questions jsonb not null,
  constraint pre_paper_template_array check (jsonb_typeof(questions) = 'array')
);

insert into private.pre_paper_template (id, questions)
values (true, $PAPER${"questions":[{"id":"pq1","position":1,"text":"ರಜೆಯನ್ನು ಹಕ್ಕೆಂಬಂತೆ ಕೋರುವಂತಿಲ್ಲವೆಂದು ಕೆಸಿಎಸ್‌ಆರ್‌ ಯಾವ ನಿಯಮದಲ್ಲಿ ಹೇಳಲಾಗಿದೆ?","marks":1,"options":[{"id":"a","text":"ಅ) ನಿಯಮ 107"},{"id":"b","text":"ಆ) ನಿಯಮ 108"},{"id":"c","text":"ಇ) ನಿಯಮ 113"},{"id":"d","text":"ಈ) ನಿಯಮ 114"}]},{"id":"pq2","position":2,"text":"ಪರಿವರ್ತಿತ ರಜೆಯನ್ನು ಗಳಿಕೆ ರಜೆಯ ಜೊತೆ ಸಂಯೋಜನೆಯಡಿ ಎಷ್ಟು ದಿನಗಳ ವರೆಗೆ ರಜೆಯನ್ನು ಮಂಜೂರು ಮಾಡಬಹುದು?","marks":1,"options":[{"id":"a","text":"ಅ) 90 ದಿನ"},{"id":"b","text":"ಆ) 100 ದಿನ"},{"id":"c","text":"ಇ) 120 ದಿನ"},{"id":"d","text":"ಈ) 180 ದಿನ"}]},{"id":"pq3","position":3,"text":"ಕೇಂದ್ರ ಸ್ಥಳದಿಂದ ಎಷ್ಟು ಕಿ.ಮೀ ವ್ಯಾಪ್ತಿಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದಾಗ ಪ್ರಯಾಣದ ಭತ್ಯೆಗೆ ಅವಕಾಶವಿರುವುದಿಲ್ಲ?","marks":1,"options":[{"id":"a","text":"ಅ) 6"},{"id":"b","text":"ಆ) 10"},{"id":"c","text":"ಇ) 8"},{"id":"d","text":"ಈ) 18"}]},{"id":"pq4","position":4,"text":"ಕೆಸಿಎಸ್‌ಆರ್‌ ನಿಯಮ 514ರ ಪ್ರಕಾರ ದಿನ ಭತ್ಯೆ ಲೆಕ್ಕಾಚಾರದಲ್ಲಿ 6 ಗಂಟೆಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದ ಸಂದರ್ಭದಲ್ಲಿ ಲಭ್ಯವಾಗುವ ದಿನಭತ್ಯೆ ಎಷ್ಟು?","marks":1,"options":[{"id":"a","text":"ಅ) 1"},{"id":"b","text":"ಆ) 1/2"},{"id":"c","text":"ಇ) ಇಲ್ಲ"},{"id":"d","text":"ಈ) 1/4"}]},{"id":"pq5","position":5,"text":"ಕರ್ನಾಟಕ ನಾಗರಿಕ ಸೇವಾ ನಿಯಮಗಳು ಜಾರಿಗೆ ಬಂದ ವರ್ಷ ಯಾವುದು?","marks":1,"options":[{"id":"a","text":"ಅ) ಏಪ್ರಿಲ್ 1958"},{"id":"b","text":"ಆ) ಮೇ 1958"},{"id":"c","text":"ಇ) ಜನವರಿ 1957"},{"id":"d","text":"ಈ) ಡಿಸೆಂಬರ್ 1957"}]},{"id":"pq6","position":6,"text":"ವೇತನ ಎಂದರೆ ಈ ಕೆಳಕಂಡದನ್ನು ಒಳಗೊಂಡಿರುವುದಿಲ್ಲ?","marks":1,"options":[{"id":"a","text":"ಅ) ಮೂಲ ವೇತನ"},{"id":"b","text":"ಆ) ವೈಯಕ್ತಿಕ ವೇತನ"},{"id":"c","text":"ಇ) ಸ್ಥಗಿತ ವೇತನ"},{"id":"d","text":"ಈ) ಸ್ಥಳೀಯ ಭತ್ಯೆ"}]},{"id":"pq7","position":7,"text":"ನಿವೃತ್ತಿಯಾಗುವ ಸರ್ಕಾರಿ ನೌಕರನಿಗೆ ದೊರೆಯುವ ಗರಿಷ್ಠ ಉಪದಾನ ತಿಳಿಸಿ","marks":1,"options":[{"id":"a","text":"ಅ) 20 ಲಕ್ಷ"},{"id":"b","text":"ಆ) 10 ಲಕ್ಷ"},{"id":"c","text":"ಇ) 15 ಲಕ್ಷ"},{"id":"d","text":"ಈ) 50 ಲಕ್ಷ"}]},{"id":"pq8","position":8,"text":"ಸೇರಿಕೆ ಕಾಲದ ಬಗ್ಗೆ ತಿಳಿಸುವ ನಿಯಮಗಳು?","marks":1,"options":[{"id":"a","text":"ಅ) 76 ರಿಂದ 90"},{"id":"b","text":"ಆ) 106 ರಿಂದ 205"},{"id":"c","text":"ಇ) 8(1) ರಿಂದ 8 (50)"},{"id":"d","text":"ಈ) 449 ರಿಂದ 577"}]},{"id":"pq9","position":9,"text":"ಕುಟುಂಬ ನಿವೃತ್ತಿ ವೇತನದ ಗರಿಷ್ಟ ಮೊಬಲಗು?","marks":1,"options":[{"id":"a","text":"ಅ) ರೂ.80,400"},{"id":"b","text":"ಆ) ರೂ.90,000"},{"id":"c","text":"ಇ) ರೂ.50,000"},{"id":"d","text":"ಈ) ರೂ.20,000"}]},{"id":"pq10","position":10,"text":"ಲೆಕ್ಕಪರಿಶೋಧನಾಧಿಕಾರಿ ಎಂದರೆ ಯಾರು?","marks":1,"options":[{"id":"a","text":"ಅ) ಇಲಾಖಾ ಮುಖ್ಯಸ್ಥರು"},{"id":"b","text":"ಆ) ಮಹಾಲೇಖಪಾಲರು"},{"id":"c","text":"ಇ) ಸರ್ಕಾರದ ಕಾರ್ಯದರ್ಶಿ"},{"id":"d","text":"ಈ) ಇಲಾಖಾ ಸಚಿವರು"}]}]}$PAPER$::jsonb -> 'questions')
on conflict (id) do nothing;

create or replace function private.seed_pre_paper()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_tpl jsonb;
begin
  if exists (select 1 from public.training_papers p
              where p.training_id = new.id and p.kind = 'pre') then
    return new;
  end if;

  select t.questions into v_tpl from private.pre_paper_template t where t.id;
  if v_tpl is null then
    return new;
  end if;

  insert into public.training_papers (training_id, kind, version, status, note)
  values (new.id, 'pre', 1, 'draft', 'Standard pre-test paper');

  insert into public.training_questions (training_id, kind, version, id, position, text, options, marks)
  select new.id, 'pre', 1, q.id, q.position, q.text, q.options, q.marks
    from jsonb_to_recordset(v_tpl) as q(id text, position integer, text text, marks integer, options jsonb);

  update public.training_papers
     set status = 'published', published_at = now(), updated_at = now()
   where training_id = new.id and kind = 'pre' and version = 1;

  return new;
end;
$$;
revoke all on function private.seed_pre_paper() from public;

drop trigger if exists trainings_seed_pre_paper on public.trainings;
create trigger trainings_seed_pre_paper
  after insert on public.trainings
  for each row execute function private.seed_pre_paper();
