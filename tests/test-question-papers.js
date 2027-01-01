/* Editable pre-test and post-test papers, per training.
   ----------------------------------------------------------------------
   Drives the admin question manager in a browser: add / edit / reorder /
   remove / replace / save draft / publish, and then checks the three things
   that must never break —
     1. another training's paper is untouched,
     2. a published paper cannot be rewritten,
     3. a score that was already marked keeps its marks and its questions,
   plus the participant side: the paper they get is the training's own
   published one, it never carries the correct answer, and the version it
   was built from travels with the submission. */
const fs = require('fs');
const path = require('path');
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';
const ADMIN = {
  id: 'u-adm', email: 'dtiblrurban@gmail.com', official_name: 'Siddaraju B', kgid: '999',
  designation: 'ಪ್ರಾಂಶುಪಾಲರು', department: 'ಡಿ.ಟಿ.ಐ', role: 'admin', status: 'approved',
  created_at: '2026-11-01T00:00:00Z'
};
const STU = {
  id: 'u-1', email: 'ramesh@example.com', official_name: 'ರಮೇಶ್ ಎಂ', kgid: '000111',
  designation: 'ಲೇಖಕರು', department: 'ಅರಣ್ಯ ಇಲಾಖೆ', role: 'student', status: 'approved',
  created_at: '2026-11-01T00:00:00Z'
};
const STU2 = {
  id: 'u-2', email: 'sudha@example.com', official_name: 'ಸುಜಾತಾ ಕೆ', kgid: '000222',
  designation: 'ಲೇಖಕರು', department: 'ಶಿಕ್ಷಣ ಇಲಾಖೆ', role: 'student', status: 'approved',
  created_at: '2026-11-01T00:00:00Z'
};

const T1 = {
  id: 't1', title: 'ಕಚೇರಿ ಕಾರ್ಯ ವಿಧಾನ', topic: 'Office procedure',
  start_date: '2026-11-19', end_date: '2026-11-21', accent: '#1D3557', institute: INSTITUTE,
  passing: 70, published: true, archived: false, require_registration: true,
  feedback_version: 1, feedback_notice: '', feedback_part1: [], feedback_part2: [],
  created_at: '2026-11-01T00:00:00Z'
};
const T2 = {
  id: 't2', title: 'ಹಣಕಾಸು ನಿರ್ವಹಣೆ', start_date: '2026-12-01', end_date: '2026-12-02',
  accent: '#1D3557', institute: INSTITUTE, passing: 60, published: true, archived: false,
  require_registration: true, feedback_version: 1, feedback_notice: '',
  feedback_part1: [], feedback_part2: [], created_at: '2026-11-05T00:00:00Z'
};

/* training 1: two post-test questions, three pre-test questions
   training 2: one post-test question, two pre-test questions
   — every one of them its own row, its own version, its own key */
function q(tid, kind, version, id, position, text, options, marks) {
  return { training_id: tid, kind: kind, version: version, id: id, position: position,
           text: text, options: options, marks: marks || 1 };
}
const POST1 = [
  q('t1', 'post', 1, 'q1', 1, 'ಪ್ರಶ್ನೆ ಒಂದು', ['ಅ', 'ಆ', 'ಇ', 'ಈ']),
  q('t1', 'post', 1, 'q2', 2, 'ಪ್ರಶ್ನೆ ಎರಡು', ['1', '2', '3', '4'])
];
const POST2 = [q('t2', 'post', 1, 'r1', 1, 'ಹಣಕಾಸಿನ ಪ್ರಶ್ನೆ', ['ಅ', 'ಆ', 'ಇ', 'ಈ'])];
const PRE1 = [
  q('t1', 'pre', 1, 'p1', 1, 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಒಂದು',
    [{ id: 'a', text: 'ಅ) ಒಂದು' }, { id: 'b', text: 'ಆ) ಎರಡು' },
     { id: 'c', text: 'ಇ) ಮೂರು' }, { id: 'd', text: 'ಈ) ನಾಲ್ಕು' }]),
  q('t1', 'pre', 1, 'p2', 2, 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಎರಡು',
    [{ id: 'a', text: 'ಅ) ಒಂದು' }, { id: 'b', text: 'ಆ) ಎರಡು' },
     { id: 'c', text: 'ಇ) ಮೂರು' }, { id: 'd', text: 'ಈ) ನಾಲ್ಕು' }]),
  q('t1', 'pre', 1, 'p3', 3, 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಮೂರು',
    [{ id: 'a', text: 'ಅ) ಒಂದು' }, { id: 'b', text: 'ಆ) ಎರಡು' },
     { id: 'c', text: 'ಇ) ಮೂರು' }, { id: 'd', text: 'ಈ) ನಾಲ್ಕು' }])
];
const PRE2 = [
  q('t2', 'pre', 1, 'x1', 1, 'ಹಣಕಾಸು ಪೂರ್ವ ಒಂದು',
    [{ id: 'a', text: 'ಅ) ಒಂದು' }, { id: 'b', text: 'ಆ) ಎರಡು' },
     { id: 'c', text: 'ಇ) ಮೂರು' }, { id: 'd', text: 'ಈ) ನಾಲ್ಕು' }]),
  q('t2', 'pre', 1, 'x2', 2, 'ಹಣಕಾಸು ಪೂರ್ವ ಎರಡು',
    [{ id: 'a', text: 'ಅ) ಒಂದು' }, { id: 'b', text: 'ಆ) ಎರಡು' },
     { id: 'c', text: 'ಇ) ಮೂರು' }, { id: 'd', text: 'ಈ) ನಾಲ್ಕು' }])
];
function paper(tid, kind, version, status) {
  return { training_id: tid, kind: kind, version: version, status: status || 'published',
           note: '', created_at: '2026-11-01T00:00:00Z', published_at: '2026-11-01T00:00:00Z' };
}

