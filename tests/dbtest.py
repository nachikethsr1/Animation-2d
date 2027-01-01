"""Applies every migration to a throw-away PostgreSQL cluster and drives the
registration + certificate-approval RPCs through real RLS and real roles.
Run: python3 tests/dbtest.py"""
import glob, io, json, os, sys
import psycopg, pgserver

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MIG = sorted(glob.glob(os.path.join(REPO, 'supabase/migrations/*.sql')))
fails = []
def check(cond, label, detail=''):
    print(('  PASS  ' if cond else '  FAIL  ') + label + ('' if cond or not detail else '  [' + str(detail) + ']'))
    if not cond: fails.append(label)

srv = pgserver.get_server('/tmp/pgdata', cleanup_mode=None)
root = psycopg.connect(srv.get_uri(), autocommit=True)
root.execute("select pg_terminate_backend(pid) from pg_stat_activity where datname='dti_test' and pid<>pg_backend_pid()")
root.execute("drop database if exists dti_test")
root.execute("create database dti_test")
root.close()
cur = psycopg.connect(srv.get_uri().replace('/postgres?', '/dti_test?'), autocommit=True).cursor()

cur.execute("""
create schema if not exists auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text,
  raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
create or replace function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$ select current_user::text $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
grant usage on schema auth to anon, authenticated;
create schema if not exists storage;
create table storage.buckets (id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects (id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets(id), name text, owner uuid,
  metadata jsonb default '{}'::jsonb, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant usage on schema public to anon, authenticated;
""")
MIG_STATE = [m for m in MIG if os.path.basename(m).startswith('20261127160000')]
MIG_REST  = [m for m in MIG if m not in MIG_STATE]
for path in MIG_REST:
    cur.execute(io.open(path, encoding='utf-8').read())
print('applied %d migrations (the pre-test state migration is held back so the '
      'backfill can run against rows that already existed)' % len(MIG_REST))

def as_role(uid, role='authenticated'):
    cur.execute("reset role")
    cur.execute("select set_config('test.uid', %s, false)", (str(uid) if uid else '',))
    cur.execute("set role " + role)

def expect_error(label, sql, params, needle):
    try:
        cur.execute(sql, params)
        check(False, label, 'no error raised')
    except psycopg.errors.Error as e:
        check(needle in str(e), label, str(e)[:110])

# ---------------------------------------------------------------- fixtures
ADMIN = '33333333-3333-3333-3333-333333333333'
STU   = '11111111-1111-1111-1111-111111111111'
STU2  = '22222222-2222-2222-2222-222222222222'
FAIL  = '44444444-4444-4444-4444-444444444444'
BF1   = '55555555-5555-5555-5555-555555555551'
BF2   = '55555555-5555-5555-5555-555555555552'
OLDADM = '77777777-7777-7777-7777-777777777777'
MULTI = '88888888-8888-8888-8888-888888888888'
STU3  = '66666666-6666-6666-6666-666666666663'
STU4  = '66666666-6666-6666-6666-666666666664'

cur.execute("""insert into auth.users (id,email,raw_user_meta_data) values
 (%s,'ravi@example.com','{"name":"ರಮೇಶ್ ಎಂ"}'),
 (%s,'sudha@example.com','{"name":"ಸುಜಾತಾ ಕೆ"}'),
 (%s,'dtiblrurban@gmail.com','{"name":"ನಿರ್ವಾಹಕ"}'),
 (%s,'fail@example.com','{"name":"ಅನುತ್ತೀರ್ಣ"}'),
 (%s,'bf1@example.com','{"name":"ಹಿಂದಿನ ಒಂದು"}'),
 (%s,'bf2@example.com','{"name":"ಹಿಂದಿನ ಎರಡು"}'),
 (%s,'savithakh80@gmail.com','{"name":"ಹಿಂದಿನ ನಿರ್ವಾಹಕ"}')""",
  (STU, STU2, ADMIN, FAIL, BF1, BF2, OLDADM))
cur.execute("select count(*) from public.profiles")
check(cur.fetchone()[0] == 7, 'sign-up trigger still creates one profile per account')
# the live project already has these profiles, so the migration must fix the
# rows that exist (dbtest creates them from auth.users, i.e. after the SQL ran)
cur.execute("update public.profiles set role='student', official_name='ಹಿಂದಿನ ಹೆಸರು' where id=%s", (OLDADM,))
cur.execute("update public.profiles set official_name='ಹಿಂದಿನ ಹೆಸರು' where id=%s", (ADMIN,))
MIG_SECOND_ADMIN = [m for m in MIG if 'second_admin' in m][0]
cur.execute(io.open(MIG_SECOND_ADMIN, encoding='utf-8').read())
cur.execute("select role, official_name, status from public.profiles where id=%s", (OLDADM,))
row = cur.fetchone()
check(row[0] == 'admin', 'savithakh80@gmail.com is an administrator again', row)
check(row[1] == 'Savitha kh', 'and carries the printed administrator name', row)
check(row[2] == 'approved', 'and is approved', row)
cur.execute("select count(*) from public.profiles where role='admin'")
check(cur.fetchone()[0] == 2, 'both institute addresses are administrators')
# the sign-up trigger itself promotes the second address, not just this update
NEWADM = '88888888-8888-8888-8888-888888888888'
cur.execute("insert into auth.users (id,email,raw_user_meta_data) values "
            "(%s,'savithakh80@gmail.com','{\"name\":\"ಹೊಸ ನಿರ್ವಾಹಕ\"}')", (NEWADM,))
cur.execute("select role, status from public.profiles where id=%s", (NEWADM,))
check(cur.fetchone() == ('admin', 'approved'),
      'a fresh sign-in with that address is created as an administrator')
cur.execute("delete from public.profiles where id=%s", (NEWADM,))
cur.execute("delete from auth.users where id=%s", (NEWADM,))
cur.execute("update public.profiles set status='approved', official_name='', kgid='' "
            "where id in (%s,%s,%s,%s,%s)", (STU, STU2, FAIL, BF1, BF2))
cur.execute("update public.profiles set status='approved' where id=%s", (ADMIN,))
cur.execute("select role,status,email from public.profiles where id=%s", (ADMIN,))
check(cur.fetchone() == ('admin', 'approved', 'dtiblrurban@gmail.com'),
      'dtiblrurban@gmail.com becomes the approved administrator')
cur.execute("select email from public.profiles where role='admin' order by email")
check([r[0] for r in cur.fetchall()] == ['dtiblrurban@gmail.com', 'savithakh80@gmail.com'],
      'exactly the two institute addresses are administrators')
cur.execute("select official_name from public.profiles where id=%s", (ADMIN,))
check(cur.fetchone()[0] == 'Savitha kh', 'the first administrator prints the same name')

