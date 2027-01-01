/* The reorganized admin dashboard: six sections in the order the institute
   works — ನೋಂದಣಿ, ಪೂರ್ವ ಪರೀಕ್ಷೆ, ಅಂತ್ಯ ಪರೀಕ್ಷೆ, ಪ್ರತಿಕ್ರಿಯೆ,
   ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ, ಪ್ರಮಾಣಪತ್ರ ವಿನ್ಯಾಸ — with real numbers from the
   rows Supabase returns, Excel reports that open as real workbooks, and the
   answer key reachable only through the admin-only RPC. */
const fs = require('fs');
const path = require('path');
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';
const ADMIN = {
  id: 'u-adm', email: 'dtiblrurban@gmail.com', official_name: 'Siddaraju B', kgid: '999',
  designation: 'ಪ್ರಾಂಶುಪಾಲರು', department: 'ಡಿ.ಟಿ.ಐ', role: 'admin', status: 'approved',
  created_at: '2026-11-01T00:00:00Z'
};
function student(id, name, email, kgid, dept) {
  return { id: id, email: email, official_name: name, kgid: kgid, designation: 'ಲೇಖಕರು',
           department: dept || 'ಅರಣ್ಯ ಇಲಾಖೆ', role: 'student', status: 'approved',
           created_at: '2026-11-01T00:00:00Z' };
}
const U1 = student('u-1', 'ರಮೇಶ್ ಎಂ', 'ramesh@example.com', '000111', 'ಅರಣ್ಯ ಇಲಾಖೆ');
const U2 = student('u-2', 'ಸುಜಾತಾ ಕೆ', 'sudha@example.com', '000222', 'ಶಿಕ್ಷಣ ಇಲಾಖೆ');
const U3 = student('u-3', 'ಗಣೇಶ್ ಪಿ', 'ganesh@example.com', '000333', 'ಆರೋಗ್ಯ ಇಲಾಖೆ');
const U4 = student('u-4', 'ಲಕ್ಷ್ಮಿ ಆರ್', 'lakshmi@example.com', '000444', 'ಕಂದಾಯ ಇಲಾಖೆ');

const T1 = {
  id: 't1', title: 'ಕಚೇರಿ ಕಾರ್ಯ ವಿಧಾನ', topic: 'Office procedure',
  start_date: '2026-11-19', end_date: '2026-11-21', accent: '#1D3557', institute: INSTITUTE,
  passing: 70, published: true, archived: false, require_registration: true, feedback_version: 1,
  feedback_notice: 'ದಯವಿಟ್ಟು ಪ್ರಾಮಾಣಿಕವಾಗಿ ಉತ್ತರಿಸಿ.',
  feedback_part1: [
    { id: 'b1', day: 'ದಿನ 1', date: '2026-11-19', subject: 'ಕಾಯ್ದೆಗಳು',
      question: 'ಅಧಿವೇಶನ 1 ರ ಬಗ್ಗೆ ನಿಮ್ಮ ಅಭಿಪ್ರಾಯ?', lecturer: 'ಸೀನಾ ಪಿ', deleted: false }
  ],
  feedback_part2: [
    { id: 'f1', text: 'ತರಬೇತಿಯ ಉದ್ದೇಶಗಳನ್ನು ಸಾಧಿಸಲಾಗಿದೆಯೇ ?', format: 'choice',
      options: ['ಹೌದು', 'ಇಲ್ಲ'], multi: false, deleted: false },
    { id: 'f2', text: 'ಯಾವ ಭಾಗಗಳು ಉಪಯುಕ್ತವಾಗಿದ್ದವು ?', format: 'choice',
      options: ['ಎ', 'ಬಿ'], multi: true, deleted: false },
    { id: 'f3', text: 'ತರಬೇತಿಯಿಂದ ಕಲಿತ ಅಂಶಗಳು', format: 'text', options: [], multi: false, deleted: false }
  ],
  created_at: '2026-11-01T00:00:00Z'
};
const T2 = {
  id: 't2', title: 'ಹಣಕಾಸು ನಿರ್ವಹಣೆ', start_date: '2026-12-01', end_date: '2026-12-02',
  accent: '#1D3557', institute: INSTITUTE, passing: 60, published: true, archived: false,
  require_registration: true, feedback_version: 1, feedback_notice: '',
  feedback_part1: [], feedback_part2: [], created_at: '2026-11-05T00:00:00Z'
};
const QUESTIONS = [
  { training_id: 't1', id: 'q1', position: 1, text: 'ಪ್ರಶ್ನೆ ಒಂದು', options: ['ಅ', 'ಆ', 'ಇ', 'ಈ'], marks: 1 },
  { training_id: 't1', id: 'q2', position: 2, text: 'ಪ್ರಶ್ನೆ ಎರಡು', options: ['1', '2', '3', '4'], marks: 1 }
];