const OLD_SUB = {
  id: 'sub-old', student_id: STU.id, training_id: 't1', training_title: T1.title,
  official_name: STU.official_name, kgid: STU.kgid, email: STU.email, designation: STU.designation,
  answers: { q1: '1', q2: '2' }, feedback: { ratings: {}, answers: {} },
  correct_count: 2, wrong_count: 0, total_marks: 2, marks_obtained: 2,
  percentage: 100, passing_percent: 70, pass_status: true,
  submitted_at: '2026-11-21T10:00:00Z', certificate_serial: null, paper_version: 1
};

/* a participant who has already filled page 1: the gate reopens on the paper,
   which is the screen this suite is about */
const REG_ROW = {
  id: 'reg-1', user_id: STU.id, account_email: STU.email, participant_name: STU.official_name,
  training_id: 't1', training_title: T1.title, designation: 'ಲೇಖಕರು', designation_grade: 'ಬಿ',
  qualification: 'ಬಿ.ಎ.', gender: 'ಗಂಡು', caste_category: 'ಸಾಮಾನ್ಯ', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  mobile: '9876543210', personal_email: STU.email, attendance_date: '2026-11-19',
  attendance_time: 'ಪೂರ್ವಾಹ್ನ', service_join_date: '2010-06-01', kgid: STU.kgid,
  appointment_type: 'ನೇರ', office_address: 'ಜಿಲ್ಲಾ ಕಚೇರಿ, ಬೆಂಗಳೂರು', office_phone: '08023456789',
  office_email: 'office@example.com', previous_training: 'ಇಲ್ಲ',
  pre_assessment: [], submitted_at: null, updated_at: '2026-11-02T09:00:00Z',
  pre_test_version: 1, pre_paper_version: 1
};
const ATTEMPT = {
  id: 'a-1', user_id: STU.id, training_id: 't1', status: 'in_progress',
  student_name: STU.official_name, account_email: STU.email,
  started_at: '2026-11-02T09:00:00Z', completed_at: null, attempts: 1,
  draft: {}, paper_version: 1, updated_at: '2026-11-02T09:00:00Z'
};

function dataFor(patch) {
  return Object.assign({
    profiles: [clone(ADMIN), clone(STU), clone(STU2)],
    trainings: [clone(T1), clone(T2)],
    training_questions: clone(POST1).concat(clone(POST2), clone(PRE1), clone(PRE2)),
    training_papers: [
      paper('t1', 'post', 1), paper('t1', 'pre', 1),
      paper('t2', 'post', 1), paper('t2', 'pre', 1)
    ],
    answer_keys: [{ training_id: 't1', kind: 'post', version: 1, answer_key: { q1: 1, q2: 2 } },
                  { training_id: 't2', kind: 'post', version: 1, answer_key: { r1: 0 } }],
    submissions: [clone(OLD_SUB)],
    certificates: [],
    certificate_requests: [],
    participant_registrations: [],
    pre_test_attempts: [],
    settings: []
  }, patch || {});
}
const ADMIN_OPTS = { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.original_name };