cur.execute("""insert into public.trainings (id,title,date,published,archived) values
 ('t_ksr','ಕ.ನಾ.ಸೇ ನಿ 1957 – ಸೇವಾ ಸೌಲಭ್ಯಗಳು','19-11-2026 – 21-11-2026',true,false),
 ('t_old','ಹಳೆಯ ತರಬೇತಿ','01-10-2026 – 02-10-2026',true,true)""")
# ---------------------------------------------------------------- backfill fixture
FULL_PAPER = json.dumps([{'qid': 'pq%d' % i, 'optionId': 'c', 'optionText': 'ಇ) x'} for i in range(1, 11)],
                        ensure_ascii=False)
PARTIAL_PAPER = json.dumps([{'qid': 'pq1', 'optionId': 'c', 'optionText': 'ಇ) x'}], ensure_ascii=False)
cur.execute("""insert into public.participant_registrations
    (user_id, training_id, participant_name, account_email, pre_assessment, submitted_at, updated_at)
  values (%s,'t_ksr','ಹಿಂದಿನ ಒಂದು','bf1@example.com', %s::jsonb, '2026-11-20 08:15:00+00', '2026-11-20 08:15:00+00'),
         (%s,'t_ksr','ಹಿಂದಿನ ಎರಡು','bf2@example.com', %s::jsonb, '2026-11-21 09:00:00+00', '2026-11-21 09:00:00+00')""",
  (BF1, FULL_PAPER, BF2, PARTIAL_PAPER))

for path in MIG_STATE:
    cur.execute(io.open(path, encoding='utf-8').read())
print('applied the pre-test state migration over two pre-existing registrations')

# the papers migration ran before pre_test_attempts existed (dbtest holds that
# one back), so it is re-applied here — which also proves it is re-runnable
cur.execute(io.open([m for m in MIG if 'question_papers' in m][0], encoding='utf-8').read())

cur.execute("select status, completed_at, draft from public.pre_test_attempts where user_id=%s", (BF1,))
row = cur.fetchone()
check(row is not None and row[0] == 'completed', 'an existing registration with a complete paper is backfilled as completed')
check(row[1] is not None and str(row[1])[:10] == '2026-11-20', 'with its original submission time', row[1])
cur.execute("select status, completed_at from public.pre_test_attempts where user_id=%s", (BF2,))
row = cur.fetchone()
check(row[0] == 'in_progress' and row[1] is None, 'an existing registration without a complete paper is backfilled as in_progress')

cur.execute("""insert into public.training_questions (training_id,id,position,text,options,marks) values
 ('t_ksr','q1',1,'ಪ್ರಶ್ನೆ ಒಂದು','["ಅ","ಆ","ಇ","ಈ"]'::jsonb,1),
 ('t_ksr','q2',2,'ಪ್ರಶ್ನೆ ಎರಡು','["ಅ","ಆ","ಇ","ಈ"]'::jsonb,1)""")
as_role(ADMIN)
cur.execute("select public.admin_save_answer_key('t_ksr', '{\"q1\":\"1\",\"q2\":\"2\"}'::jsonb)")
cur.execute("reset role")
cur.execute("select count(*) from public.training_questions where kind='post'")
check(cur.fetchone()[0] == 2, 'two questions on the test training')

# ---------------------------------------------------------------- registration (regression)
REG = json.dumps({
  "participant_name": " ರಮೇಶ್ ಎಂ ", "designation": "ಲೇಖಕರು", "designation_grade": "ಬಿ",
  "qualification": "ಬಿ.ಎ.", "gender": "ಗಂಡು", "caste_category": "ಸಾಮಾನ್ಯ",
  "department": "ಅರಣ್ಯ ಇಲಾಖೆ", "mobile": "9876543210", "personal_email": "  Ramesh@Example.com ",
  "attendance_date": "2026-11-19", "attendance_time": "ಪೂರ್ವಾಹ್ನ",
  "service_join_date": "2010-06-01", "kgid": "0012345678", "appointment_type": "ನೇರ",
  "office_address": "ಬೆಂಗಳೂರು", "office_phone": "08023456789", "office_email": "Office@Example.com",
  "previous_training": "ಇಲ್ಲ",
  "pre_assessment": [{"qid": "pq1", "question": "ಪ್ರಶ್ನೆ", "position": 1, "marks": 1,
                      "optionId": "c", "optionText": "ಇ) ನಿಯಮ 113"}],
  "pre_test_version": 1}, ensure_ascii=False)

as_role(STU)
cur.execute("select public.submit_participant_registration('t_ksr', %s::jsonb)", (REG,))
r1 = cur.fetchone()[0]
check(r1['participant_name'] == 'ರಮೇಶ್ ಎಂ' and r1['kgid'] == '0012345678', 'registration still trims and stores the record')
cur.execute("select count(*) from public.participant_registrations")
check(cur.fetchone()[0] == 1, 'one registration row for one submission')
check(len(cur.execute("select 1 from pg_policies where tablename='participant_registrations'").fetchall()) == 4,
      'the registration table still has its four policies')

# ---------------------------------------------------------------- the training's own day and session
cur.execute("reset role")
cur.execute("select data_type from information_schema.columns where table_name='trainings' and column_name='session_date'")
row = cur.fetchone()
check(row is not None, 'trainings.session_date exists', row)
cur.execute("select data_type from information_schema.columns where table_name='trainings' and column_name='session_slot'")
row = cur.fetchone()
check(row is not None, 'trainings.session_slot exists', row)

cur.execute("update public.trainings set session_date='2026-11-19', session_slot='ಪೂರ್ವಾಹ್ನ' where id='t_ksr'")
expect_error('only ಪೂರ್ವಾಹ್ನ / ಅಪರಾಹ್ನ (or empty) is accepted as a session',
             "update public.trainings set session_slot='ರಾತ್ರಿ' where id='t_ksr'", (), 'trainings_session_slot_check')

# the participant's payload says something else; the training wins
CONFLICT = json.loads(REG)
CONFLICT['attendance_date'] = '2026-01-01'
CONFLICT['attendance_time'] = 'ಅಪರಾಹ್ನ'
CONFLICT['kgid'] = '0099999999'
as_role(FAIL)
cur.execute("select public.submit_participant_registration('t_ksr', %s::jsonb)",
            (json.dumps(CONFLICT, ensure_ascii=False),))
row = cur.fetchone()[0]
cur.execute("reset role")
check(str(row['attendance_date'])[:10] == '2026-11-19',
      'the registration stores the date the office set, not the one in the payload', row['attendance_date'])
check(row['attendance_time'] == 'ಪೂರ್ವಾಹ್ನ',
      'and the session the office set', row['attendance_time'])

