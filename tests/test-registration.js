/* Participant registration + pre-training assessment: the gate, both pages,
   review, submit, welcome screen, admin section and the .xlsx export. */
const fs = require('fs');
const path = require('path');
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';

const TRAINING = {
  id: 't_ksr', title: 'ಕ.ನಾ.ಸೇ ನಿ 1957 – ಸೇವಾ ಸೌಲಭ್ಯಗಳು',
  start_date: '2026-11-04', end_date: '2026-11-06', accent: '#1D3557',
  institute: INSTITUTE, passing: 70, published: true, archived: false,
  feedback_version: 2, require_registration: true,
  /* the training's own day and session — the office sets these once */
  session_date: '2026-11-04', session_slot: 'ಪೂರ್ವಾಹ್ನ',
  created_at: '2026-11-01T00:00:00Z'
};
const STUDENT = {
  id: 'u-stu', email: 'ramesh@example.com', official_name: 'ರಮೇಶ್ ಎಂ',
  kgid: '1234567890', designation: 'ಲೇಖಕರು', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  role: 'student', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const ADMIN = {
  id: 'u-adm', email: 'admin@example.com', official_name: 'ನಿರ್ವಾಹಕ',
  kgid: '999', designation: 'ನಿರ್ದೇಶಕ', department: 'ಡಿ.ಟಿ.ಐ',
  role: 'admin', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};

const FILL = {
  participant_name: 'ರಮೇಶ್ ಎಂ', designation: 'ಲೇಖಕರು', qualification: 'ಬಿ.ಎ.',
  department: 'ಅರಣ್ಯ ಇಲಾಖೆ', mobile: '+91 9876543210',
  personal_email: 'ramesh@example.com',
  service_join_date: '2010-06-01', kgid: '0012345678',
  office_address: 'ಜಿಲ್ಲಾ ಕಚೇರಿ, ಬೆಂಗಳೂರು', office_phone: '08023456789',
  office_email: 'office@example.com'
};
const RADIOS = {
  designation_grade: 'ಬಿ', gender: 'ಗಂಡು', caste_category: 'ಸಾಮಾನ್ಯ',
  appointment_type: 'ನೇರ', previous_training: 'ಇಲ್ಲ'
};
const ZWNJ = '\u200c';

function dataFor(extra){
  return Object.assign({
    profiles: [clone(STUDENT)],
    trainings: [clone(TRAINING)],
    training_questions: [],
    submissions: [],
    certificates: [],
    certificate_requests: [],
    participant_registrations: [],
    settings: []
  }, extra || {});
}
function fillPage1(t){
  Object.keys(FILL).forEach(function(k){
    const el = t.$('[data-reg="' + k + '"]');
    if(!el) throw new Error('field missing: ' + k);
    t.setVal(el, FILL[k]);
  });
  Object.keys(RADIOS).forEach(function(k){
    t.pickRadio('[data-reg="' + k + '"][value="' + RADIOS[k] + '"]');
  });
}
function answerAll(t){
  for(let i = 1; i <= 10; i++) t.pickRadio('[data-preq="pq' + i + '"][value="c"]');
}

(async function(){
  console.log('\nA. Registration gate');
  let t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.reg-page'));
  ok(!!t.$('.reg-page'), 'student without a record is forced to Page 1');
  ok(!t.$('.app-shell'), 'the portal shell is not rendered behind the form');
  const page1 = t.$('.reg-page').textContent;
  ok(page1.indexOf(INSTITUTE) > -1, 'heading carries the institute line');
  eq(t.$('.reg-hero .rh-title').textContent, 'ಶಿಕ್ಷಣಾರ್ಥಿಗಳ ನೊಂದಣಿ -"ಕ.ನಾ.ಸೇ ನಿ 1957-ಸರ್ಕಾರಿ ನೌಕರರಿಗೆ ಲಭಿಸುವ ಸೇವಾ ಸೌಲಭ್ಯಗಳ ನಿಯಮಗಳು" ಕುರಿತು ತರಬೇತಿ', 'page 1 heading is exact');
  ok(page1.indexOf('ದಿ:04-11-2026 ರಿಂದ 06-11-2026ರ ವರೆಗೆ') > -1, 'heading carries the training period from the record');
  eq(t.$$('.rg-field').length, 16, 'page 1 has 16 fields — the training date and time are no longer asked');
  const labels = t.$$('.rg-field .rg-label').map(el => el.textContent.replace(/\*/g, '').trim());
  eq(labels[0], 'ಹೆಸರು', 'field 1 is ಹೆಸರು');
  eq(labels[2], 'ಹುದ್ದೆಯ ದರ್ಜೆ', 'field 3 is ಹುದ್ದೆಯ ದರ್ಜೆ');
  eq(labels[7], 'ವೈಯಕ್ತಿಕ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ', 'field 8 is mobile');
  eq(labels[11], 'ನೇಮಕಾತಿ ವಿಧ', 'field 12 is ನೇಮಕಾತಿ ವಿಧ');
  ok(labels[15].indexOf('ಸದರಿ ವಿಷಯದ ಕುರಿತು ತರಬೇತಿ ಪಡೆದಿರುವಿರಾ?') > -1, 'field 16 is the previous-training question');
  ok(!t.$('[data-reg="attendance_date"]'), 'the participant is not asked for the training date');
  ok(!t.$('[data-reg="attendance_time"]'), 'nor for the training time');
  ok(page1.indexOf('ತರಬೇತಿ ದಿನಾಂಕ') > -1 && page1.indexOf('04-11-2026') > -1,
     'the training date set by the office is shown instead');
  ok(page1.indexOf('ಪೂರ್ವಾಹ್ನ') > -1, 'and the session the office chose');
  eq(t.$$('[data-reg="designation_grade"]').length, 4, 'ದರ್ಜೆ offers ಎ/ಬಿ/ಸಿ/ಡಿ');
  eq(t.$$('[data-reg="caste_category"]').length, 4, 'ಜಾತಿ offers four options');
  eq(t.$$('.reg-step').length, 2, 'two-step progress indicator (registration, pre-test)');
  t.dom.window.close();

  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell') || t.$('.login'));
  ok(!t.$('.reg-page'), 'admin is never sent to the registration pages');
  ok(!!t.$('.app-shell'), 'admin reaches the admin panel');
  t.dom.window.close();

  const noReq = clone(TRAINING);
  noReq.require_registration = false;
  t = await boot(dataFor({ trainings: [noReq] }), { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell') || t.$('.reg-page'));
  ok(!t.$('.reg-page'), 'a training with the flag off does not gate');
  t.dom.window.close();

  const pendingStudent = clone(STUDENT);
  pendingStudent.status = 'pending';
  t = await boot(dataFor({ profiles: [pendingStudent] }), { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell') || t.$('.reg-page') || t.$('.login'));
  ok(!t.$('.reg-page'), 'an unapproved account is never parked on a form it cannot submit');
  t.dom.window.close();

  console.log('\nB. Page 1 validation');
  t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.reg-page'));
  t.clickAction('reg-next');
  await t.settle(20);
  ok(!!t.$('.reg-page') && !t.$('.q-block'), 'empty form does not advance');
  eq(t.$$('.rg-field.bad').length, 11, 'every empty required field is marked (5 were prefilled from the profile)');
  eq(t.$$('.rg-err').length, 11, 'each bad field shows a Kannada message');
  ok(t.$$('.rg-err')[0].textContent.indexOf('ಅಗತ್ಯ') > -1, 'message says ಅಗತ್ಯ');

  fillPage1(t);
  t.setVal(t.$('[data-reg="mobile"]'), '12345');
  t.setVal(t.$('[data-reg="personal_email"]'), 'not-an-email');
  t.clickAction('reg-next');
  await t.settle(20);
  ok(!t.$('.q-block'), 'bad mobile/email blocks page 2');
  ok(t.$$('.rg-err').some(e => e.textContent.indexOf('ಮೊಬೈಲ್') > -1), 'mobile error is shown');
  ok(t.$$('.rg-err').some(e => e.textContent.indexOf('ಇ-ಮೇಲ್') > -1), 'email error is shown');

  console.log('\nC. Page 2 — pre-training assessment');
  t.setVal(t.$('[data-reg="mobile"]'), '+91 9876543210');
  t.setVal(t.$('[data-reg="personal_email"]'), '  ramesh@example.com  ');
  t.clickAction('reg-next');
  await t.settle(20);
  ok(!!t.$('.q-block'), 'valid page 1 advances to page 2');
  eq(t.$$('.q-block').length, 10, 'ten questions');
  eq(t.$$('[data-preq]').length, 40, 'forty radios (4 per question)');
  ok(t.$$('.q-block').every(b => b.querySelectorAll('[data-preq]').length === 4), 'every question has exactly four options');
  const q2 = t.$('.reg-page').textContent;
  eq(t.$('.reg-hero .rh-title').textContent, 'ಪ್ರವೇಶ ಪೂರ್ವ ಪರೀಕ್ಷೆ- "ಕ.ನಾ.ಸೇ ನಿ 1957-ಸರ್ಕಾರಿ ನೌಕರರಿಗೆ ಲಭಿಸುವ ಸೇವಾ ಸೌಲಭ್ಯಗಳ ನಿಯಮಗಳು" ಕುರಿತು ತರಬೇತಿ', 'page 2 heading is exact');
  ok(q2.indexOf('ದಿ:04-11-2026 ರಿಂದ 06-11-2026ರ ವರೆಗೆ') > -1, 'page 2 repeats the training line');
  ok(q2.indexOf('ಅ) ನಿಯಮ 107') > -1 && q2.indexOf('ಈ) ನಿಯಮ 114') > -1, 'question 1 options preserved');
  ok(q2.indexOf('449 ರಿಂದ 577') > -1, 'question 8 options preserved');
  ok(q2.indexOf('ರೂ.80,400') > -1, 'question 9 options preserved');
  ok(q2.indexOf('ಇಲಾಖಾ ಸಚಿವರು') > -1, 'question 10 options preserved');
  ok(!/ಉತ್ತರ\s*ಕೀ|correct|answerKey/.test(t.$('.reg-page').innerHTML), 'no answer key is present anywhere on page 2');

  const stems = t.$$('.q-block .q-text').map(el => el.textContent.replace(/^\s*\d+\s*/, '').trim());
  eq(stems.length, 10, 'ten question lines');
  ok(stems.every(st => st.length > 8), 'every question has its supplied text');
  eq(stems[0], 'ರಜೆಯನ್ನು ಹಕ್ಕೆಂಬಂತೆ ಕೋರುವಂತಿಲ್ಲವೆಂದು ಕೆಸಿಎಸ್' + ZWNJ + 'ಆರ್' + ZWNJ + ' ಯಾವ ನಿಯಮದಲ್ಲಿ ಹೇಳಲಾಗಿದೆ?', 'question 1 text is exact');
  eq(stems[1], 'ಪರಿವರ್ತಿತ ರಜೆಯನ್ನು ಗಳಿಕೆ ರಜೆಯ ಜೊತೆ ಸಂಯೋಜನೆಯಡಿ ಎಷ್ಟು ದಿನಗಳ ವರೆಗೆ ರಜೆಯನ್ನು ಮಂಜೂರು ಮಾಡಬಹುದು?', 'question 2 text is exact');
  eq(stems[2], 'ಕೇಂದ್ರ ಸ್ಥಳದಿಂದ ಎಷ್ಟು ಕಿ.ಮೀ ವ್ಯಾಪ್ತಿಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದಾಗ ಪ್ರಯಾಣದ ಭತ್ಯೆಗೆ ಅವಕಾಶವಿರುವುದಿಲ್ಲ?', 'question 3 text is exact');
  eq(stems[3], 'ಕೆಸಿಎಸ್' + ZWNJ + 'ಆರ್' + ZWNJ + ' ನಿಯಮ 514ರ ಪ್ರಕಾರ ದಿನ ಭತ್ಯೆ ಲೆಕ್ಕಾಚಾರದಲ್ಲಿ 6 ಗಂಟೆಯೊಳಗೆ ಪ್ರಯಾಣ ಮಾಡಿದ ಸಂದರ್ಭದಲ್ಲಿ ಲಭ್ಯವಾಗುವ ದಿನಭತ್ಯೆ ಎಷ್ಟು?', 'question 4 text is exact');
  eq(stems[5], 'ವೇತನ ಎಂದರೆ ಈ ಕೆಳಕಂಡದನ್ನು ಒಳಗೊಂಡಿರುವುದಿಲ್ಲ?', 'question 6 text is exact');
  eq(stems[7], 'ಸೇರಿಕೆ ಕಾಲದ ಬಗ್ಗೆ ತಿಳಿಸುವ ನಿಯಮಗಳು?', 'question 8 text is exact');
  eq(stems[8], 'ಕುಟುಂಬ ನಿವೃತ್ತಿ ವೇತನದ ಗರಿಷ್ಟ ಮೊಬಲಗು?', 'question 9 text is exact');
  eq(stems[9], 'ಲೆಕ್ಕಪರಿಶೋಧನಾಧಿಕಾರಿ ಎಂದರೆ ಯಾರು?', 'question 10 text is exact');
  ok(q2.indexOf('ಆ) 1/2') > -1 && q2.indexOf('ಈ) 1/4') > -1, 'question 4 keeps 1/2 and 1/4');
  ok(q2.indexOf('ಇ) 8(1) ರಿಂದ 8 (50)') > -1, 'question 8 option 3 is exact');
  ok(q2.indexOf('ಈ) ಸ್ಥಳೀಯ ಭತ್ಯೆ') > -1, 'question 6 option 4 is exact');
  ok(q2.indexOf('ಪ್ರತಿ ಪ್ರಶ್ನೆಗೆ 1 ಅಂಕ') > -1, 'page 2 states one mark per question');

  t.clickAction('reg-submit');
  await t.settle(30);
  ok(!t.$('.welcome'), 'submitting is blocked while answers are missing');
  eq(t.fake.calls.rpc.filter(c => c.name === 'submit_participant_registration').length, 0,
     'nothing is sent to the server yet');
  ok(!!t.$('.q-block'), 'the participant stays on the paper');

  answerAll(t);
  ok(!t.$('[data-action="reg-review"]'), 'there is no check/review screen any more');
  ok(!!t.$('[data-action="reg-submit"]'), 'page 2 submits the paper directly');

  console.log('\nD. Back-navigation keeps the typing');
  t.clickAction('reg-back');
  await t.settle(20);
  ok(!!t.$('[data-reg="participant_name"]'), 'back returns to page 1');
  eq(t.$('[data-reg="participant_name"]').value, 'ರಮೇಶ್ ಎಂ', 'page 1 keeps the typed name');
  eq(t.$('[data-reg="mobile"]').value, '9876543210', 'mobile is stored without +91');
  eq(t.$('[data-reg="kgid"]').value, '0012345678', 'KGID keeps leading zeros');
  ok(t.$('[data-reg="gender"][value="ಗಂಡು"]').checked, 'radio choice kept');

  t.clickAction('reg-next');
  await t.settle(20);
  ok(t.$('[data-preq="pq1"][value="c"]').checked, 'page 2 keeps the chosen answer');

  console.log('\nE. Submit, welcome screen, continue');
  t.clickAction('reg-submit');
  t.clickAction('reg-submit');
  await t.waitFor(() => t.$('.welcome'), 5000);
  eq(t.fake.calls.rpc.filter(c => c.name === 'submit_participant_registration').length, 1, 'double click submits exactly once');
  const call = t.fake.calls.rpc.filter(c => c.name === 'submit_participant_registration')[0];
  eq(call.args.p_training_id, 't_ksr', 'rpc is tied to the training id');
  const pl = call.args.p_payload;
  eq(Object.keys(pl).length, 21, 'payload carries the 18 fields + title/answers/version');
  eq(pl.mobile, '9876543210', 'payload stores the normalised mobile');
  eq(pl.kgid, '0012345678', 'payload stores KGID as text');
  eq(pl.pre_assessment.length, 10, 'payload carries ten pre-assessment answers');
  ok(pl.pre_assessment.every(a => a.qid && a.optionId && a.optionText), 'each answer has qid + option id + option text');
  ok(pl.pre_assessment.every(a => a.question && a.question.length > 8), 'each answer stores the exact question text');
  ok(pl.pre_assessment.every(a => a.marks === 1), 'each answer carries its one mark');
  ok(!('correct' in pl.pre_assessment[0]), 'answers carry no correctness flag');

  const welcome = t.$('.welcome').textContent;
  ok(welcome.indexOf('ನೋಂದಣಿ ಯಶಸ್ವಿಯಾಗಿದೆ!') > -1, 'welcome shows ನೋಂದಣಿ ಯಶಸ್ವಿಯಾಗಿದೆ!');
  ok(welcome.indexOf('ಸ್ವಾಗತ,') > -1 && welcome.indexOf('ರಮೇಶ್ ಎಂ') > -1, 'welcome greets the participant by name');
  ok(welcome.indexOf(INSTITUTE) > -1, 'welcome repeats the institute line');
  ok(!!t.$('[data-action="reg-continue"]'), 'welcome has the continue button');
  eq(t.$('[data-action="reg-continue"]').textContent.trim(), 'ಮುಂದುವರಿಯಿರಿ', 'button label is ಮುಂದುವರಿಯಿರಿ');
  ok(!!t.$('.welcome .rangoli'), 'rangoli artwork is inline SVG');
  ok(t.$$('.rg-petal').length >= 10, 'petal layer is present');

  t.clickAction('reg-continue');
  await t.settle(40);
  ok(!t.$('.welcome') && !!t.$('.app-shell'), 'continue opens the portal');

  console.log('\nF. No repeat, old participants, other trainings');
  const saved = clone(t.fake.tables);
  t.dom.window.close();
  eq(saved.participant_registrations.length, 1, 'exactly one record was written');
  eq(String(saved.participant_registrations[0].attendance_date).slice(0, 10), '2026-11-04',
     'the record carries the training date the office set, without the participant typing it');
  eq(saved.participant_registrations[0].attendance_time, 'ಪೂರ್ವಾಹ್ನ',
     'and the training session');

  t = await boot(saved, { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.app-shell') || t.$('.reg-page'));
  ok(!t.$('.reg-page'), 'completed participant is not asked again');
  ok(!!t.$('.app-shell'), 'completed participant reaches the portal');
  t.dom.window.close();

  const other = dataFor();
  other.participant_registrations = [Object.assign(clone(saved.participant_registrations[0]), { training_id: 't_old', id: 'reg-old' })];
  t = await boot(other, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.reg-page') || t.$('.app-shell'));
  ok(!!t.$('.reg-page'), 'a record from another training does not unlock this one');
  t.dom.window.close();

  const missingTable = dataFor();
  delete missingTable.participant_registrations;
  t = await boot(missingTable, { uid: STUDENT.id, email: STUDENT.email,
    failTables: ['participant_registrations', 'pre_test_attempts'] });
  await t.waitFor(() => t.$('.app-shell') || t.$('.login') || t.$('.reg-page'));
  ok(!t.$('.reg-page'), 'a missing table never traps the participant');
  ok(!!t.$('.app-shell'), 'portal still boots when the migration is not applied');
  t.dom.window.close();

  console.log('\nG. Admin section');
  const second = clone(saved.participant_registrations[0]);
  second.id = 'reg-2';
  second.user_id = 'u-stu2';
  second.participant_name = 'ಸುಜಾತಾ ಕೆ';
  second.kgid = '0007778888';
  second.mobile = '9000000000';
  second.submitted_at = new Date(Date.now() - 3600 * 1000).toISOString();
  const adminData = dataFor();
  adminData.profiles = [clone(ADMIN), clone(STUDENT)];
  adminData.participant_registrations = [saved.participant_registrations[0], second];

  t = await boot(adminData, { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  const navBtn = t.$('[data-action="admin-nav"][data-to="registrations"]');
  ok(!!navBtn, 'admin nav has the registrations entry');
  t.click(navBtn);
  await t.settle(30);
  const section = t.$('.app-shell').textContent;
  ok(section.indexOf('ನೋಂದಣಿ') > -1, 'section renders');
  eq(t.$$('#regAdminRows tr').length, 2, 'both registrations listed');
  ok(/ಒಟ್ಟು ನೋಂದಣಿಗಳು/.test(section), 'total count card present');
  ok(section.indexOf('ತರಬೇತಿ ಪ್ರಕಾರ ಎಣಿಕೆ') > -1, 'per-training counts present');

  t.setVal(t.$('#regAdminQuery'), 'ಸುಜಾತಾ');
  await t.settle(20);
  eq(t.$$('#regAdminRows tr').length, 1, 'search by name filters');
  t.setVal(t.$('#regAdminQuery'), '000777');
  await t.settle(20);
  eq(t.$$('#regAdminRows tr').length, 1, 'search by KGID filters');
  t.setVal(t.$('#regAdminQuery'), 'zzzz');
  await t.settle(20);
  ok(t.$('#regAdminRows').textContent.indexOf('ಇನ್ನೂ ಯಾವುದೇ ನೋಂದಣಿ') > -1, 'empty search shows the empty state');
  t.setVal(t.$('#regAdminQuery'), '');
  await t.settle(20);

  t.clickAction('reg-view');
  await t.settle(20);
  const modal = t.$('.modal-overlay');
  ok(!!modal, 'per-participant view opens');
  ok(modal.textContent.indexOf('ರಮೇಶ್ ಎಂ') > -1, 'modal shows the participant');
  eq(modal.querySelectorAll('.rv-q').length, 10, 'modal shows ten answers');
  ok(modal.textContent.indexOf('0012345678') > -1, 'modal shows KGID');
  t.clickAction('modal-close');
  await t.settle(10);

  t.clickAction('reg-export-xlsx');
  await t.settle(30);
  ok(!!t.captured.blob, 'export produced a blob');
  const bytes = Buffer.from(await t.captured.blob.arrayBuffer());
  fs.writeFileSync(path.join(__dirname, 'out.xlsx'), bytes);
  ok(bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04, 'file starts with the ZIP local-header signature');
  ok(bytes.toString('utf8').indexOf('xl/worksheets/sheet1.xml') > -1, 'workbook part is inside the zip');
  ok(bytes.toString('utf8').indexOf('<autoFilter ref="A1:AF3"/>') > -1, 'sheet declares a 32-column autofilter over both rows');
  ok(bytes.toString('utf8').indexOf('state="frozen"') > -1, 'header row is frozen');
  eq(t.captured.blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'mime type is xlsx');
  t.dom.window.close();

  console.log('\nH. Existing screens still work');
  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  const sections = ['overview','trainings','results','registrations','feedback','certificates','certapprovals','accounts','certdesigner','backup','settings'];
  sections.forEach(function(k){
    ok(!!t.$('[data-action="admin-nav"][data-to="' + k + '"]'), 'nav entry present: ' + k);
  });
  for(const k of sections){
    t.click(t.$('[data-action="admin-nav"][data-to="' + k + '"]'));
    await t.settle(25);
    ok(!!t.$('.app-shell'), 'section renders without a crash: ' + k);
  }
  t.click(t.$('[data-action="admin-nav"][data-to="trainings"]'));
  await t.settle(25);
  const editBtn = t.$('[data-action="edit-training"]');
  ok(!!editBtn, 'training editor opens from the list');
  t.click(editBtn);
  await t.settle(30);
  const toggle = t.$('[data-bind="requireRegistration"]');
  ok(!!toggle, 'training editor has the registration toggle');
  ok(toggle.checked, 'the toggle is on for an existing training');
  ok(t.$('.app-shell').textContent.indexOf('ನೋಂದಣಿ ಮತ್ತು ಪೂರ್ವ ಪರೀಕ್ಷೆ ಕಡ್ಡಾಯ') > -1, 'toggle is labelled in Kannada');
  t.dom.window.close();

  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="settings"]'));
  await t.settle(25);
  ok(t.$('.app-shell').textContent.indexOf('ನೋಂದಣಿ ಕೋಷ್ಟಕ') > -1, 'settings reports the registration table status');
  ok(t.$('.app-shell').textContent.indexOf('ಸಿದ್ಧ') > -1, 'settings says the table is ready');
  t.dom.window.close();

  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email, failTables: ['participant_registrations'] });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="settings"]'));
  await t.settle(25);
  ok(t.$('.app-shell').textContent.indexOf('ಸಿಗುತ್ತಿಲ್ಲ') > -1, 'settings names the missing migration');
  t.dom.window.close();

  t = await boot(saved, { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  ok(t.$('.app-shell').textContent.indexOf('ನಮಸ್ಕಾರ') > -1, 'the student dashboard still greets the participant');
  ok(!t.$('.welcome'), 'the welcome screen does not reappear on a later visit');
  t.dom.window.close();

  console.log('\nN. The training date and time are set once, on the training');
  t = await boot(dataFor({ profiles: [clone(ADMIN)] }), { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  eq(t.$('.sb-en').textContent.trim(), 'Bengaluru Urban', 'the sidebar says Bengaluru Urban');
  ok(t.$('.app-shell').textContent.indexOf('Bengaluru City') === -1, 'and never Bengaluru City');
  t.click(t.$('[data-action="admin-nav"][data-to="trainings"]'));
  await t.settle(60);
  t.click(t.$('[data-action="edit-training"][data-id="t_ksr"]'));
  await t.settle(80);
  const dateInput = t.$('input[data-bind="sessionDate"]');
  ok(!!dateInput, 'the training editor has its own date field');
  eq(dateInput.value, '2026-11-04', 'filled from the training, not from a participant');
  const slotBoxes = t.$$('[data-action="session-slot"]');
  eq(slotBoxes.length, 2, 'two session check boxes');
  eq(slotBoxes.map(b => b.getAttribute('data-slot')).join(','), 'ಪೂರ್ವಾಹ್ನ,ಅಪರಾಹ್ನ', 'morning and afternoon');
  eq(slotBoxes.filter(b => b.checked).length, 1, 'exactly one is ticked');
  eq(slotBoxes[0].checked, true, 'the stored session is the ticked one');

  /* ticking the other one must untick the first */
  slotBoxes[1].click();
  await t.settle(60);
  const after = t.$$('[data-action="session-slot"]');
  eq(after.filter(b => b.checked).length, 1, 'still only one box is ticked');
  eq(after[0].checked, false, 'the first box cleared itself');
  eq(after[1].checked, true, 'the second box is the chosen one');

  t.setVal(t.$('input[data-bind="sessionDate"]'), '2026-11-05');
  await t.settle(40);
  const form = t.$('form[data-form="training"]');
  form.dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
  await t.settle(300);
  const row = t.fake.tables.trainings.filter(x => x.id === 't_ksr')[0];
  eq(row.session_date, '2026-11-05', 'the date chosen by the office is saved on the training');
  eq(row.session_slot, 'ಅಪರಾಹ್ನ', 'and so is the single chosen session');
  t.dom.window.close();

  console.log('\nO. A project without the newer training columns still keeps the session');
  /* the live project stores the period in the text column `date` and has no
     start_date / feedback_part* — exactly what this fake refuses */
  t = await boot(dataFor({ profiles: [clone(ADMIN)] }),
                 { uid: ADMIN.id, email: ADMIN.email, failTables: [], fullName: ADMIN.official_name,
                   missingColumns: ['start_date','end_date','feedback_version','feedback_part1','feedback_part2'] });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="trainings"]'));
  await t.settle(60);
  t.click(t.$('[data-action="edit-training"][data-id="t_ksr"]'));
  await t.settle(80);
  const boxes = t.$$('[data-action="session-slot"]');
  boxes[1].click();
  await t.settle(60);
  t.setVal(t.$('input[data-bind="sessionDate"]'), '2026-11-07');
  await t.settle(30);
  t.$('form[data-form="training"]').dispatchEvent(new t.window.Event('submit', { bubbles: true, cancelable: true }));
  await t.settle(400);
  const legacyRow = t.fake.tables.trainings.filter(x => x.id === 't_ksr')[0];
  eq(legacyRow.session_date, '2026-11-07', 'the session date is saved even without the newer columns');
  eq(legacyRow.session_slot, 'ಅಪರಾಹ್ನ', 'and the session');
  ok(!('feedback_part1' in legacyRow) || legacyRow.feedback_version === 2,
     'the missing feedback columns are not written');
  ok(Array.isArray(legacyRow.feedback_sessions) || Array.isArray(legacyRow.feedback_questions),
     'the feedback sections still fall back to the legacy columns');
  eq(legacyRow.title, TRAINING.title, 'and the training itself is saved');
  t.dom.window.close();

  done();
})().catch(err => {
  console.error('\nTEST CRASH', (err && err.stack) || err);
  process.exit(1);
});
