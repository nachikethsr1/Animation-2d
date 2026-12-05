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
for path in MIG:
    cur.execute(io.open(path, encoding='utf-8').read())
print('applied %d migrations' % len(MIG))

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

cur.execute("""insert into auth.users (id,email,raw_user_meta_data) values
 (%s,'ravi@example.com','{"name":"ರಮೇಶ್ ಎಂ"}'),
 (%s,'sudha@example.com','{"name":"ಸುಜಾತಾ ಕೆ"}'),
 (%s,'savithakh80@gmail.com','{"name":"ನಿರ್ವಾಹಕ"}'),
 (%s,'fail@example.com','{"name":"ಅನುತ್ತೀರ್ಣ"}')""", (STU, STU2, ADMIN, FAIL))
cur.execute("select count(*) from public.profiles")
check(cur.fetchone()[0] == 4, 'sign-up trigger still creates one profile per account')
cur.execute("update public.profiles set status='approved', official_name='', kgid='' "
            "where id in (%s,%s,%s)", (STU, STU2, FAIL))
cur.execute("update public.profiles set status='approved' where id=%s", (ADMIN,))
cur.execute("select role,status from public.profiles where id=%s", (ADMIN,))
check(cur.fetchone() == ('admin', 'approved'), 'the institute admin email still becomes an approved admin')

cur.execute("""insert into public.trainings (id,title,date,published,archived) values
 ('t_ksr','ಕ.ನಾ.ಸೇ ನಿ 1957 – ಸೇವಾ ಸೌಲಭ್ಯಗಳು','19-11-2026 – 21-11-2026',true,false),
 ('t_old','ಹಳೆಯ ತರಬೇತಿ','01-10-2026 – 02-10-2026',true,true)""")
cur.execute("""insert into public.training_questions (training_id,id,position,text,options,marks) values
 ('t_ksr','q1',1,'ಪ್ರಶ್ನೆ ಒಂದು','["ಅ","ಆ","ಇ","ಈ"]'::jsonb,1),
 ('t_ksr','q2',2,'ಪ್ರಶ್ನೆ ಎರಡು','["ಅ","ಆ","ಇ","ಈ"]'::jsonb,1)""")
as_role(ADMIN)
cur.execute("select public.admin_save_answer_key('t_ksr', '{\"q1\":\"1\",\"q2\":\"2\"}'::jsonb)")
cur.execute("reset role")
cur.execute("select count(*) from public.training_questions")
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

print('\n' + ('DB OK' if not fails else 'DB FAILED: ' + ', '.join(fails)))
sys.exit(1 if fails else 0)