# a training that has neither still falls back to the payload, so an older page
# and every registration already stored keep working
cur.execute("insert into public.trainings (id,title,date,published,archived) "
            "values ('t_nosess','ಹೊಸ ತರಬೇತಿ','',true,false)")
as_role(BF1)
cur.execute("select public.submit_participant_registration('t_nosess', %s::jsonb)",
            (json.dumps(CONFLICT, ensure_ascii=False),))
row = cur.fetchone()[0]
cur.execute("reset role")
check(str(row['attendance_date'])[:10] == '2026-01-01',
      'without a training date the payload is still used (older page)', row['attendance_date'])
check(row['attendance_time'] == 'ಅಪರಾಹ್ನ', 'and its session', row['attendance_time'])
cur.execute("select session_slot from public.trainings where id='t_nosess'")
check(cur.fetchone()[0] == '', 'a training with no session stores an empty string, never null')

# ---------------------------------------------------------------- certificates are not minted at submit
as_role(STU)
qids = ['q1', 'q2']
cur.execute("select public.submit_assessment('t_ksr', %s::jsonb, '{}'::jsonb, 'ರಮೇಶ್ ಎಂ', '0012345678', 'ravi@example.com')",
            (json.dumps({qids[0]: '1', qids[1]: '2'}),))
res = cur.fetchone()[0]
check(res['passed'] is True and res['percentage'] == 100, 'marking still scores the paper', res)
check(res['certificate_serial'] is None, 'no serial is minted by submit_assessment any more')
cur.execute("reset role")
cur.execute("select count(*) from public.certificates")
check(cur.fetchone()[0] == 0, 'a passed participant owns no certificate before approval')
cur.execute("select certificate_serial from public.submissions where student_id=%s", (STU,))
check(cur.fetchone()[0] is None, 'the submission carries no certificate number yet')

# a failing submission for the other student
as_role(FAIL)
cur.execute("select public.submit_assessment('t_ksr', %s::jsonb, '{}'::jsonb, 'ಅನುತ್ತೀರ್ಣ', '555', 'fail@example.com')",
            (json.dumps({qids[0]: '3', qids[1]: '4'}),))
res = cur.fetchone()[0]
check(res['passed'] is False, 'a weak paper still fails', res)

# ---------------------------------------------------------------- request
as_role(STU)
cur.execute("select id from public.submissions where student_id=%s", (STU,))
SUB_ID = cur.fetchone()[0]
cur.execute("select public.request_certificate(%s)", (SUB_ID,))
req = cur.fetchone()[0]
check(req['status'] == 'pending', 'the participant can request the certificate')
check(req['student_name'] == 'ರಮೇಶ್ ಎಂ', 'the request snapshots the participant name')
check(req['account_email'] == 'ravi@example.com', 'the request snapshots the account email')
check(req['request_count'] == 1, 'a first request is counted')
expect_error('a duplicate request is refused', "select public.request_certificate(%s)", (SUB_ID,), 'already-requested')

as_role(STU2)
expect_error('another participant cannot request for that submission',
             "select public.request_certificate(%s)", (SUB_ID,), 'submission-not-found')
cur.execute("select count(*) from public.certificate_requests")
check(cur.fetchone()[0] == 0, 'a participant sees only their own requests')

as_role(STU)
cur.execute("select count(*) from public.certificate_requests")
check(cur.fetchone()[0] == 1, 'the owner sees the request')
expect_error('a participant cannot insert a request by hand',
             "insert into public.certificate_requests (submission_id,user_id,training_id) values (%s,%s,'t_ksr')",
             (SUB_ID, STU), 'permission denied')
expect_error('a participant cannot approve their own request',
             "update public.certificate_requests set status='approved' where submission_id=%s", (SUB_ID,),
             'permission denied')
expect_error('a participant cannot call the review RPC',
             "select public.review_certificate_request(%s, true, '')", (req['id'],), 'not-admin')

as_role(ADMIN)
cur.execute("select count(*) from public.certificate_requests")
check(cur.fetchone()[0] == 1, 'the administrator sees every request')
cur.execute("select public.review_certificate_request(%s, true, '')", (req['id'],))
apr = cur.fetchone()[0]
check(apr['status'] == 'approved', 'the administrator can approve a request')
cur.execute("select serial, student_name, marks, total, percentage from public.certificates")
cert = cur.fetchone()
check(cert is not None, 'approval mints exactly one certificate')
check(cert[0].startswith('DTI-BNG-') and len(cert[0].split('-')) == 4, 'the serial follows the institute format', cert[0])
check(cert[1] == 'ರಮೇಶ್ ಎಂ' and cert[2] == 2 and cert[3] == 2 and cert[4] == 100,
      'the certificate carries the name and the score', cert)
cur.execute("select certificate_serial from public.submissions where id=%s", (SUB_ID,))
check(cur.fetchone()[0] == cert[0], 'the submission records the same serial')
cur.execute("select certificate_id from public.certificate_requests where id=%s", (req['id'],))
check(cur.fetchone()[0] is not None, 'the request points at the certificate')
expect_error('an approval cannot be applied twice',
             "select public.review_certificate_request(%s, true, '')", (req['id'],), 'request-already-decided')

as_role(STU)
cur.execute("select serial from public.certificates")
check(cur.fetchone()[0] == cert[0], 'after approval the participant can read the certificate')
cur.execute("select count(*) from public.certificates")
check(cur.fetchone()[0] == 1, 'the participant reads exactly their own certificate')
expect_error('a participant still cannot request again after approval',
             "select public.request_certificate(%s)", (SUB_ID,), 'already-approved')

# ---------------------------------------------------------------- rejection + resubmission
as_role(STU2)
cur.execute("select id from public.submissions where student_id=%s", (FAIL,))
cur.execute("select count(*) from public.submissions where student_id=%s", (STU2,))
as_role(FAIL)
cur.execute("select id from public.submissions where student_id=%s", (FAIL,))
FAIL_SUB = cur.fetchone()[0]
expect_error('a failed participant cannot request a certificate',
             "select public.request_certificate(%s)", (FAIL_SUB,), 'not-passed')

# second passing participant: reuse STU2 by giving them a passing paper
as_role(STU2)
cur.execute("select public.submit_assessment('t_ksr', %s::jsonb, '{}'::jsonb, 'ಸುಜಾತಾ ಕೆ', '000777', 'sudha@example.com')",
            (json.dumps({qids[0]: '1', qids[1]: '2'}),))
cur.execute("select id from public.submissions where student_id=%s", (STU2,))
SUB2 = cur.fetchone()[0]
cur.execute("select public.request_certificate(%s)", (SUB2,))
req2 = cur.fetchone()[0]

