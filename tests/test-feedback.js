/* ಭಾಗ-2 feedback: single choice keeps its radio behaviour, a question marked
   "ಹಲವು ಆಯ್ಕೆಗಳು" lets the participant tick one, two or all options, and every
   tick is stored with the submission. */
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';
const TRAINING = {
  id: 't_fb', title: 'ಕಚೇರಿ ಕಾರ್ಯ ವಿಧಾನ', start_date: '2026-11-19', end_date: '2026-11-21',
  accent: '#1D3557', institute: INSTITUTE, passing: 70, published: true, archived: false,
  require_registration: false, feedback_version: 1,
  feedback_notice: 'ದಯವಿಟ್ಟು ಪ್ರಾಮಾಣಿಕವಾಗಿ ಉತ್ತರಿಸಿ.',
  feedback_part1: [
    { id: 'b1', day: 'ದಿನ 1', date: '2026-11-19', sessionFrom: '1', sessionTo: '3',
      subject: 'ಕಾಯ್ದೆಗಳು', question: 'ಅಧಿವೇಶನ 1 ರ ಬಗ್ಗೆ ನಿಮ್ಮ ಅಭಿಪ್ರಾಯ?', lecturer: 'ಸೀನಾ ಪಿ', deleted: false }
  ],
  feedback_part2: [
    { id: 'q_single', text: 'ತರಬೇತಿಯ ಉದ್ದೇಶಗಳನ್ನು ಸಾಧಿಸಲಾಗಿದೆಯೇ ?', format: 'choice',
      options: ['ಹೌದು', 'ಇಲ್ಲ', 'ಸ್ವಲ್ಪ'], multi: false, deleted: false },
    { id: 'q_multi', text: 'ಈ ತರಬೇತಿಯು ಪ್ರಾಯೋಗಿಕಾತ್ಮವಾಗಿತ್ತೆ ?', format: 'choice',
      options: ['ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ', 'ಸೈದ್ಧಾಂತಿಕ (Theory)'], multi: true, deleted: false },
    { id: 'q_multi4', text: 'ಯಾವ ಭಾಗಗಳು ಉಪಯುಕ್ತವಾಗಿದ್ದವು ?', format: 'choice',
      options: ['ಕಾಯ್ದೆ', 'ವಿಧಾನ', 'ನಿಯಮ', 'ವಿನಿಯಮ'], multi: true, deleted: false },
    { id: 'q_text', text: 'ತರಬೇತಿಯಿಂದ ಕಲಿತ 2 ಅಂಶಗಳು;', format: 'text',
      options: [], multi: false, deleted: false }
  ],
  created_at: '2026-11-01T00:00:00Z'
};
const STUDENT = {
  id: 'u-stu', email: 'ramesh@example.com', official_name: 'ರಮೇಶ್ ಎಂ',
  kgid: '1234567890', designation: 'ಲೇಖಕರು', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  role: 'student', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const ADMIN = {
  id: 'u-adm', email: 'dtiblrurban@gmail.com', official_name: 'Siddaraju B',
  kgid: '999', designation: 'ಪ್ರಾಂಶುಪಾಲರು', department: 'ಡಿ.ಟಿ.ಐ',
  role: 'admin', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const QUESTIONS = [{ training_id: 't_fb', id: 'q1', position: 1, text: 'ಪ್ರಶ್ನೆ ಒಂದು',
                     options: ['ಅ', 'ಆ', 'ಇ', 'ಈ'], marks: 1 }];

function dataFor(patch){
  return Object.assign({
    profiles: [clone(STUDENT)],
    trainings: [clone(TRAINING)],
    training_questions: clone(QUESTIONS),
    submissions: [],
    certificates: [],
    certificate_requests: [],
    participant_registrations: [],
    pre_test_attempts: [],
    settings: []
  }, patch || {});
}

async function openFeedback(t){
  t.click(t.$('[data-action="open-training"][data-id="t_fb"]'));
  await t.settle(60);
  t.setVal(t.$('[data-det="email"]'), 'ramesh@example.com');
  t.setVal(t.$('[data-det="name"]'), 'ರಮೇಶ್ ಎಂ');
  t.setVal(t.$('[data-det="kgid"]'), '0012345678');
  t.setVal(t.$('[data-det="designation"]'), 'ಲೇಖಕರು');
  t.click(t.$('[data-action="stage-next"]'));
  await t.settle(60);
}
function pickedLine(t, qid){
  const el = t.$('[data-fbpicked="' + qid + '"]');
  return el ? el.textContent : '';
}
async function reRender(t){
  /* prev + next rebuild the story from the saved draft, so whatever survives
     is what a reload would show */
  t.click(t.$('[data-action="stage-prev"]'));
  await t.settle(50);
  t.click(t.$('[data-action="stage-next"]'));
  await t.settle(50);
}

(async function(){
  console.log('\nA. A single-choice question keeps its radio behaviour (scenario 1)');
  let t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.organal });
  await t.waitFor(() => t.$('.app-shell'));
  await openFeedback(t);
  ok(!!t.$('input[data-fbgroup="q_single"]'), 'the single-choice question renders radio buttons');
  ok(t.$$('input[data-fbgroup="q_single"]').every(e => e.type === 'radio'), 'every option is a radio');
  ok(!t.$('input[data-fbm="q_single"]'), 'no checkboxes on a single-choice question');
  ok(t.$('#stageMsg') !== null, 'the feedback stage is open');

  t.pickRadio('input[data-fbgroup="q_single"][value="ಹೌದು"]');
  await t.settle(30);
  ok(t.$('input[data-fbgroup="q_single"][value="ಹೌದು"]').checked, 'the chosen option is marked');
  t.pickRadio('input[data-fbgroup="q_single"][value="ಇಲ್ಲ"]');
  await t.settle(30);
  ok(t.$('input[data-fbgroup="q_single"][value="ಇಲ್ಲ"]').checked, 'a second click replaces the first answer');
  ok(!t.$('input[data-fbgroup="q_single"][value="ಹೌದು"]').checked, 'only one option can stay selected');

  console.log('\nB. A multiple-choice question accepts one, two or every option (scenarios 2-4)');
  ok(!!t.$('input[data-fbm="q_multi"]'), 'the multiple-choice question renders checkboxes');
  ok(t.$$('input[data-fbm="q_multi"]').every(e => e.type === 'checkbox'), 'every option is a checkbox');
  ok(pickedLine(t, 'q_multi').indexOf('ಇನ್ನೂ ಯಾವುದೇ ಆಯ್ಕೆ') > -1, 'nothing is selected at first');

  t.click(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]'));
  await t.settle(30);
  ok(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]').checked, 'one option can be ticked');
  ok(pickedLine(t, 'q_multi').indexOf('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ') > -1, 'the selection is shown under the question');

  t.click(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]'));
  await t.settle(30);
  ok(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]').checked, 'the first tick is kept');
  ok(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]').checked, 'the second tick is added');
  ok(pickedLine(t, 'q_multi').indexOf('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ · ಸೈದ್ಧಾಂತಿಕ (Theory)') > -1,
     'both selected options are listed together');

  ['ಕಾಯ್ದೆ', 'ವಿಧಾನ', 'ನಿಯಮ', 'ವಿನಿಯಮ'].forEach(function(o){
    t.click(t.$('input[data-fbm="q_multi4"][value="' + o + '"]'));
  });
  await t.settle(40);
  eq(t.$$('input[data-fbm="q_multi4"]').filter(e => e.checked).length, 4, 'all four options can be ticked');
  ok(pickedLine(t, 'q_multi4').indexOf('ಕಾಯ್ದೆ · ವಿಧಾನ · ನಿಯಮ · ವಿನಿಯಮ') > -1, 'all four are listed in order');

  console.log('\nC. A selection can be taken back (scenario 5)');
  t.click(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]'));
  await t.settle(30);
  ok(!t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]').checked, 'a ticked option can be unticked');
  ok(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]').checked, 'the other selection stays');
  ok(pickedLine(t, 'q_multi').indexOf('ಸೈದ್ಧಾಂತಿಕ (Theory)') > -1, 'the list follows the change');
  t.click(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]'));
  await t.settle(30);
  ok(pickedLine(t, 'q_multi').indexOf('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ · ಸೈದ್ಧಾಂತಿಕ') > -1, 'it can be ticked again');

  console.log('\nD. The answers survive a re-render (draft)');
  t.setVal(t.$('[data-fb="q_text"]'), 'ಕಾಯ್ದೆ ಮತ್ತು ವಿಧಾನಗಳು');
  await t.settle(30);
  await reRender(t);
  ok(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]').checked, 'the first tick is still there');
  ok(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]').checked, 'the second tick is still there');
  eq(t.$$('input[data-fbm="q_multi4"]').filter(e => e.checked).length, 4, 'the four ticks are still there');
  ok(t.$('input[data-fbgroup="q_single"][value="ಇಲ್ಲ"]').checked, 'the single answer is still there');
  ok(t.$('[data-fb="q_text"]').value === 'ಕಾಯ್ದೆ ಮತ್ತು ವಿಧಾನಗಳು', 'the text answer is still there');

  console.log('\nE. Completion needs one option, not every option');
  t.click(t.$('input[data-p1rate="b1"]'));
  await t.settle(30);
  t.click(t.$('[data-action="stage-next"]'));
  await t.settle(50);
  ok(!!t.$('input[name^="ans_"]'), 'the exam stage opens once every feedback question has an answer');

  /* go back and prove that clearing every tick blocks the step */
  t.click(t.$('[data-action="stage-prev"]'));
  await t.settle(50);
  t.click(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]'));
  t.click(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]'));
  await t.settle(30);
  t.click(t.$('[data-action="stage-next"]'));
  await t.settle(40);
  ok(!t.$('input[name^="ans_"]'), 'a multiple-choice question with nothing ticked blocks the step');
  ok((t.$('#stageMsg') || {}).textContent === 'ದಯವಿಟ್ಟು ಎಲ್ಲಾ ಪ್ರತಿಕ್ರಿಯೆ ಪ್ರಶ್ನೆಗಳಿಗೆ ಉತ್ತರಿಸಿ.', 'and says why');
  t.click(t.$('input[data-fbm="q_multi"][value="ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ"]'));
  t.click(t.$('input[data-fbm="q_multi"][value="ಸೈದ್ಧಾಂತಿಕ (Theory)"]'));
  await t.settle(30);
  t.click(t.$('[data-action="stage-next"]'));
  await t.settle(50);
  ok(!!t.$('input[name^="ans_"]'), 'ticking the options again lets the step through');

  console.log('\nF. The selections reach Supabase (scenario 6)');
  t.pickRadio('input[name^="ans_"]');
  await t.settle(30);
  t.click(t.$('[data-action="submit-assessment"]'));
  await t.settle(150);
  const stored = clone(t.fake.tables.submissions);
  eq(stored.length, 1, 'the submission was stored');
  const fb = stored[0].feedback;
  ok(Array.isArray(fb.answers.q_multi), 'a multiple-choice answer is a list');
  eq(fb.answers.q_multi.length, 2, 'both selected options are saved');
  eq(fb.answers.q_multi[0], 'ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ', 'in the administrator\'s option order');
  eq(fb.answers.q_multi[1], 'ಸೈದ್ಧಾಂತಿಕ (Theory)', 'and the second one too');
  eq(fb.answers.q_multi4.length, 4, 'all four options of the other question are saved');
  ok(typeof fb.answers.q_single === 'string', 'a single-choice answer is still one string');
  eq(fb.answers.q_single, 'ಇಲ್ಲ', 'the last single choice is the stored one');
  eq(fb.answers.q_text, 'ಕಾಯ್ದೆ ಮತ್ತು ವಿಧಾನಗಳು', 'the descriptive answer is stored');
  const rpc = t.fake.calls.rpc.filter(c => c.name === 'submit_assessment')[0];
  eq(rpc.args.p_feedback.answers.q_multi.length, 2, 'the RPC received the list, not only the last click');

  console.log('\nF2. One attempt only — the exam is closed after submitting');
  await t.settle(80);
  ok(!!t.$('.result-hero'), 'the result screen is shown as soon as the paper is in');
  ok((t.$('.form-msg.lock') || {}).textContent.indexOf('ಒಮ್ಮೆ ಮಾತ್ರ') > -1,
     'the result screen says the attempt was the only one');
  ok(!t.$('input[name^="ans_"]'), 'the exam questions are gone');
  ok(!t.$('input[data-fbm]') && !t.$('input[data-fbgroup]'), 'the feedback controls are gone');
  ok(!t.$('[data-det="email"]'), 'the participant details form is gone');
  eq(t.$$('.step.locked').length, 3, 'details, feedback and exam are locked in the stepper');
  ok(t.$$('.step').filter(s => !s.classList.contains('locked')).length === 2,
     'only the result and the certificate steps stay open');
  ok(t.$$('.step.locked')[0].textContent.indexOf('🔒') > -1, 'the closed steps show a lock');

  t.click(t.$('.step.locked'));
  await t.settle(50);
  ok(!!t.$('.result-hero'), 'clicking a closed step leaves the student on the result');
  ok(!t.$('input[data-fbm]') && !t.$('[data-det="email"]'), 'and opens none of the closed stages');
  ok(t.document.getElementById('toasts').textContent.indexOf('ಹಿಂದಿನ ಹಂತಗಳನ್ನು ತೆರೆಯಲಾಗುವುದಿಲ್ಲ') > -1,
     'and says why');

  t.click(t.$('[data-action="student-nav"][data-to="dashboard"]'));
  await t.settle(60);
  const reopen = t.$('[data-action="open-training"][data-id="t_fb"]');
  ok(!!reopen, 'the training is still on the dashboard');
  ok(reopen.textContent.indexOf('ಫಲಿತಾಂಶ') > -1, 'the card now offers the result, not the training');
  t.click(reopen);
  await t.settle(60);
  ok(!!t.$('.result-hero'), 're-opening the training lands on the result');
  ok(!t.$('input[name^="ans_"]') && !t.$('input[data-fbm]'), 'the exam and the feedback cannot be reached again');
  t.dom.window.close();

  console.log('\nF3. Still closed in a fresh browser');
  const closedTables = clone(t.fake.tables);
  t = await boot(dataFor({
    trainings: closedTables.trainings,
    training_questions: closedTables.training_questions,
    submissions: closedTables.submissions
  }), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="open-training"][data-id="t_fb"]'));
  await t.settle(60);
  ok(!!t.$('.result-hero'), 'the result opens');
  ok(!t.$('input[data-fbm]') && !t.$('input[name^="ans_"]'), 'nothing from the closed stages is rebuilt');
  eq(t.fake.tables.submissions.length, 1, 'the paper was not submitted a second time');
  t.dom.window.close();

  console.log('\nG. The office reads the saved answers back');
  const storedTables = clone(t.fake.tables);
  t = await boot(Object.assign(dataFor(), { profiles: [clone(ADMIN), clone(STUDENT)] }, {
    trainings: storedTables.trainings,
    training_questions: storedTables.training_questions,
    submissions: storedTables.submissions
  }), { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="feedback"]'));
  await t.settle(40);
  ok(t.$('.app-shell').textContent.indexOf('ಪ್ರತಿಕ್ರಿಯೆ ಉತ್ತರಗಳು') > -1, 'the feedback section opens');
  t.click(t.$('[data-action="view-submission"]'));
  await t.settle(40);
  const modal = t.$('.modal-overlay');
  ok(!!modal, 'the full feedback opens');
  const txt = modal.textContent;
  ok(txt.indexOf('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ') > -1 && txt.indexOf('ಸೈದ್ಧಾಂತಿಕ (Theory)') > -1,
     'both selected options are shown to the administrator');
  ok(txt.indexOf('ಹಲವು ಆಯ್ಕೆ') > -1, 'the question is marked as a multiple-choice one');
  ok(txt.indexOf('ಕಾಯ್ದೆ') > -1 && txt.indexOf('ವಿನಿಯಮ') > -1, 'the four-option answer is shown in full');
  ok(txt.indexOf('ಇಲ್ಲ') > -1, 'the single answer is shown');
  ok(txt.indexOf('ಕಾಯ್ದೆ ಮತ್ತು ವಿಧಾನಗಳು') > -1, 'the descriptive answer is shown');
  t.dom.window.close();

  console.log('\nH. The administrator sets the mode per question');
  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="trainings"]'));
  await t.settle(40);
  t.click(t.$('[data-action="edit-training"][data-id="t_fb"]'));
  await t.settle(50);
  const modes = t.$$('select[data-p2multi]');
  eq(modes.length, 3, 'one selector per non-descriptive question');
  eq(modes[0].value, 'single', 'the plain question is single choice');
  eq(modes[1].value, 'multi', 'the theoretical/practical question is multiple choice');
  eq(modes[2].value, 'multi', 'the four-option question is multiple choice');
  ok(t.$('select[data-p2multi="0"]').closest('.field').textContent.indexOf('ಆಯ್ಕೆ ವಿಧಾನ') > -1,
     'the setting is labelled');
  ok(t.$('textarea[data-bind="feedback.part2.1.text"]').value === 'ಈ ತರಬೇತಿಯು ಪ್ರಾಯೋಗಿಕಾತ್ಮವಾಗಿತ್ತೆ ?',
     'the question wording is untouched');
  ok(t.$('input[data-bind="feedback.part2.1.options.1"]').value === 'ಸೈದ್ಧಾಂತಿಕ (Theory)',
     'the options are untouched');

  t.setVal(t.$('select[data-p2multi="0"]'), 'multi');
  await t.settle(50);
  eq(t.$('select[data-p2multi="0"]').value, 'multi', 'the administrator can switch a question to multiple choice');
  t.setVal(t.$('select[data-p2multi="1"]'), 'single');
  await t.settle(50);
  eq(t.$('select[data-p2multi="1"]').value, 'single', 'and back to single choice');

  const form = t.$('form[data-form="training"]');
  form.dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
  await t.settle(250);
  const saved = t.fake.tables.trainings.filter(x => x.id === 't_fb')[0];
  const part2 = saved.feedback_part2 || saved.feedback_questions;
  eq(part2[0].multi, true, 'the new mode is stored with the question');
  eq(part2[1].multi, false, 'the switched-back question is stored as single choice');
  eq(part2[1].options[1], 'ಸೈದ್ಧಾಂತಿಕ (Theory)', 'its options were not touched');
  t.dom.window.close();

  console.log('\nI. Old submissions (a plain string answer) still read');
  const legacySub = {
    id: 'sub-old', student_id: STUDENT.id, training_id: TRAINING.id,
    training_title: TRAINING.title, official_name: 'ರಮೇಶ್ ಎಂ', kgid: '1', email: STUDENT.email,
    designation: 'ಲೇಖಕರು', answers: {}, submitted_at: '2026-11-21T10:00:00Z',
    feedback: { ratings: { b1: 'ಉತ್ತಮ' }, answers: { q_single: 'ಹೌದು', q_multi: 'ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ', q_text: 'ಹಿಂದಿನ ಉತ್ತರ' } },
    correct_count: 1, wrong_count: 0, total_marks: 1, marks_obtained: 1, percentage: 100,
    passing_percent: 70, pass_status: true
  };
  t = await boot(dataFor({ profiles: [clone(ADMIN)], submissions: [legacySub] }), { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="feedback"]'));
  await t.settle(40);
  ok(t.$('.app-shell').textContent.indexOf('3 / 4') > -1, 'the old submission counts as answered');
  t.click(t.$('[data-action="view-submission"]'));
  await t.settle(40);
  ok(t.$('.modal-overlay').textContent.indexOf('ಪ್ರಾಯೋಗಿಕಾತ್ಮಕ') > -1, 'its single stored answer is shown');
  t.dom.window.close();

  console.log('\nJ. The options offered are positive or neutral only');
  t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  await openFeedback(t);
  const pills = Array.from(new Set(t.$$('[data-p1rate="b1"]').map(e => e.value)));
  eq(pills.join(','), 'ಅತ್ಯುತ್ತಮ,ಅತಿ ಉತ್ತಮ,ಉತ್ತಮ,ಸಾಧಾರಣ', 'the form offers four positive options');
  ok(pills.indexOf('ಅತೃಪ್ತಿಕರ') === -1, 'the old negative option is no longer offered');
  ok(!pills.some(p => /ಕೆಟ್ಟ|ಅತೃಪ್ತಿ|ಕಳಪೆ/.test(p)), 'no negative wording is left in the form');
  t.dom.window.close();

  console.log('\nK. A historic negative answer is still shown, never rewritten');
  const NEG = {
    id: 'u-neg', email: 'sudha@example.com', official_name: 'ಸುಜಾತಾ ಕೆ', kgid: '2',
    designation: 'ಲೇಖಕರು', department: 'ಶಿಕ್ಷಣ ಇಲಾಖೆ', role: 'student', status: 'approved',
    created_at: '2026-11-01T00:00:00Z'
  };
  const legacyNegative = {
    id: 'sub-neg', student_id: NEG.id, training_id: TRAINING.id, training_title: TRAINING.title,
    official_name: 'ಸುಜಾತಾ ಕೆ', kgid: '2', email: NEG.email, designation: 'ಲೇಖಕರು',
    answers: {}, submitted_at: '2026-11-20T10:00:00Z',
    feedback: { ratings: { b1: 'ಅತೃಪ್ತಿಕರ' }, answers: { q_text: 'ಹಿಂದಿನ ಅಭಿಪ್ರಾಯ' } },
    correct_count: 0, wrong_count: 1, total_marks: 1, marks_obtained: 0, percentage: 0,
    passing_percent: 70, pass_status: false
  };
  t = await boot(dataFor({ profiles: [clone(ADMIN), clone(NEG)], submissions: [legacyNegative] }),
                 { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="feedback"]'));
  await t.settle(60);
  ok(t.$('.app-shell').textContent.indexOf('ಅತೃಪ್ತಿಕರ') > -1,
     'the historical answer keeps its own label on the administrator screen');
  ok(t.$('.adm-legend').textContent.indexOf('100%') > -1, 'and it is counted in the distribution');
  eq(t.fake.tables.submissions[0].feedback.ratings.b1, 'ಅತೃಪ್ತಿಕರ',
     'the stored answer was not rewritten');
  t.dom.window.close();

  done();
})().catch(err => {
  console.error('\nTEST CRASH', (err && err.stack) || err);
  process.exit(1);
});