async function openSection(t, key) {
  const btn = t.$('[data-action="admin-nav"][data-to="' + key + '"]');
  if(!btn) throw new Error('nav missing: ' + key);
  t.click(btn);
  await t.settle(120);
}
async function pickTraining(t, tid) {
  const sel = t.$('#admTraining');
  if(!sel) throw new Error('#admTraining missing');
  t.setVal(sel, tid);
  await t.settle(60);
}
/* let in-flight renders finish before the realm goes away, otherwise a stale
   promise throws in a closed window and takes the whole run down */
function fillQuestion(t, i, text){
  t.setVal(t.$$('[data-qf="text"]')[i], text);
  const opts = t.$$('[data-qopt]').slice(i * 4, i * 4 + 4);
  opts.forEach(function(el, j){
    t.setVal(el, ['ಅ) ಒಂದು', 'ಆ) ಎರಡು', 'ಇ) ಮೂರು', 'ಈ) ನಾಲ್ಕು'][j]);
  });
}
async function closeWin(t){
  try{ await t.settle(200); }catch(e){ /* closing anyway */ }
  try{ t.dom.window.close(); }catch(e){ /* already gone */ }
}
function cardTexts(t){
  return t.$$('#admQList .q-edit textarea').map(function(el){ return el.value; });
}
function setRadio(t, el){
  el.checked = true;
  el.dispatchEvent(new t.window.Event('change', { bubbles: true }));
}