as_role(ADMIN)
cur.execute("select public.review_certificate_request(%s, false, %s)", (req2['id'], '  ಕೆ.ಜಿ.ಐ.ಡಿ ತಪ್ಪಾಗಿದೆ  '))
rej = cur.fetchone()[0]
check(rej['status'] == 'rejected', 'the administrator can reject a request')
check(rej['rejection_reason'] == 'ಕೆ.ಜಿ.ಐ.ಡಿ ತಪ್ಪಾಗಿದೆ', 'the rejection reason is trimmed and stored', rej['rejection_reason'])
check(rej['resubmit_allowed'] is True, 'a rejection allows a new request by default')
cur.execute("select count(*) from public.certificates")
check(cur.fetchone()[0] == 1, 'a rejection mints no certificate')

cur.execute("select public.admin_set_resubmission(%s, false)", (req2['id'],))
check(cur.fetchone()[0]['resubmit_allowed'] is False, 'the administrator can switch resubmission off')
as_role(STU2)
expect_error('a blocked participant cannot request again',
             "select public.request_certificate(%s)", (SUB2,), 'resubmission-not-allowed')
as_role(ADMIN)
cur.execute("select public.admin_set_resubmission(%s, true)", (req2['id'],))
as_role(STU2)
cur.execute("select public.request_certificate(%s)", (SUB2,))
again = cur.fetchone()[0]
check(again['status'] == 'pending' and again['request_count'] == 2, 'an allowed participant reopens the same request')
cur.execute("select count(*) from public.certificate_requests")
check(cur.fetchone()[0] == 1, 'a resubmission never duplicates the row')
check(again['rejection_reason'] == '', 'the old reason is cleared when the request is reopened')

# ---------------------------------------------------------------- legacy certificate is reused
cur.execute("reset role")
cur.execute("""insert into public.certificates (serial, submission_id, student_id, student_name, kgid,
                 training_id, training_title, training_topic, training_date, marks, total, percentage)
               values ('DTI-BNG-2025-9001', %s, %s, 'ಸುಜಾತಾ ಕೆ', '000777', 't_ksr',
                       'ಹಳೆಯ', '', '', 2, 2, 100)""", (SUB2, STU2))
as_role(ADMIN)
cur.execute("select public.review_certificate_request(%s, true, '')", (again['id'],))
check(cur.fetchone()[0]['status'] == 'approved', 'a legacy certificate does not block the approval')
cur.execute("select count(*) from public.certificates where submission_id=%s", (SUB2,))
check(cur.fetchone()[0] == 1, 'the pre-existing certificate is reused instead of minting a second serial')
cur.execute("select serial from public.certificates where submission_id=%s", (SUB2,))
check(cur.fetchone()[0] == 'DTI-BNG-2025-9001', 'the original serial is preserved')

# ---------------------------------------------------------------- anonymous + storage
as_role(None, 'anon')
expect_error('anon cannot read the requests', "select count(*) from public.certificate_requests", (), 'permission denied')
expect_error('anon cannot execute the request RPC', "select public.request_certificate(%s)", (SUB_ID,), 'permission denied')
expect_error('anon cannot execute the review RPC',
             "select public.review_certificate_request(%s, true, '')", (req['id'],), 'permission denied')
expect_error('anon cannot execute the resubmission RPC',
             "select public.admin_set_resubmission(%s, true)", (req['id'],), 'permission denied')

cur.execute("reset role")
cur.execute("select count(*) from pg_policies where tablename='certificate_requests'")
check(cur.fetchone()[0] == 1, 'the request table exposes exactly one (read) policy')
cur.execute("select count(*) from pg_policies where tablename='certificates'")
check(cur.fetchone()[0] == 1, 'the certificate policies are unchanged')
cur.execute("select public, id from storage.buckets where id='certificate-assets'")
b = cur.fetchone()
check(b is not None and b[0] is False, 'the certificate bucket is still private')
cur.execute("select count(*) from pg_policies where tablename='objects' and policyname like 'certificate_assets%'")
check(cur.fetchone()[0] == 4, 'the storage policies are untouched')
cur.execute("select count(*) from public.submissions")
check(cur.fetchone()[0] == 3, 'the submissions table is intact')

# ---------------------------------------------------------------- pre-test state
cur.execute("select count(*) from public.participant_registrations")
REG_TOTAL = cur.fetchone()[0]
cur.execute("select count(*) from pg_policies where tablename='pre_test_attempts'")
check(cur.fetchone()[0] == 1, 'the pre-test table exposes exactly one (read) policy')
cur.execute("select relrowsecurity from pg_class where relname='pre_test_attempts'")
check(cur.fetchone()[0] is True, 'row level security is enabled on the pre-test table')
cur.execute("select has_table_privilege('authenticated','public.pre_test_attempts','insert'),"
            "       has_table_privilege('authenticated','public.pre_test_attempts','update'),"
            "       has_table_privilege('authenticated','public.pre_test_attempts','delete')")
check(cur.fetchone() == (False, False, False), 'a browser role has no write privilege on the pre-test table')
cur.execute("select count(*) from information_schema.routines where routine_schema='public' and routine_name in ('start_pre_test','save_pre_test_draft','admin_reset_pre_test')")
check(cur.fetchone()[0] == 3, 'the three pre-test RPCs exist')

cur.execute("insert into auth.users (id,email,raw_user_meta_data) values "
            "(%s,'stu3@example.com','{\"name\":\"ಮೂರನೇ\"}'), (%s,'stu4@example.com','{\"name\":\"ನಾಲ್ಕನೇ\"}')",
            (STU3, STU4))
cur.execute("update public.profiles set status='approved', official_name='ಮೂರನೇ' where id=%s", (STU3,))
cur.execute("update public.profiles set status='approved', official_name='ನಾಲ್ಕನೇ' where id=%s", (STU4,))

as_role(STU3)
cur.execute("select count(*) from public.pre_test_attempts")
check(cur.fetchone()[0] == 0, 'a participant who never started reads no attempt (not_started)')
expect_error('a participant cannot insert an attempt by hand',
             "insert into public.pre_test_attempts (user_id, training_id, status) values (%s,'t_ksr','completed')",
             (STU3,), 'permission denied')
cur.execute("select public.start_pre_test('t_ksr', false)")
row = cur.fetchone()[0]
check(row['status'] == 'in_progress', 'opening the pre-test records an in-progress attempt')
check(row['completed_at'] is None, 'an opened attempt has no completion time')
check(row['student_name'] == 'ಮೂರನೇ' and row['account_email'] == 'stu3@example.com',
      'the profile name and account email are stored with the attempt', (row['student_name'], row['account_email']))