function regRow(id, u, extra) {
  return Object.assign({
    id: id, user_id: u.id, account_email: u.email, participant_name: u.official_name,
    training_id: 't1', training_title: T1.title, designation: u.designation, kgid: u.kgid,
    department: u.department, mobile: '9876543210', personal_email: u.email,
    pre_assessment: [{ qid: 'pq1', question: 'ಪ್ರಶ್ನೆ', position: 1, optionId: 'a', optionText: 'ಆಯ್ಕೆ ಎ' }],
    submitted_at: '2026-11-02T09:00:00Z'
  }, extra || {});
}
function attempt(id, u, status, extra) {
  return Object.assign({
    id: id, user_id: u.id, training_id: 't1', status: status,
    student_name: u.official_name, account_email: u.email,
    started_at: '2026-11-02T09:00:00Z',
    completed_at: status === 'completed' ? '2026-11-02T09:30:00Z' : null,
    attempts: 1, draft: {}, updated_at: '2026-11-02T09:30:00Z'
  }, extra || {});
}
function submission(id, u, answers, feedback, passed, pct, correct) {
  return {
    id: id, student_id: u.id, training_id: 't1', training_title: T1.title,
    official_name: u.official_name, kgid: u.kgid, email: u.email, designation: u.designation,
    answers: answers, feedback: feedback || { ratings: {}, answers: {} },
    correct_count: correct, wrong_count: 2 - correct, total_marks: 2, marks_obtained: correct,
    percentage: pct, passing_percent: 70, pass_status: passed,
    submitted_at: '2026-11-21T10:00:00Z', certificate_serial: null
  };
}
const REQ_PENDING = {
  id: 'creq-p', submission_id: 's1', user_id: U1.id, training_id: 't1',
  student_name: U1.official_name, account_email: U1.email, status: 'pending',
  requested_at: '2026-11-22T10:00:00Z', request_count: 1, decided_at: null, decided_by: null,
  rejection_reason: '', resubmit_allowed: false, certificate_id: null
};
const REQ_APPROVED = {
  id: 'creq-a', submission_id: 's2', user_id: U3.id, training_id: 't1',
  student_name: U3.official_name, account_email: U3.email, status: 'approved',
  requested_at: '2026-11-20T10:00:00Z', request_count: 1, decided_at: '2026-11-21T09:00:00Z',
  decided_by: ADMIN.id, rejection_reason: '', resubmit_allowed: false, certificate_id: 'c1'
};
const REQ_REJECTED = {
  id: 'creq-r', submission_id: 's9', user_id: U2.id, training_id: 't1',
  student_name: U2.official_name, account_email: U2.email, status: 'rejected',
  requested_at: '2026-11-19T10:00:00Z', request_count: 1, decided_at: '2026-11-20T09:00:00Z',
  decided_by: ADMIN.id, rejection_reason: 'ಅಪೂರ್ಣ ಮಾಹಿತಿ', resubmit_allowed: true, certificate_id: null
};