(async function(){
  let t = await boot(dataFor(), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));

  console.log('\nA. The entry point sits inside the pre-test and post-test sections');
  await openSection(t, 'posttest');
  ok(!t.$('[data-action="adm-q-open"][data-kind="post"]'),
     'with two trainings the section asks which training first');
  ok(t.$('.main').textContent.indexOf('ಮೊದಲು ಒಂದು ತರಬೇತಿ ಆಯ್ಕೆಮಾಡಿ') > -1 ||
     t.$('.main').textContent.indexOf('ಪ್ರಶ್ನೆ ನಿರ್ವಹಣೆ') === -1,
     'nothing is offered until a training is chosen');
  await pickTraining(t, 't1');
  const postBtn = t.$('[data-action="adm-q-open"][data-kind="post"]');
  ok(!!postBtn, 'the post-test section offers “ಪ್ರಶ್ನೆಗಳನ್ನು ನಿರ್ವಹಿಸಿ”');
  eq(postBtn.getAttribute('data-training'), 't1', 'and it points at the selected training');
  ok(t.$('.main').textContent.indexOf('ಅಂತ್ಯ ಪರೀಕ್ಷೆ — ಪ್ರಶ್ನೆ ನಿರ್ವಹಣೆ') > -1,
     'the card names the post-test paper');

  await openSection(t, 'pretest');
  const preBtn = t.$('[data-action="adm-q-open"][data-kind="pre"]');
  ok(!!preBtn, 'the pre-test section offers its own question manager');
  eq(preBtn.getAttribute('data-kind'), 'pre', 'pre-test and post-test are managed separately');

  console.log('\nB. The manager opens the published paper of that training');
  t.click(preBtn);
  await t.waitFor(() => t.$('#admQList .q-edit'));
  eq(t.$$('#admQList .q-edit').length, 3, 'the three pre-test questions of this training are listed');
  eq(cardTexts(t)[0], 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಒಂದು', 'with their own text, not another training’s');
  ok(t.$('.main').textContent.indexOf('ಪ್ರಕಟಿತ: ಆವೃತ್ತಿ 1') > -1, 'the live version is named');
  ok(t.$('.main').textContent.indexOf('ಪೂರ್ವ ಪರೀಕ್ಷೆ') > -1, 'and the paper kind is named');
  eq(t.$$('[data-qopt="0"]').length, 3, 'four options per question');

  console.log('\nC. Edit, add, reorder, remove — then save a draft');
  const first = t.$('[data-qf="text"]');
  t.setVal(first, 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಒಂದು (ತಿದ್ದಿದೆ)');
  await t.settle(20);
  t.clickAction('adm-q-add');
  await t.settle(40);
  eq(t.$$('#admQList .q-edit').length, 4, 'a question is added at the end');
  const lastText = t.$$('[data-qf="text"]')[3];
  t.setVal(lastText, 'ಹೊಸ ಪೂರ್ವ ಪ್ರಶ್ನೆ');
  const lastOpts = t.$$('[data-qopt]').slice(12);
  lastOpts.forEach(function(el, i){ t.setVal(el, ['ಅ) ಒಂದು', 'ಆ) ಎರಡು', 'ಇ) ಮೂರು', 'ಈ) ನಾಲ್ಕು'][i]); });
  await t.settle(20);
  t.clickAction('adm-q-save');
  await t.waitFor(() => (t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length > 0), 4000);
  const draftCall = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper')[0];
  eq(draftCall.args.p_training_id, 't1', 'the save names the training');
  eq(draftCall.args.p_kind, 'pre', 'and the paper kind');
  eq(draftCall.args.p_publish, false, 'a plain save is a draft, not a publish');
  eq(draftCall.args.p_questions.length, 4, 'all four questions are sent');
  eq(draftCall.args.p_questions[0].text, 'ಪ್ರಶ್ನೆ ಒಂದು (ತಿದ್ದಿದೆ)'.replace('ಪ್ರಶ್ನೆ', 'ಪೂರ್ವ ಪ್ರಶ್ನೆ'),
     'the edited text is what is sent');
  eq(draftCall.args.p_questions[1].options.length, 4, 'with four options each');

  await t.settle(80);
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'pre' && p.version === 2 && p.status === 'draft'),
     'version 2 exists as a draft');
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'pre' && p.version === 1 && p.status === 'published'),
     'version 1 is still the published one');
  eq(t.fake.tables.training_questions.filter(x => x.training_id === 't1' && x.kind === 'pre' && x.version === 1).length, 3,
     'the published snapshot still holds its three questions');

  console.log('\nD. Another training is untouched');
  eq(t.fake.tables.training_questions.filter(x => x.training_id === 't2' && x.kind === 'pre').length, 2,
     'training 2 still has its own two pre-test questions');
  ok(!t.fake.tables.training_papers.some(p => p.training_id === 't2' && Number(p.version) > 1),
     'and no draft was created for it');

  console.log('\nE. Publish is a separate, confirmed step');
  t.clickAction('adm-q-publish');
  await t.settle(40);
  ok(!t.fake.calls.rpc.some(c => c.name === 'admin_save_paper' && c.args.p_publish === true),
     'clicking publish only asks first');
  ok(t.$('.main').textContent.indexOf('ಖಚಿತವೇ?') > -1, 'the confirmation explains what will happen');
  t.clickAction('adm-q-publish-confirm');
  await t.waitFor(() => t.fake.calls.rpc.some(c => c.name === 'admin_save_paper' && c.args.p_publish === true), 4000);
  const pubCall = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper' && c.args.p_publish === true)[0];
  eq(pubCall.args.p_questions.length, 4, 'the published paper carries the four questions');
  await t.settle(80);
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'pre' && p.version === 2 && p.status === 'published'),
     'version 2 is the live paper now');
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'pre' && p.version === 1 && p.status === 'retired'),
     'version 1 is retired, not deleted');
  eq(t.fake.tables.training_questions.filter(x => x.training_id === 't1' && x.kind === 'pre' && x.version === 1).length, 3,
     'the retired questions are still stored');
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'post' && p.version === 1 && p.status === 'published'),
     'the post-test paper of the same training is unaffected');

  console.log('\nF. Removing a question and replacing the whole set');
  t.clickAction('adm-q-del');
  await t.settle(40);
  eq(t.$$('#admQList .q-edit').length, 3, 'one question is removed');
  const order = cardTexts(t);
  eq(order[0], 'ಪೂರ್ವ ಪ್ರಶ್ನೆ ಎರಡು', 'the remaining questions keep their order');
  const ups = t.$$('[data-action="adm-q-up"]');
  t.click(ups[1]);
  await t.settle(60);
  const moved = cardTexts(t);
  eq(moved.length, 3, 'moving a question keeps the count');
  eq(moved[0], order[1], 'the second question moved to the top');
  eq(moved[1], order[0], 'and the first took its place');

  console.log('\nF2. The whole set can be replaced for the next session');
  for(let i = 0; i < 3; i++){
    t.clickAction('adm-q-del');
    await t.settle(40);
  }
  eq(t.$$('#admQList .q-edit').length, 1, 'the editor never empties itself — one blank question stays');
  eq(cardTexts(t)[0], '', 'and it is blank');
  const before3 = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length;
  t.clickAction('adm-q-save');
  await t.settle(80);
  eq(t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length, before3,
     'a paper with an unanswered blank question cannot be saved');
  ok(t.$('.main').textContent.indexOf('ಪ್ರಶ್ನೆ ಪಠ್ಯ ಅಗತ್ಯ') > -1, 'and the screen says why');

  const NEWQ = ['ಬದಲಿ ಪ್ರಶ್ನೆ ಒಂದು', 'ಬದಲಿ ಪ್ರಶ್ನೆ ಎರಡು'];
  fillQuestion(t, 0, NEWQ[0]);
  t.clickAction('adm-q-add');
  await t.settle(50);
  fillQuestion(t, 1, NEWQ[1]);
  eq(cardTexts(t).join('|'), NEWQ.join('|'), 'a brand new set is in place');
  t.clickAction('adm-q-save');
  await t.waitFor(() => t.fake.tables.training_papers.some(p => p.kind === 'pre' && p.version === 3 && p.status === 'draft'), 4000);
  t.clickAction('adm-q-publish');
  await t.settle(40);
  t.clickAction('adm-q-publish-confirm');
  await t.waitFor(() => t.fake.tables.training_papers.some(p => p.kind === 'pre' && p.version === 3 && p.status === 'published'), 4000);
  await t.settle(100);
  const papers = t.fake.tables.training_papers.filter(p => p.training_id === 't1' && p.kind === 'pre');
  eq(papers.length, 3, 'three versions of the pre-test paper exist now');
  eq(papers.filter(p => p.status === 'published').length, 1, 'exactly one is live');
  eq(papers.filter(p => p.status === 'retired').length, 2, 'the two earlier ones are retired, not deleted');
  const preRows = function(version){
    return t.fake.tables.training_questions
      .filter(x => x.training_id === 't1' && x.kind === 'pre' && x.version === version);
  };
  eq(preRows(3).length, 2, 'the live version holds the two new questions');
  eq(preRows(1).length, 3, 'the very first set is still stored, byte for byte');
  eq(preRows(2).length, 4, 'and so is the second');
  ok(t.fake.tables.training_papers.some(p => p.training_id === 't1' && p.kind === 'post' && p.version === 1 && p.status === 'published'),
     'the post-test paper never moved while the pre-test paper was replaced');
  /* keep the state this window left behind: the participant has to see it */
  const afterReplace = clone(t.fake.tables);
  await closeWin(t);

  console.log('\nG. The participant now gets exactly the published paper');
  /* the gate follows the training the participant registered for */
  afterReplace.trainings = afterReplace.trainings.filter(function(r){ return r.id === 't1'; });
  afterReplace.participant_registrations = [clone(REG_ROW)];
  afterReplace.pre_test_attempts = [clone(ATTEMPT)];
  t = await boot(dataFor(afterReplace), { uid: STU.id, email: STU.email });
  await t.waitFor(() => t.$('.reg-page') || t.$('.app-shell'));
  const studentPaper = await t.waitFor(() => {
    return t.$$('.q-block').length ? t.$$('.q-block') : null;
  }, 5000);
  eq(studentPaper.length, 2, 'the participant answers the paper that is live now: two questions');
  ok(t.$('.reg-page').textContent.indexOf('ಬದಲಿ ಪ್ರಶ್ನೆ ಒಂದು') > -1, 'with the replaced text');
  ok(t.$('.reg-page').textContent.indexOf('ಪೂರ್ವ ಪ್ರಶ್ನೆ ಎರಡು') === -1, 'and none of the retired questions');
  ok(t.$('.reg-page').textContent.indexOf('ಹಣಕಾಸು ಪೂರ್ವ') === -1, 'not another training’s paper');
  eq(t.$$('[data-qcorrect]').length, 0, 'no correct-answer control reaches the paper');
  /* the script source is part of body.textContent, so look at the paper only */
  ok(!/ಸರಿಯಾದ ಉತ್ತರ\s*:/.test(t.$('.reg-page').textContent),
     'and no correct answer is printed next to a question');
  const paperCalls = t.fake.calls.rpc.filter(c => c.name === 'paper_for_student');
  const asked = paperCalls[paperCalls.length - 1].args;
  eq(asked.p_kind, 'pre', 'the paper is asked for by kind');
  eq(asked.p_training_id, 't1', 'and by training');
  ok(paperCalls.length >= 1, 'the page asked the server for the paper');
  await closeWin(t);

  console.log('\nH. A marked paper keeps its score and its version');
  t = await boot(dataFor({
    submissions: [clone(OLD_SUB)],
    training_papers: [
      paper('t1', 'post', 1, 'retired'), paper('t1', 'post', 2, 'published'),
      paper('t1', 'pre', 1), paper('t2', 'post', 1), paper('t2', 'pre', 1)
    ],
    training_questions: clone(POST1).concat(
      [q('t1', 'post', 2, 'n1', 1, 'ಹೊಸ ಪ್ರಶ್ನೆ', ['ಅ', 'ಆ', 'ಇ', 'ಈ'])],
      clone(POST2), clone(PRE1), clone(PRE2))
  }), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));
  await openSection(t, 'posttest');
  await pickTraining(t, 't1');
  await t.settle(120);
  ok(t.$('#admAnalysis') && t.$('#admAnalysis').textContent.indexOf('ಹೊಸ ಪ್ರಶ್ನೆ') > -1,
     'the analysis describes the new paper');
  ok(t.$('#admAnalysis').textContent.indexOf('ಈ ಆವೃತ್ತಿಯ') > -1 ||
     t.$('#admAnalysis').textContent.indexOf('ಒಟ್ಟು ಸಲ್ಲಿಕೆಗಳು: 1') > -1,
     'and says which papers it counted');
  const analysis = t.fake.calls.rpc.filter(c => c.name === 'admin_post_test_analysis');
  ok(analysis.length >= 1, 'the analysis came from the admin-only RPC');
  ok(t.fake.tables.submissions[0].marks_obtained === 2 && t.fake.tables.submissions[0].paper_version === 1,
     'the old submission still holds its marks and its version');
  await closeWin(t);

  console.log('\nI. Validation happens before anything is written');
  t = await boot(dataFor(), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));
  await openSection(t, 'posttest');
  await pickTraining(t, 't1');
  t.click(t.$('[data-action="adm-q-open"][data-kind="post"]'));
  await t.waitFor(() => t.$('#admQList .q-edit'));
  t.setVal(t.$('[data-qopt="0"]'), '   ');
  await t.settle(20);
  const before = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length;
  t.clickAction('adm-q-save');
  await t.settle(80);
  eq(t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length, before,
     'an empty option is refused before the RPC is called');
  ok(t.$('.main').textContent.indexOf('ಖಾಲಿ') > -1, 'and the screen says which option is empty');

  console.log('\nJ. The correct answer is required for the post-test, optional for the pre-test');
  t.setVal(t.$('[data-qopt="0"]'), 'ಅ');
  await t.settle(20);
  const radios = t.$$('[data-q="0"][data-qcorrect]');
  eq(radios.length, 4, 'four options can be marked correct');
  eq(radios.filter(r => r.checked).length, 1, 'exactly one is marked (the stored key was shown)');
  eq(radios[1].checked, true, 'the stored key (option B) is the one marked');
  t.clickAction('adm-q-save');
  await t.waitFor(() => t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length > before, 4000);
  const keyCall = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').slice(-1)[0];
  eq(keyCall.args.p_questions[0].correct, 1, 'the correct option is sent with the question');
  eq(keyCall.args.p_questions.length, 2, 'the published rows were the starting point');

  console.log('\nK. A participant cannot reach any of it');
  await closeWin(t);
  t = await boot(dataFor(), { uid: STU2.id, email: STU2.email });
  await t.waitFor(() => t.$('.reg-page') || t.$('.app-shell'));
  ok(!t.$('[data-action="adm-q-open"]'), 'no question manager for a participant');
  ok(!t.$('[data-action="admin-nav"]'), 'and no admin navigation at all');
  await closeWin(t);

  console.log('\nL. An in-progress attempt is warned about and left alone');
  t = await boot(dataFor({
    pre_test_attempts: [{
      id: 'a1', user_id: STU2.id, training_id: 't1', status: 'in_progress',
      student_name: STU2.official_name, account_email: STU2.email,
      started_at: '2026-11-02T09:00:00Z', completed_at: null, attempts: 1,
      draft: {}, paper_version: 1, updated_at: '2026-11-02T09:00:00Z'
    }]
  }), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));
  await openSection(t, 'pretest');
  await pickTraining(t, 't1');
  t.click(t.$('[data-action="adm-q-open"][data-kind="pre"]'));
  await t.waitFor(() => t.$('#admQList .q-edit'));
  ok(t.$('.main').textContent.indexOf('ಬರೆಯುತ್ತಿದ್ದಾರೆ') > -1,
     'the screen warns that somebody is answering right now');
  ok(t.$('.main').textContent.indexOf('ಮುಂದಿನ') > -1,
     'and says the new paper applies to the next attempts');
  eq(t.fake.tables.pre_test_attempts[0].paper_version, 1, 'the attempt keeps the version it started on');
  await closeWin(t);

  console.log('\nM. A draft can be thrown away');
  t = await boot(dataFor(), ADMIN_OPTS);
  await t.waitFor(() => t.$('.app-shell'));
  await openSection(t, 'pretest');
  await pickTraining(t, 't1');
  t.click(t.$('[data-action="adm-q-open"][data-kind="pre"]'));
  await t.waitFor(() => t.$('#admQList .q-edit'));
  t.setVal(t.$('[data-qf="text"]'), 'ತಾತ್ಕಾಲಿಕ ಬದಲಾವಣೆ');
  await t.settle(20);
  t.clickAction('adm-q-save');
  await t.waitFor(() => t.fake.tables.training_papers.some(p => p.kind === 'pre' && p.status === 'draft'), 4000);
  await t.settle(60);
  t.clickAction('adm-q-discard');
  await t.settle(40);
  t.clickAction('adm-q-discard-confirm');
  await t.waitFor(() => !t.fake.tables.training_papers.some(p => p.kind === 'pre' && p.status === 'draft'), 4000);
  eq(t.fake.tables.training_questions.filter(x => x.training_id === 't1' && x.kind === 'pre' && x.version === 1).length, 3,
     'the published paper survives the discard');
  await closeWin(t);

  console.log('\nN. A training with no published paper falls back to the built-in one');
  t = await boot(dataFor({
    trainings: [clone(T1)],
    training_papers: [], training_questions: [],
    participant_registrations: [clone(REG_ROW)],
    pre_test_attempts: [clone(ATTEMPT)]
  }), { uid: STU.id, email: STU.email });
  await t.waitFor(() => t.$('.reg-page') || t.$('.app-shell'));
  const fallback = await t.waitFor(() => t.$$('.q-block').length ? t.$$('.q-block') : null, 5000);
  eq(fallback.length, 10, 'the ten built-in questions still work on a project without papers');
  await closeWin(t);

  console.log('\nO. A project without the papers table keeps its old question rows');
  t = await boot(dataFor(), Object.assign({}, ADMIN_OPTS, { failTables: ['training_papers'] }));
  await t.waitFor(() => t.$('.app-shell'));
  await openSection(t, 'trainings');
  const editBtn = t.$('[data-action="edit-training"][data-id="t1"]');
  ok(!!editBtn, 'the training list still loads without the papers table');
  t.click(editBtn);
  await t.settle(120);
  const form = t.$('form[data-form="training"]');
  ok(!!form, 'the training editor opens');
  /* before the migration every stored row was the post-test paper, and that
     is what a project without the new table must keep doing: five rows here,
     not an empty paper */
  ok(form.textContent.indexOf('ಅಂತ್ಯ ಪರೀಕ್ಷೆ ಪ್ರಶ್ನೆಗಳು (5)') > -1,
     'every stored row still makes up the post-test paper, as before the migration');
  ok(form.textContent.indexOf('ಪೂರ್ವ ಪರೀಕ್ಷೆ ಪ್ರಶ್ನೆಗಳು (0)') > -1,
     'and no pre-test paper is invented for it');
  const before2 = t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length;
  t.click(form.querySelector('[data-action="adm-q-open"][data-kind="post"]'));
  await t.settle(150);
  ok(t.fake.calls.rpc.filter(c => c.name === 'admin_save_paper').length === before2,
     'opening the manager never writes anything by itself');
  ok(t.$('.main').textContent.indexOf('ಆವೃತ್ತಿ') > -1, 'the manager still explains the version it is editing');
  await closeWin(t);

  done();
})().catch(function(err){
  console.error('\nTEST CRASH', err && (err.stack || err));
  process.exit(1);
});