cur.execute("select public.start_pre_test('t_ksr', false)")
check(cur.fetchone()[0]['attempts'] == 1, 'opening the page again does not count as a new attempt')

cur.execute("select public.save_pre_test_draft('t_ksr', %s::jsonb)",
            (json.dumps({'page': 2, 'answers': {'pq1': 'c'}, 'data': {'kgid': '0012345678'}}),))
check(cur.fetchone()[0]['saved'] is True, 'a draft is stored on the server')
cur.execute("select draft -> 'answers' ->> 'pq1', draft -> 'data' ->> 'kgid' from public.pre_test_attempts where user_id=%s", (STU3,))
check(cur.fetchone() == ('c', '0012345678'), 'the draft keeps the answers and the half-filled form')
cur.execute("select status from public.pre_test_attempts where user_id=%s", (STU3,))
check(cur.fetchone()[0] == 'in_progress', 'saving a draft never completes the paper')
expect_error('an oversized draft is refused', "select public.save_pre_test_draft('t_ksr', %s::jsonb)",
             (json.dumps({'x': 'a' * 40000}),), 'draft-too-large')
expect_error('a participant cannot reset their own pre-test',
             "select public.admin_reset_pre_test(%s,'t_ksr')", (STU3,), 'not-admin')

CERT_PAPER = json.dumps([{'qid': 'pq%d' % i, 'question': 'ಪ್ರಶ್ನೆ %d' % i, 'position': i,
                          'marks': 1, 'optionId': 'c', 'optionText': 'ಇ) x'} for i in range(1, 11)],
                        ensure_ascii=False)
SUB_PAYLOAD = json.dumps({
    'participant_name': ' ಮೂರನೇ ', 'designation': 'ಲೇಖಕರು', 'kgid': '0012345678',
    'mobile': '9876543210', 'personal_email': 'stu3@example.com',
    'attendance_date': '2026-11-19', 'service_join_date': '2010-06-01',
    'pre_assessment': json.loads(CERT_PAPER), 'pre_test_version': 1}, ensure_ascii=False)
cur.execute("select public.submit_participant_registration('t_ksr', %s::jsonb)", (SUB_PAYLOAD,))
cur.execute("select status, completed_at, draft, student_name from public.pre_test_attempts where user_id=%s", (STU3,))
row = cur.fetchone()
check(row[0] == 'completed' and row[1] is not None, 'only the saved submission completes the pre-test')
check(row[2] == {}, 'the draft is cleared when the paper is completed')
check(row[3] == 'ಮೂರನೇ', 'the name on the attempt matches the submission')
cur.execute("select public.save_pre_test_draft('t_ksr', '{\"page\":2}'::jsonb)")
check(cur.fetchone()[0]['saved'] is False, 'a late draft cannot reopen a completed paper')
cur.execute("select public.start_pre_test('t_ksr', true)")
check(cur.fetchone()[0]['status'] == 'completed', 'opening the page never reopens a completed paper')

# a browser may write its own registration row, but that must not complete a paper
as_role(STU4)
cur.execute("select public.start_pre_test('t_ksr', false)")
cur.execute("select status from public.pre_test_attempts where user_id=%s", (STU4,))
check(cur.fetchone()[0] == 'in_progress', 'a fresh attempt is in progress')
cur.execute("insert into public.participant_registrations (user_id, training_id, participant_name, kgid, pre_assessment) "
            "values (%s,'t_ksr','ನಕಲಿ','1', %s::jsonb)", (STU4, CERT_PAPER))
cur.execute("select status, completed_at from public.pre_test_attempts where user_id=%s", (STU4,))
row = cur.fetchone()
check(row[0] == 'in_progress' and row[1] is None,
      'a row inserted straight from a browser does not complete the paper')

as_role(ADMIN)
cur.execute("select public.admin_reset_pre_test(%s,'t_ksr')", (STU3,))
row = cur.fetchone()[0]
check(row['status'] == 'in_progress' and row['completed_at'] is None, 'the Principal can reopen a completed paper')
check(row['attempts'] == 2, 'the retake is counted', row['attempts'])
cur.execute("select count(*) from public.participant_registrations where user_id=%s", (STU3,))
check(cur.fetchone()[0] == 1, 'the registration and its answers are kept after a reset')

as_role(STU3)
cur.execute("select public.start_pre_test('t_ksr', false)")
check(cur.fetchone()[0]['status'] == 'in_progress', 'after a reset the participant can start again')
cur.execute("select public.save_pre_test_draft('t_ksr', '{\"page\":2,\"answers\":{\"pq1\":\"a\"}}'::jsonb)")
check(cur.fetchone()[0]['saved'] is True, 'and can save a new draft')
cur.execute("select count(*) from public.pre_test_attempts")
check(cur.fetchone()[0] == 1, 'a retake reuses the same row (no duplicate attempt)')

as_role(STU4)
cur.execute("select count(*) from public.pre_test_attempts")
check(cur.fetchone()[0] == 1, 'a participant reads only their own attempt row')
cur.execute("select count(*) from public.pre_test_attempts where user_id=%s", (STU3,))
check(cur.fetchone()[0] == 0, 'and cannot see another participant\'s attempt')

as_role(ADMIN)
cur.execute("select count(*) from public.pre_test_attempts")
check(cur.fetchone()[0] >= 4, 'the administrator reads every attempt')

as_role(None, 'anon')
expect_error('anon cannot read the pre-test table', "select count(*) from public.pre_test_attempts", (), 'permission denied')
expect_error('anon cannot start a pre-test', "select public.start_pre_test('t_ksr', false)", (), 'permission denied')
expect_error('anon cannot save a draft', "select public.save_pre_test_draft('t_ksr','{}'::jsonb)", (), 'permission denied')
expect_error('anon cannot reset a pre-test', "select public.admin_reset_pre_test(%s,'t_ksr')", (STU3,), 'permission denied')

cur.execute("reset role")
cur.execute("select count(*) from public.participant_registrations")
check(cur.fetchone()[0] == REG_TOTAL + 2, 'no registration record was deleted', cur.fetchone())

# ---------------------------------------------------------------- feedback: multiple answers
cur.execute("insert into auth.users (id,email,raw_user_meta_data) values "
            "(%s,'multi@example.com','{\"name\":\"ಬಹು ಆಯ್ಕೆ\"}')", (MULTI,))
cur.execute("update public.profiles set status='approved', official_name='ಬಹು ಆಯ್ಕೆ' where id=%s", (MULTI,))