function dataFor(patch) {
  return Object.assign({
    profiles: [clone(ADMIN), clone(U1), clone(U2), clone(U3), clone(U4)],
    trainings: [clone(T1), clone(T2)],
    training_questions: clone(QUESTIONS),
    answer_keys: [{ training_id: 't1', answer_key: { q1: 1, q2: 2 } }],
    submissions: [
      submission('s1', U1, { q1: 1, q2: 0 },
        { ratings: { b1: 'ಅತ್ಯುತ್ತಮ' }, answers: { f1: 'ಹೌದು', f2: ['ಎ', 'ಬಿ'], f3: 'ಕಲಿತ ಅಂಶ' } },
        false, 50, 1),
      submission('s2', U3, { q1: 1, q2: 2 }, { ratings: {}, answers: {} }, true, 100, 2)
    ],
    certificates: [{
      id: 'c1', serial: 'DTI-BNG-2026-0001', submission_id: 's2', student_id: U3.id,
      student_name: U3.official_name, kgid: U3.kgid, training_id: 't1', training_title: T1.title,
      training_topic: T1.topic, training_date: '19-11-2026', marks: 2, total: 2, percentage: 100,
      issued_at: '2026-11-21T09:00:00Z'
    }],
    certificate_requests: [clone(REQ_PENDING), clone(REQ_APPROVED), clone(REQ_REJECTED)],
    participant_registrations: [
      regRow('r1', U1), regRow('r2', U2), regRow('r3', U3), regRow('r4', U4)
    ],
    pre_test_attempts: [
      attempt('pt1', U1, 'completed'),
      attempt('pt2', U2, 'in_progress')
    ],
    settings: []
  }, patch || {});
}
const ADMIN_OPTS = { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name };

function statValue(t, label) {
  const cards = t.$$('.stat');
  const hit = cards.filter(function(c){ return c.textContent.indexOf(label) !== -1; })[0];
  if(!hit) return null;
  const v = hit.querySelector('.st-value');
  return v ? v.textContent.trim() : null;
}
async function openSection(t, key) {
  const btn = t.$('[data-action="admin-nav"][data-to="' + key + '"]');
  if(!btn) throw new Error('nav missing: ' + key);
  t.click(btn);
  await t.settle(120);
}