FB = {
    "ratings": {"b1": "ಉತ್ತಮ"},
    "answers": {
        "q_single": "ಹೌದು",
        "q_multi": ["ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ", "ಸೈದ್ಧಾಂತಿಕ (Theory)"],
        "q_multi4": ["ಕಾಯ್ದೆ", "ವಿಧಾನ", "ನಿಯಮ", "ವಿನಿಯಮ"],
        "q_text": "ಕಾಯ್ದೆ ಮತ್ತು ವಿಧಾನ"
    },
    "designation": "ಲೇಖಕರು"
}
as_role(MULTI)
cur.execute("select public.submit_assessment('t_ksr', %s::jsonb, %s::jsonb, 'ಬಹು ಆಯ್ಕೆ', '1', 'multi@example.com')",
            (json.dumps({qids[0]: '1', qids[1]: '2'}), json.dumps(FB, ensure_ascii=False)))
cur.execute("select jsonb_typeof(feedback -> 'answers' -> 'q_multi'), "
            "       jsonb_array_length(feedback -> 'answers' -> 'q_multi'), "
            "       feedback -> 'answers' ->> 'q_single' "
            "  from public.submissions where student_id=%s", (MULTI,))
row = cur.fetchone()
check(row == ('array', 2, 'ಹೌದು'), 'a multiple-choice feedback answer is stored as a list of options', row)
cur.execute("select feedback -> 'answers' -> 'q_multi' ->> 0, feedback -> 'answers' -> 'q_multi' ->> 1 "
            "  from public.submissions where student_id=%s", (MULTI,))
check(cur.fetchone() == ('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ', 'ಸೈದ್ಧಾಂತಿಕ (Theory)'), 'both selected options are kept in order')
cur.execute("select jsonb_array_length(feedback -> 'answers' -> 'q_multi4') "
            "  from public.submissions where student_id=%s", (MULTI,))
check(cur.fetchone()[0] == 4, 'all four selected options are kept')
cur.execute("select count(*) from public.submissions where student_id=%s", (MULTI,))
check(cur.fetchone()[0] == 1, 'one submission per participant per training is still enforced')
# one attempt only: the same participant cannot submit the paper twice
expect_error('a second submission of the same paper is refused',
             "select public.submit_assessment('t_ksr', %s::jsonb, '{}'::jsonb, 'ಬಹು ಆಯ್ಕೆ', '1', 'multi@example.com')",
             (json.dumps({qids[0]: '1', qids[1]: '2'}),), 'already-submitted')
cur.execute("select count(*) from public.submissions where student_id=%s", (MULTI,))
check(cur.fetchone()[0] == 1, 'the refusal left exactly one paper in the register')
cur.execute("reset role")

cur.execute("select count(*) from pg_constraint where conname = 'submissions_feedback_object'")
check(cur.fetchone()[0] == 1, 'feedback is guarded as a json object')
cur.execute("select col_description('public.submissions'::regclass, "
            "  (select attnum from pg_attribute where attrelid='public.submissions'::regclass and attname='feedback'))")
check('multiple-choice' in (cur.fetchone()[0] or ''), 'the answer shape is documented on the column')
cur.execute("select count(*) from pg_policies where tablename='submissions' "
            " and policyname='submissions_select_own_or_admin'")
check(cur.fetchone()[0] == 1, 'the submissions read policy is untouched')

# ---------------------------------------------------------------- admin analytics (answer key)
cur.execute("select p.prosecdef, has_function_privilege('anon', p.oid, 'execute'), "
            "       has_function_privilege('authenticated', p.oid, 'execute') "
            "  from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
            " where n.nspname = 'public' and p.proname = 'admin_post_test_analysis'")
row = cur.fetchone()
check(row is not None, 'the question-level analysis RPC exists')
check(bool(row) and row[0] is True, 'it is security definer (the key stays behind one doorway)')
check(bool(row) and row[1] is False, 'anon cannot execute it at all')
check(bool(row) and row[2] is True, 'a signed-in account may ask; the function itself decides who gets an answer')

as_role(STU)
expect_error('a participant cannot read the answer-key analysis',
             "select public.admin_post_test_analysis('t_ksr')", (), 'not-admin')
cur.execute("reset role")

as_role(ADMIN)
cur.execute("select public.admin_post_test_analysis('t_ksr')")
data = cur.fetchone()[0]
check(data['training_id'] == 't_ksr', 'the analysis names the training', data.get('training_id'))
check(len(data['questions']) == 2, 'it returns every question of the paper', len(data['questions']))
q1 = data['questions'][0]
check(q1['id'] == 'q1' and q1['correct'] == 1, 'the correct option is returned to the administrator', q1.get('correct'))
check(sum(q1['counts']) == q1['answered'], 'the option counts add up to the answered papers',
      (q1['counts'], q1['answered']))
check(q1['counts'][1] == q1['correctCount'], 'the correct-answer count matches the correct option',
      (q1['counts'], q1['correctCount']))
check(data['submissions'] >= 2, 'every submitted paper is counted', data['submissions'])
cur.execute("select public.admin_post_test_analysis('t_old')")
empty = cur.fetchone()[0]
check(empty['submissions'] == 0 and empty['questions'] == [], 'a training with no papers returns an empty analysis')
expect_error('an unknown training is refused',
             "select public.admin_post_test_analysis('nope')", (), 'training-not-found')
cur.execute("reset role")

as_role(ADMIN)
expect_error('not even an administrator session can read the key table directly',
             "select * from private.training_answer_keys", (), 'permission denied')
cur.execute("reset role")


# ================================================================ question papers
print('\n-- editable, versioned question papers')
QP1 = 'aaaaaaaa-0000-0000-0000-000000000001'
QP2 = 'aaaaaaaa-0000-0000-0000-000000000002'
QP3 = 'aaaaaaaa-0000-0000-0000-000000000003'
cur.execute("insert into auth.users (id,email,raw_user_meta_data) values "
            "(%s,'qp1@example.com','{\"name\":\"ಮೊದಲನೆಯ\"}'),"
            "(%s,'qp2@example.com','{\"name\":\"ಎರಡನೆಯ\"}'),"
            "(%s,'qp3@example.com','{\"name\":\"ಮೂರನೆಯ\"}')", (QP1, QP2, QP3))
cur.execute("""insert into public.trainings (id,title,date,start_date,end_date,published,archived)
               values ('t_qp','ಪ್ರಶ್ನೆಪತ್ರಿಕೆ ತರಬೇತಿ','20-12-2026','2026-12-20','2026-12-21',true,false)""")

PAPER1 = json.dumps([
  {"id": "a1", "text": "ಮೊದಲ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "correct": 0, "marks": 1},
  {"id": "a2", "text": "ಎರಡನೆಯ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "correct": 1, "marks": 1}
])
PAPER2 = json.dumps([
  {"id": "b1", "text": "ಮೂರನೆಯ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "correct": 2, "marks": 1},
  {"id": "b2", "text": "ನಾಲ್ಕನೆಯ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "correct": 3, "marks": 1},
  {"id": "b3", "text": "ಐದನೆಯ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "correct": 0, "marks": 1}
])

as_role(ADMIN)
cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, true, 'ಮೊದಲ ಆವೃತ್ತಿ')", (PAPER1,))
saved = cur.fetchone()[0]
check(saved['version'] == 1 and saved['status'] == 'published', 'the first paper is written and published', saved)
cur.execute("select count(*) from public.training_papers where training_id='t_qp' and kind='post' and status='published'")
check(cur.fetchone()[0] == 1, 'exactly one published post paper')

cur.execute("select public.admin_paper('t_qp','post')")
adm = cur.fetchone()[0]
check(adm['published']['version'] == 1, 'the administrator reads the published version', adm['published']['version'])
check(len(adm['published']['questions']) == 2, 'with both questions', len(adm['published']['questions']))
check(adm['published']['questions'][0]['correct'] == 0, 'and the correct option')
check(adm['draft'] is None, 'no draft is left behind')

as_role(QP1)
cur.execute("select public.paper_for_student('t_qp','post')")
paper = cur.fetchone()[0]
check(paper['version'] == 1 and len(paper['questions']) == 2, 'the participant gets the published paper', paper['version'])
check(all(q['correct'] is None for q in paper['questions']), 'no correct option reaches the participant')
check(all(len(q['options']) == 4 for q in paper['questions']), 'four options each')
cur.execute("select public.submit_assessment('t_qp', %s::jsonb, '{}'::jsonb, 'ಮೊದಲನೆಯ', '1', 'qp1@example.com', 1)",
            (json.dumps({"a1": "0", "a2": "1"}),))
r1 = cur.fetchone()[0]
check(r1['paper_version'] == 1 and r1['marks'] == 2, 'the paper is marked against version 1', r1)
cur.execute("select paper_version, marks_obtained, percentage from public.submissions where student_id=%s", (QP1,))
before = cur.fetchone()
check(before[0] == 1, 'the submission stores its paper version', before)

# ---- replace the whole paper
as_role(ADMIN)
cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, false, 'ಎರಡನೇ ಆವೃತ್ತಿ')", (PAPER2,))
draft = cur.fetchone()[0]
check(draft['version'] == 2 and draft['status'] == 'draft', 'a save without publish only writes a draft', draft)
cur.execute("select public.paper_for_student('t_qp','post')")
check(cur.fetchone()[0]['version'] == 1, 'the draft does not go live')
cur.execute("select public.admin_paper('t_qp','post')")
adm = cur.fetchone()[0]
check(adm['published']['version'] == 1 and len(adm['published']['questions']) == 2,
      'the published version still has its two questions')
check(adm['draft']['version'] == 2 and len(adm['draft']['questions']) == 3, 'the draft holds the new three')

# the older result is untouched while the draft exists
cur.execute("select paper_version, marks_obtained, percentage from public.submissions where student_id=%s", (QP1,))
nowq = cur.fetchone()
check(nowq == before, 'a draft never touches an existing result', (before, nowq))
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post' and version=1")
check(cur.fetchone()[0] == 2, 'the version 1 snapshot is still there in full')

cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, true, 'ಎರಡನೇ ಆವೃತ್ತಿ')", (PAPER2,))
pub2 = cur.fetchone()[0]
check(pub2['published_version'] == 2, 'publishing promotes the draft', pub2)
cur.execute("select status from public.training_papers where training_id='t_qp' and kind='post' and version=1")
check(cur.fetchone()[0] == 'retired', 'the previous version is retired, not deleted')
cur.execute("select paper_version, marks_obtained, percentage from public.submissions where student_id=%s", (QP1,))
check(cur.fetchone() == before, 'the earlier result and its score are unchanged by the new paper')

expect_error('a published paper cannot be edited in place',
             "update public.training_questions set text='ತಿದ್ದುಪಡಿ' where training_id='t_qp' and kind='post' and version=1",
             (), 'paper-version-immutable')
expect_error('a published paper cannot lose a question',
             "delete from public.training_questions where training_id='t_qp' and kind='post' and version=1",
             (), 'paper-version-immutable')
expect_error('nobody can rewrite a paper row through the API',
             "update public.training_papers set status='published' where training_id='t_qp' and kind='post' and version=1",
             (), 'permission denied')
expect_error('the old answer-key entry point refuses a published paper',
             "select public.admin_save_answer_key('t_qp', '{\"a1\":\"1\"}'::jsonb)", (), 'paper-version-immutable')
cur.execute("reset role")

# ---- a second participant answers the new paper
as_role(QP2)
cur.execute("select public.paper_for_student('t_qp','post')")
paper = cur.fetchone()[0]
check(paper['version'] == 2 and len(paper['questions']) == 3, 'the next participant receives the new questions', paper['version'])
cur.execute("select public.submit_assessment('t_qp', %s::jsonb, '{}'::jsonb, 'ಎರಡನೆಯ', '2', 'qp2@example.com')",
            (json.dumps({"b1": "2", "b2": "0", "b3": "0"}),))
r2 = cur.fetchone()[0]
check(r2['paper_version'] == 2 and r2['correct'] == 2, 'marked against version 2 without being told which', r2)
cur.execute("reset role")
# the same guarantees hold even for the database owner: they are triggers, not
# grants, so a retired version can never be brought back and a key can never be
# rewritten behind the participants' backs
expect_error('a retired version cannot be republished, even by the owner',
             "update public.training_papers set status='published' where training_id='t_qp' and kind='post' and version=1",
             (), 'paper-version-immutable')
expect_error('the key of a published version is frozen too',
             "update private.training_answer_keys set answer_key='{}'::jsonb where training_id='t_qp' and kind='post' and version=1",
             (), 'paper-version-immutable')
# a draft version can exist and still never be the one a paper is marked against
as_role(ADMIN)
cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, false, 'ಕರಡು')", (PAPER1,))
as_role(QP3)
expect_error('a draft version can never be marked',
             "select public.submit_assessment('t_qp', '{}'::jsonb, '{}'::jsonb, 'ಮೂರನೆಯ', '3', 'qp3@example.com', 3)",
             (), 'paper-not-published')
cur.execute("reset role")
as_role(ADMIN)
cur.execute("select public.admin_discard_paper_draft('t_qp','post')")

# ---- the analysis follows the live paper
as_role(ADMIN)
cur.execute("select public.admin_post_test_analysis('t_qp')")
an = cur.fetchone()[0]
check(an['version'] == 2 and len(an['questions']) == 3, 'the analysis describes the live paper', an['version'])
check(an['submissions'] == 2 and an['analysed'] == 1, 'and counts only the papers written on it', (an['submissions'], an['analysed']))
check(an['questions'][0]['id'] == 'b1', 'the first question is the new one', an['questions'][0]['id'])
cur.execute("reset role")

# ---- another training is not touched
cur.execute("select count(*) from public.training_questions where training_id='t_ksr' and kind='post' and version=1")
check(cur.fetchone()[0] == 2, 'another training keeps its own questions')
as_role(STU3)
cur.execute("select public.submit_assessment('t_ksr', %s::jsonb, '{}'::jsonb, 'ಬೇರೆ ತರಬೇತಿ', '3', 'st3@example.com')",
            (json.dumps({"q1": "1", "q2": "2"}),))
r3 = cur.fetchone()[0]
check(r3['marks'] == 2, 'and its own answer key still marks correctly', r3)
cur.execute("reset role")

# ---- validation
as_role(ADMIN)
BAD = json.dumps([{"id": "x1", "text": "ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ"], "correct": 0, "marks": 1}])
expect_error('three options are refused', "select public.admin_save_paper('t_qp','post', %s::jsonb, false, '')",
             (BAD,), 'four-options')