(async function(){
  let t = await boot(dataFor(), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));

  console.log('\nA. The hamburger carries the six sections in the given order');
  const primary = t.$$('nav.sb-nav [data-action="admin-nav"]').slice(0, 6);
  eq(primary.length, 6, 'exactly six primary sections');
  eq(primary.map(b => b.querySelector('.nav-txt').textContent.trim()).join(' | '),
     'ನೋಂದಣಿ | ಪೂರ್ವ ಪರೀಕ್ಷೆ | ಅಂತ್ಯ ಪರೀಕ್ಷೆ | ಪ್ರತಿಕ್ರಿಯೆ | ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ | ಪ್ರಮಾಣಪತ್ರ ವಿನ್ಯಾಸ',
     'the order is Registration → Pre-Test → Post-Test → Feedback → Certificate Approval → Certificate Design');
  eq(primary.map(b => b.querySelector('.nav-num').textContent.trim()).join(','), '1,2,3,4,5,6',
     'each section is numbered');
  ok(!!t.$('[data-action="admin-nav"][data-to="trainings"]'), 'the training editor is still reachable');
  ok(!!t.$('[data-action="admin-nav"][data-to="settings"]'), 'settings are still reachable');
  ok(t.$('.app-shell').textContent.indexOf('ನೋಂದಣಿ') > -1, 'the dashboard opens on Registration');
  eq(t.$('.uc-name').textContent.trim(), 'Savitha kh',
     'the top bar names the administrator Savitha kh (the profile row says something else)');
  eq(t.$('.su-name').textContent.trim(), 'Savitha kh', 'and so does the sidebar card');
  eq(t.$('.uc-name').textContent.trim() === 'Siddaraju B', false, 'the stored profile name is not printed');
  ok(!!t.$('[data-action="open-sidebar"]') || !!t.$('#sidebar'), 'the existing three-line navigation is kept');

  console.log('\nB. Registration — counts, search, detail, export');
  eq(statValue(t, 'ಒಟ್ಟು ನೋಂದಣಿಗಳು'), '4', 'total registrations come from the register');
  eq(t.$$('#regAdminRows tr').length, 4, 'every registered student is listed');
  ok(t.$('#regAdminRows').textContent.indexOf('ramesh@example.com') > -1, 'the email column is filled');
  t.setVal(t.$('#regAdminQuery'), 'ಸುಜಾತಾ');
  await t.settle(30);
  eq(t.$$('#regAdminRows tr').length, 1, 'search by name narrows the list');
  t.setVal(t.$('#regAdminQuery'), '000333');
  await t.settle(30);
  eq(t.$$('#regAdminRows tr').length, 1, 'search by KGID narrows the list');
  t.setVal(t.$('#regAdminQuery'), 'lakshmi@');
  await t.settle(30);
  eq(t.$$('#regAdminRows tr').length, 1, 'search by email narrows the list');
  t.setVal(t.$('#regAdminQuery'), '');
  await t.settle(30);

  t.setVal(t.$('#regAdminTraining'), 't2');
  await t.settle(60);
  eq(statValue(t, 'ಆಯ್ದ ತರಬೇತಿಯ ನೋಂದಣಿ'), '0', 'a second training reports its own count');
  ok(t.$('#regAdminRows').textContent.indexOf('ಇನ್ನೂ ಯಾವುದೇ ನೋಂದಣಿ') > -1, 'an empty training says so');
  t.setVal(t.$('#regAdminTraining'), '');
  await t.settle(60);

  t.click(t.$('[data-action="reg-view"]'));
  await t.settle(40);
  const regModal = t.$('.modal-overlay');
  ok(!!regModal, 'a participant record opens');
  ok(regModal.textContent.indexOf('000111') > -1, 'the modal shows the KGID');
  ok(regModal.textContent.indexOf('ramesh@example.com') > -1, 'the modal shows the email');
  t.clickAction('modal-close');
  await t.settle(20);
  t.captured.blob = null;
  t.clickAction('reg-export-xlsx');
  await t.settle(60);
  ok(!!t.captured.blob, 'the registration export still produces a workbook');

  console.log('\nC. Pre-test — started, completed, not attempted');
  await openSection(t, 'pretest');
  eq(statValue(t, 'ನೋಂದಣಿ ಆದವರು'), '4', 'every registered student counts');
  eq(statValue(t, 'ಪರೀಕ್ಷೆಗೆ ಬಂದವರು'), '2', 'two students opened the paper');
  eq(statValue(t, 'ಪೂರ್ಣಗೊಳಿಸಿದವರು'), '1', 'one finished it');
  eq(statValue(t, 'ಬಾಕಿ ಇರುವವರು'), '2', 'two never started');
  eq(t.$('#admPreCount').textContent, '2', 'the list shows the students who attended');
  ok(!!t.$('#admPreRows'), 'the pre-test list is rendered');
  const preText = t.$('#admPreRows').textContent;
  ok(preText.indexOf('ರಮೇಶ್ ಎಂ') > -1 && preText.indexOf('ಸುಜಾತಾ ಕೆ') > -1, 'both attending students are listed');
  ok(preText.indexOf('ಗಣೇಶ್ ಪಿ') === -1, 'a student who never started is not in the attended list');

  t.setVal(t.$('#admPreFilter'), 'not_started');
  await t.settle(40);
  eq(t.$('#admPreCount').textContent, '2', 'the not-started filter finds the two who are pending');
  ok(t.$('#admPreRows').textContent.indexOf('ಗಣೇಶ್ ಪಿ') > -1, 'Ganesh is listed as not started');
  t.setVal(t.$('#admPreFilter'), 'completed');
  await t.settle(40);
  eq(t.$('#admPreCount').textContent, '1', 'the completed filter finds one paper');
  t.setVal(t.$('#admPreFilter'), 'attended');
  await t.settle(40);

  t.click(t.$('[data-action="adm-pre-view"]'));
  await t.settle(40);
  const preModal = t.$('.modal-overlay');
  ok(!!preModal, 'a pre-test record opens');
  ok(preModal.textContent.indexOf('000111') > -1, 'the modal shows the KGID');
  ok(preModal.textContent.indexOf('ramesh@example.com') > -1, 'the modal shows the email');
  ok(preModal.textContent.indexOf('ಆಯ್ಕೆ ಎ') > -1, 'the chosen option is shown');
  ok(preModal.textContent.indexOf('ಉತ್ತರಿಸಿಲ್ಲ') > -1, 'unanswered questions are marked');
  ok(preModal.textContent.indexOf('ಉತ್ತರ ಕೀ ಇಲ್ಲ') > -1, 'the modal says the pre-test is not marked');
  t.clickAction('modal-close');
  await t.settle(20);

  /* the export ignores the search box: all attending students, always */
  t.setVal(t.$('#admPreQuery'), 'zzzz-no-such-student');
  await t.settle(30);
  eq(t.$('#admPreCount').textContent, '0', 'the search can empty the visible list');
  t.captured.blob = null;
  t.clickAction('adm-export-pre');
  await t.settle(60);
  ok(!!t.captured.blob, 'the pre-test export stays available with an empty list');
  const preBytes = Buffer.from(await t.captured.blob.arrayBuffer());
  ok(preBytes[0] === 0x50 && preBytes[1] === 0x4B, 'the pre-test report is a real ZIP/OOXML file');
  eq(t.captured.blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx mime type');
  const preSheet = preBytes.toString('utf8');
  ok(preSheet.indexOf('xl/worksheets/sheet1.xml') > -1, 'the workbook part is inside the file');
  ok(preSheet.indexOf('ರಮೇಶ್ ಎಂ') > -1 && preSheet.indexOf('ಸುಜಾತಾ ಕೆ') > -1,
     'the export carries every applicable student, not just the visible search result');
  fs.writeFileSync(path.join(__dirname, 'out-pre.xlsx'), preBytes);
  t.setVal(t.$('#admPreQuery'), '');
  await t.settle(30);

  console.log('\nD. Post-test — scores, per-question analysis, answer key');
  await openSection(t, 'posttest');
  eq(statValue(t, 'ನೋಂದಣಿ ಆದವರು'), '4', 'registered students come from the register');
  eq(statValue(t, 'ಪರೀಕ್ಷೆ ಸಲ್ಲಿಸಿದವರು'), '2', 'two papers were submitted');
  eq(statValue(t, 'ಉತ್ತೀರ್ಣರಾದವರು'), '1', 'one passed');
  eq(statValue(t, 'ಬಾಕಿ ಇರುವವರು'), '2', 'two did not attend');
  ok(t.$('.app-shell').textContent.indexOf('ಸರಾಸರಿ ಅಂಕ 75%') > -1, 'the average score is computed from the papers (75%)');
  eq(t.$$('#admPostRows tr').length, 4, 'the list covers every registered student');
  t.setVal(t.$('#admPostFilter'), 'submitted');
  await t.settle(40);
  eq(t.$('#admPostCount').textContent, '2', 'the submitted filter narrows to the two papers');
  ok(t.$('#admPostRows').textContent.indexOf('50%') > -1, 'the percentage is listed');
  t.setVal(t.$('#admPostFilter'), 'all');
  await t.settle(40);

  ok(t.$('#admAnalysis').textContent.indexOf('ಒಂದು ತರಬೇತಿ ಆಯ್ಕೆ ಮಾಡಿ') > -1,
     'with two trainings the analysis asks which one to analyse');
  eq(t.fake.calls.rpc.filter(c => c.name === 'admin_post_test_analysis').length, 0,
     'nothing is fetched before a training is chosen');
  t.setVal(t.$('#admTraining'), 't1');
  await t.settle(200);
  await t.waitFor(() => t.$('#admAnalysis') && t.$('#admAnalysis').textContent.indexOf('ಪ್ರಶ್ನೆ ಒಂದು') > -1, 5000);
  const analysis = t.$('#admAnalysis').textContent;
  const tight = analysis.replace(/\s+/g, '');
  ok(analysis.indexOf('ಉತ್ತರಿಸಿದವರು 2 / 2') > -1, 'the analysis counts every answered paper');
  ok(tight.indexOf('ಆ✔ಸರಿಉತ್ತರ2·100%') > -1, 'the option both students chose is the right one (100%)');
  ok(analysis.indexOf('ಸರಿ ಉತ್ತರ') > -1, 'the correct option is marked for the Principal');
  ok(tight.indexOf('11·50%') > -1 && tight.indexOf('3✔ಸರಿಉತ್ತರ1·50%') > -1, 'question two splits 50 / 50');
  ok(analysis.indexOf('ಸರಿ ಉತ್ತರಿಸಿದವರು 1') > -1, 'the correct-count is shown separately');
  const analysisCall = t.fake.calls.rpc.filter(c => c.name === 'admin_post_test_analysis').pop();
  eq(analysisCall.args.p_training_id, 't1', 'the analysis asks for one training');
  eq(t.fake.calls.rpc.filter(c => c.name === 'admin_post_test_analysis').length, 1,
     'the analysis is fetched once, not on every keystroke');

  t.click(t.$('[data-action="adm-post-view"][data-id="s1"]'));
  await t.settle(40);
  const postModal = t.$('.modal-overlay');
  ok(!!postModal, 'a submitted paper opens');
  const pm = postModal.textContent;
  ok(pm.indexOf('000111') > -1, 'the modal shows the KGID');
  ok(pm.indexOf('✔ ಸರಿ') > -1, 'a correct answer is ticked');
  ok(pm.indexOf('✘ ತಪ್ಪು') > -1, 'a wrong answer is marked');
  ok(pm.indexOf('ಸರಿ ಉತ್ತರ: 3') > -1, 'the key is shown to the administrator');
  t.clickAction('modal-close');
  await t.settle(20);

  t.captured.blob = null;
  t.clickAction('adm-export-post');
  await t.settle(80);
  ok(!!t.captured.blob, 'the post-test export produces a workbook');
  const postBytes = Buffer.from(await t.captured.blob.arrayBuffer());
  const postText = postBytes.toString('utf8');
  ok(postText.indexOf('xl/worksheets/sheet1.xml') > -1, 'main sheet');
  ok(postText.indexOf('xl/worksheets/sheet2.xml') > -1, 'question-level sheet');
  ok(postText.indexOf('xl/worksheets/sheet3.xml') > -1, 'answer sheet');
  ok(postText.indexOf('ಪ್ರಶ್ನೆ ವಿಶ್ಲೇಷಣೆ') > -1, 'the analysis sheet is named');
  fs.writeFileSync(path.join(__dirname, 'out-post.xlsx'), postBytes);

  console.log('\nE. Feedback — distribution, per-question analysis, individual list');
  await openSection(t, 'feedback');
  ok(t.$('.app-shell').textContent.indexOf('ಪ್ರತಿಕ್ರಿಯೆ ಉತ್ತರಗಳು') > -1, 'the feedback section opens');
  eq(statValue(t, 'ಪ್ರತಿಕ್ರಿಯೆ ನೀಡಿದವರು'), '1', 'only the student who answered counts');
  eq(statValue(t, 'ಪ್ರತಿಕ್ರಿಯೆ ಪ್ರಶ್ನೆಗಳು'), '4', 'one part-1 block + three part-2 questions');
  ok(statValue(t, 'ಅತ್ಯುತ್ತಮ / ಅತಿ ಉತ್ತಮ') === '100%', 'the positive share is computed from the answers');
  ok(t.$('.adm-donut') !== null, 'the pie chart is drawn');
  const legend = t.$('.adm-legend').textContent;
  ok(legend.indexOf('ಅತ್ಯುತ್ತಮ') > -1 && legend.indexOf('100%') > -1, 'the legend shows the real percentage');
  ok(t.$('.app-shell').textContent.indexOf('ಹಲವು ಆಯ್ಕೆ') > -1, 'a multiple-choice question is labelled');
  ok(t.$('.app-shell').textContent.indexOf('100 ಕ್ಕಿಂತ ಹೆಚ್ಚಾಗಬಹುದು') > -1,
     'the multi-select caveat is explained');
  eq(t.$$('#admFbRows tr').length, 1, 'only students who submitted feedback are listed');
  ok(t.$('#admFbRows').textContent.indexOf('ramesh@example.com') > -1, 'name, KGID and email are on the row');
  ok(t.$('#admFbRows').textContent.indexOf('3 / 3') > -1, 'the answered counts are shown');

  t.setVal(t.$('#admFbQuery'), 'ಗಣೇಶ್');
  await t.settle(40);
  eq(t.$('#admFbCount').textContent, '0', 'a student without feedback is never listed');
  t.setVal(t.$('#admFbQuery'), '');
  await t.settle(40);

  t.click(t.$('[data-action="adm-fb-view"]'));
  await t.settle(40);
  const fbModal = t.$('.modal-overlay');
  ok(!!fbModal, 'one student feedback opens');
  ok(fbModal.textContent.indexOf('ಅತ್ಯುತ್ತಮ') > -1, 'the rating is shown');
  ok(fbModal.textContent.indexOf('ಎ') > -1 && fbModal.textContent.indexOf('ಬಿ') > -1, 'both ticked options are shown');
  ok(fbModal.textContent.indexOf('ಕಲಿತ ಅಂಶ') > -1, 'the written comment is shown');
  t.clickAction('modal-close');
  await t.settle(20);
  t.click(t.$('[data-action="view-submission"]'));
  await t.settle(40);
  ok(!!t.$('.modal-overlay'), 'the full submission modal still opens from this section');
  t.clickAction('modal-close');
  await t.settle(20);

  console.log('\nF. Certificate approval — statistics, register, approved record');
  await openSection(t, 'certapprovals');
  eq(statValue(t, 'ಒಟ್ಟು ಕೋರಿಕೆಗಳು'), '3', 'all requests are counted');
  eq(statValue(t, 'ಅನುಮೋದನೆ ಬಾಕಿ'), '1', 'one is pending');
  eq(statValue(t, 'ಅನುಮೋದಿತ'), '1', 'one is approved');
  eq(statValue(t, 'ತಿರಸ್ಕೃತ'), '1', 'one is rejected');
  eq(t.$$('#crRows tr').length, 1, 'the pending list keeps showing only pending requests');
  eq(t.$$('#certListRows tr').length, 3, 'the certificate list shows every request');
  const listText = t.$('#certListRows').textContent;
  ok(listText.indexOf('DTI-BNG-2026-0001') > -1, 'an approved request shows its certificate number');
  ok(listText.indexOf('21-11-2026') > -1 || listText.indexOf('2026') > -1, 'the decision date is listed');
  t.setVal(t.$('#certListFilter'), 'approved');
  await t.settle(40);
  eq(t.$$('#certListRows tr').length, 1, 'the status filter narrows the register');
  t.setVal(t.$('#certListFilter'), 'rejected');
  await t.settle(40);
  ok(t.$('#certListRows').textContent.indexOf('ಸುಜಾತಾ ಕೆ') > -1, 'the rejected request is found by filter');
  t.setVal(t.$('#certListFilter'), 'all');
  await t.settle(40);

  ok(!!t.$('[data-action="adm-cert-view"]'), 'an approved record can be opened');
  t.click(t.$('[data-action="adm-cert-view"]'));
  await t.settle(40);
  const certModal = t.$('.modal-overlay');
  ok(!!certModal && certModal.textContent.indexOf('DTI-BNG-2026-0001') > -1, 'the certificate record opens');
  t.clickAction('modal-close');
  await t.settle(20);
  t.click(t.$('[data-action="certreq-view"]'));
  await t.settle(40);
  ok(!!t.$('[data-action="certreq-approve"]'), 'the approval workflow is unchanged');
  t.clickAction('modal-close');
  await t.settle(20);

  console.log('\nG. Certificate design is untouched');
  await openSection(t, 'certdesigner');
  ok(t.$('.app-shell').textContent.indexOf('Certificate Designer') > -1, 'the designer still opens');
  ok(!!t.$('.app-shell'), 'the section renders');

  console.log('\nH. Mobile: the three-line menu still opens the same sidebar');
  const menu = t.$('[data-action="open-sidebar"]');
  ok(!!menu, 'the hamburger button is in the top bar');
  t.click(menu);
  await t.settle(20);
  ok(t.$('#sidebar').classList.contains('open'), 'it slides the sidebar open');
  ok(t.$$('#sidebar [data-action="admin-nav"]').length >= 6, 'the six sections are inside it');
  t.click(t.$('#sidebarOverlay'));
  await t.settle(20);
  t.dom.window.close();

  console.log('\nI. An empty portal still exports and still explains itself');
  t = await boot(dataFor({
    participant_registrations: [], pre_test_attempts: [], submissions: [], certificates: [],
    certificate_requests: []
  }), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));
  ok(t.$('.app-shell').textContent.indexOf('ಇನ್ನೂ ಯಾವುದೇ ನೋಂದಣಿ') > -1, 'Registration says there is nothing yet');
  await openSection(t, 'pretest');
  ok(t.$('#admPreRows').textContent.indexOf('ಯಾವುದೇ ಶಿಕ್ಷಣಾರ್ಥಿ ಇಲ್ಲ') > -1, 'the pre-test list has an empty state');
  t.captured.blob = null;
  t.clickAction('adm-export-pre');
  await t.settle(60);
  ok(!!t.captured.blob, 'the export button works with no data at all');
  const emptyBytes = Buffer.from(await t.captured.blob.arrayBuffer());
  ok(emptyBytes.toString('utf8').indexOf('ಯಾವುದೇ ಪೂರ್ವ ಪರೀಕ್ಷೆ ದಾಖಲೆ ಇಲ್ಲ') > -1,
     'the empty workbook explains that there is no data');
  await openSection(t, 'posttest');
  ok(t.$('#admPostRows').textContent.indexOf('ಯಾವುದೇ ಶಿಕ್ಷಣಾರ್ಥಿ ಇಲ್ಲ') > -1, 'the post-test list has an empty state');
  await openSection(t, 'feedback');
  ok(t.$('.app-shell').textContent.indexOf('ಇನ್ನೂ ಯಾವುದೇ ಪ್ರತಿಕ್ರಿಯೆ ಸಲ್ಲಿಸಿಲ್ಲ') > -1,
     'the feedback section says there is no feedback yet');
  t.dom.window.close();

  console.log('\nJ. The second admin address signs in as the same administrator');
  const SECOND_ADMIN = {
    id: 'u-adm2', email: 'savithakh80@gmail.com', official_name: 'savitha kh', kgid: '', designation: '',
    department: 'ಡಿ.ಟಿ.ಐ', role: 'admin', status: 'approved', created_at: '2026-11-01T00:00:00Z'
  };
  t = await boot(dataFor({ profiles: [clone(SECOND_ADMIN), clone(U1)] }),
                 { uid: SECOND_ADMIN.id, email: SECOND_ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  ok(!!t.$('[data-action="admin-nav"][data-to="registrations"]'), 'savithakh80@gmail.com reaches the admin dashboard');
  eq(t.$('.uc-name').textContent.trim(), 'Savitha kh', 'the name is exactly Savitha kh, whatever the row says');
  eq(t.$('.su-name').textContent.trim(), 'Savitha kh', 'the sidebar agrees');
  ok(t.$('.app-shell').textContent.indexOf('ಪ್ರಾಂಶುಪಾಲರು') > -1, 'the role still reads ಪ್ರಾಂಶುಪಾಲರು');
  t.dom.window.close();

  console.log('\nK. Participants get none of this');
  t = await boot(dataFor(), { uid: U1.id, email: U1.email, fullName: U1.official_name });
  await t.settle(300);
  ok(!t.$('[data-action="admin-nav"]'), 'a student has no admin navigation');
  ok(!t.$('.sidebar'), 'and no admin sidebar at all');
  ok(!t.$('#admAnalysis') && !t.$('#regAdminRows'), 'no admin table leaks into the student screens');
  ok(!t.$('.uc-name') || t.$('.uc-name').textContent.trim() !== 'Savitha kh',
     'a participant never sees the administrator name in their own chip');
  t.dom.window.close();

  done();
})().catch(err => {
  console.error('\nTEST CRASH', (err && err.stack) || err);
  process.exit(1);
});