NOKEY = json.dumps([{"id": "x2", "text": "ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "marks": 1}])
expect_error('a post-test question without a correct option is refused',
             "select public.admin_save_paper('t_qp','post', %s::jsonb, false, '')", (NOKEY,), 'correct-required')
expect_error('an empty paper is refused',
             "select public.admin_save_paper('t_qp','post', '[]'::jsonb, false, '')", (), 'paper-needs-a-question')
EMPTYOPT = json.dumps([{"id": "x3", "text": "ಪ್ರಶ್ನೆ", "options": ["ಅ", "  ", "ಇ", "ಈ"], "correct": 0, "marks": 1}])
expect_error('an empty option is refused', "select public.admin_save_paper('t_qp','post', %s::jsonb, false, '')",
             (EMPTYOPT,), 'empty-option')
left = cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post' and version=2").fetchone()[0]
check(left == 3, 'a refused save leaves the working paper alone', left)
cur.execute("reset role")

# ---- the pre-test is a paper of its own
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='pre' and version=1")
check(cur.fetchone()[0] == 10, 'every training starts with the ten-question pre-test')
as_role(QP1)
cur.execute("select public.paper_for_student('t_qp','pre')")
pre = cur.fetchone()[0]
check(pre['version'] == 1 and len(pre['questions']) == 10, 'the participant reads it', pre['version'])
check(pre['questions'][0]['options'][0]['id'] == 'a', 'with its a/b/c/d option ids', pre['questions'][0]['options'][0])
check(pre['questions'][0]['correct'] is None, 'and no key')
cur.execute("select public.start_pre_test('t_qp')")
check(cur.fetchone()[0]['paper_version'] == 1, 'an attempt pins the pre-test version')
cur.execute("reset role")

as_role(ADMIN)
PRE2 = json.dumps([
  {"id": "p1", "text": "ಹೊಸ ಪೂರ್ವ ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "marks": 1},
  {"id": "p2", "text": "ಇನ್ನೊಂದು ಪ್ರಶ್ನೆ", "options": ["ಅ", "ಆ", "ಇ", "ಈ"], "marks": 1, "correct": 3}
])
cur.execute("select public.admin_save_paper('t_qp','pre', %s::jsonb, true, 'ಹೊಸ ಪೂರ್ವ ಪತ್ರಿಕೆ')", (PRE2,))
check(cur.fetchone()[0]['published_version'] == 2, 'a new pre-test paper can be published on its own')
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post' and version=2")
check(cur.fetchone()[0] == 3, 'and the post-test paper is not affected by it')
cur.execute("select public.admin_paper('t_qp','pre')")
adp = cur.fetchone()[0]
check(len(adp['published']['questions']) == 2, 'the new pre-test paper is live', adp['published']['version'])
check(adp['published']['questions'][1]['correct'] == 3, 'an optional pre-test key is kept for the administrator')
check(adp['published']['questions'][0]['correct'] is None, 'and a question without one is allowed')
cur.execute("reset role")
cur.execute("select paper_version from public.pre_test_attempts where user_id=%s and training_id='t_qp'", (QP1,))
check(cur.fetchone()[0] == 1, 'the attempt that started earlier keeps its own version')

# ---- draft discard
as_role(ADMIN)
cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, false, 'ಬಿಸಾಡಬೇಕಾದ ಕರಡು')", (PAPER2,))
disc = cur.execute("select public.admin_discard_paper_draft('t_qp','post')").fetchone()[0]
check(disc['discarded'] is True, 'a draft can be thrown away', disc)
cur.execute("select count(*) from public.training_papers where training_id='t_qp' and kind='post' and status='draft'")
check(cur.fetchone()[0] == 0, 'the draft is gone')
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post' and version=2")
check(cur.fetchone()[0] == 3, 'the published paper is untouched by the discard')
cur.execute("reset role")

# ---- who may call what
as_role(QP1)
expect_error('a participant cannot read the full paper with its key',
             "select public.admin_paper('t_qp','post')", (), 'not-admin')
expect_error('a participant cannot save a paper',
             "select public.admin_save_paper('t_qp','post', %s::jsonb, true, '')", (PAPER1,), 'not-admin')
expect_error('a participant cannot discard a draft',
             "select public.admin_discard_paper_draft('t_qp','post')", (), 'not-admin')
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post'")
seen = cur.fetchone()[0]
check(seen == 3, 'a participant only ever sees the published question rows', seen)
cur.execute("reset role")

as_role(ADMIN)
cur.execute("select public.admin_save_paper('t_qp','post', %s::jsonb, false, 'ಕರಡು')", (PAPER1,))
cur.execute("reset role")
as_role(QP1)
cur.execute("select count(*) from public.training_questions where training_id='t_qp' and kind='post'")
check(cur.fetchone()[0] == 3, 'a draft is invisible to the participant even when it exists')
cur.execute("reset role")
as_role(ADMIN)
cur.execute("select public.admin_discard_paper_draft('t_qp','post')")
cur.execute("reset role")

cur.execute("select cardinality(proargnames), prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace "
            " where n.nspname='public' and p.proname in "
            " ('paper_for_student','admin_paper','admin_save_paper','admin_discard_paper_draft')")
rows = cur.fetchall()
check(len(rows) == 4 and all(r[1] for r in rows), 'all four new functions are security definer', rows)
cur.execute("select has_function_privilege('anon','public.paper_for_student(text,text)','execute'), "
            "       has_function_privilege('anon','public.admin_save_paper(text,text,jsonb,boolean,text)','execute')")
check(cur.fetchone() == (False, False), 'anon cannot execute any of them')

print('\n' + ('DB OK' if not fails else 'DB FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
