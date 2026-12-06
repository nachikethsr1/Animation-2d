/* Pre-test eligibility, interrupted attempts and persistence.
   The state lives in Supabase (public.pre_test_attempts); the browser is only
   a cache. Every scenario from the report is exercised here. */
const fs = require('fs');
const path = require('path');
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';
const TRAINING = {
  id: 't_ksr', title: 'ಕ.ನಾ.ಸೇ ನಿ 1957 – ಸೇವಾ ಸೌಲಭ್ಯಗಳು',
  start_date: '2026-11-04', end_date: '2026-11-06', accent: '#1D3557',
  institute: INSTITUTE, passing: 70, published: true, archived: false,
  feedback_version: 2, require_registration: true,
  created_at: '2026-11-01T00:00:00Z'
};
const STUDENT = {
  id: 'u-stu', email: 'ramesh@example.com', official_name: 'ರಮೇಶ್ ಎಂ',
  kgid: '1234567890', designation: 'ಲೇಖಕರು', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  role: 'student', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const OTHER = {
  id: 'u-oth', email: 'sudha@example.com', official_name: 'ಸುಜಾತಾ ಕೆ',
  kgid: '0007778888', designation: 'ಸಹಾಯಕರು', department: 'ಆರೋಗ್ಯ ಇಲಾಖೆ',
  role: 'student', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const ADMIN = {
  id: 'u-adm', email: 'savithakh80@gmail.com', official_name: 'Savita K. H.',
  kgid: '999', designation: 'ಉಪ ಪ್ರಾಂಶುಪಾಲರು', department: 'ಡಿ.ಟಿ.ಐ',
  role: 'admin', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const REG_ROW = {
  id: 'reg-1', user_id: STUDENT.id, account_email: STUDENT.email,
  participant_name: 'ರಮೇಶ್ ಎಂ', training_id: TRAINING.id, training_title: TRAINING.title,
  designation: 'ಲೇಖಕರು', designation_grade: 'ಬಿ', qualification: 'ಬಿ.ಎ.',
  gender: 'ಗಂಡು', caste_category: 'ಸಾಮಾನ್ಯ', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  mobile: '9876543210', personal_email: STUDENT.email,
  attendance_date: '2026-11-04', attendance_time: ' ಪೂರ್ವಾಹ್ನ', service_join_date: '2010-06-01',
  kgid: '0012345678', appointment_type: 'ನೇರ', office_address: 'ಜಿಲ್ಲಾ ಕಚೇರಿ',
  office_phone: '08023456789', office_email: 'office@example.com',
  previous_training: 'ಇಲ್ಲ', pre_assessment: [{ qid: 'pq1', optionId: 'c', optionText: 'ಇ) ನಿಯಮ 113' }],
  pre_test_version: 1, submitted_at: '2026-11-03T10:00:00Z', updated_at: '2026-11-03T10:00:00Z'
};

function dataFor(patch){
  return Object.assign({
    profiles: [clone(STUDENT)],
    trainings: [clone(TRAINING)],
    training_questions: [],
    submissions: [],
    certificates: [],
    certificate_requests: [],
    participant_registrations: [],
    pre_test_attempts: [],
    settings: []
  }, patch || {});
}
function fillPage1(t){
  const vals = {
    participant_name: 'ರಮೇಶ್ ಎಂ', designation: 'ಲೇಖಕರು', qualification: 'ಬಿ.ಎ.',
    department: 'ಅರಣ್ಯ ಇಲಾಖೆ', mobile: '9876543210', personal_email: 'ramesh@example.com',
    attendance_date: '2026-11-04', service_join_date: '2010-06-01', kgid: '0012345678',
    office_address: 'ಜಿಲ್ಲಾ ಕಚೇರಿ', office_phone: '08023456789', office_email: 'office@example.com'
  };
  Object.keys(vals).forEach(function(k){ t.setVal(t.$('[data-reg="' + k + '"]'), vals[k]); });
  [['designation_grade','ಬಿ'], ['gender','ಗಂಡು'], ['caste_category','ಸಾಮಾನ್ಯ'],
   ['attendance_time','ಪೂರ್ವಾಹ್ನ'], ['appointment_type','ನೇರ'], ['previous_training','ಇಲ್ಲ']]
    .forEach(function(p){ t.pickRadio('[data-reg="' + p[0] + '"][value="' + p[1] + '"]'); });
}
function answer(t, ids){
  ids.forEach(function(id, i){ t.pickRadio('[data-preq="' + id + '"][value="c"]'); });
}
async function bootStudent(data, opts){
  const t = await boot(data, Object.assign({ uid: STUDENT.id, email: STUDENT.email,
    fullName: STUDENT.official_name }, opts || {}));
  await t.waitFor(() => t.$('.reg-page') || t.$('.app-shell') || t.$('.login'), 6000);
  return t;
}

(async function(){
  console.log('\nA. Registered account with no pre-test record (scenario 1)');
  let data = dataFor({ participant_registrations: [clone(REG_ROW)] });
  let t = await bootStudent(data);
  ok(!!t.$('.reg-page'), 'the gate opens even though the account is already registered');
  ok(!!t.$('.q-block'), 'it opens on the pre-test, not on the registration page');
  ok(!t.$('[data-reg="participant_name"]'), 'page 1 is not shown again');
  await t.settle(60);
  eq(t.fake.calls.rpc.filter(c => c.name === 'start_pre_test').length, 1, 'opening the gate records one in-progress attempt');
  eq(t.fake.tables.pre_test_attempts.length, 1, 'exactly one attempt row exists');
  eq(t.fake.tables.pre_test_attempts[0].status, 'in_progress', 'the attempt is in_progress, never completed');
  eq(t.fake.tables.pre_test_attempts[0].user_id, STUDENT.id, 'the attempt is linked to the authenticated user id');
  t.click(t.$('[data-action="reg-back"]'));
  await t.settle(30);
  eq(t.$('[data-reg="participant_name"]').value, 'ರಮೇಶ್ ಎಂ', 'the stored registration data is reused, not retyped');
  eq(t.$('[data-reg="kgid"]').value, '0012345678', 'KGID comes from the stored record');
  t.dom.window.close();

  console.log('\nB. Account that never registered (scenario 1, fresh)');
  t = await bootStudent(dataFor());
  ok(!!t.$('[data-reg="participant_name"]'), 'a brand new account starts on page 1');
  await t.settle(60);
  eq(t.fake.tables.pre_test_attempts[0].status, 'in_progress', 'starting the form is not completing the pre-test');
  eq(t.fake.calls.rpc.filter(c => c.name === 'submit_participant_registration').length, 0, 'nothing is submitted by opening the form');
  t.dom.window.close();

  console.log('\nC. Started, answered three questions, closed the tab (scenarios 2 and 4)');
  t = await bootStudent(dataFor());
  fillPage1(t);
  t.click(t.$('[data-action="reg-next"]'));
  await t.settle(40);
  ok(!!t.$('.q-block'), 'the pre-test opens after page 1');
  answer(t, ['pq1', 'pq2', 'pq3']);
  await t.wait(1500);           /* the autosave debounce, then the RPC */
  await t.settle(60);
  ok(t.fake.tables.pre_test_attempts[0].draft.answers.pq1 === 'c', 'answers are saved to Supabase while the participant types');
  const saved = clone(t.fake.tables);
  t.dom.window.close();
  const att = saved.pre_test_attempts[0];
  eq(att.status, 'in_progress', 'closing the tab leaves the attempt incomplete');
  ok(att.draft && att.draft.answers && Object.keys(att.draft.answers).length === 3, 'the three answers are kept in the database');
  ok(att.draft.data && att.draft.data.kgid === '0012345678', 'the page 1 fields are kept in the database');

  t = await bootStudent(saved);
  ok(!!t.$('.q-block'), 'the next login opens the pre-test again');
  ok(t.$('[data-preq="pq1"][value="c"]').checked, 'the earlier answer is restored');
  ok(t.$('[data-preq="pq3"][value="c"]').checked, 'all three earlier answers are restored');
  ok(!t.$('[data-preq="pq4"]').checked, 'unanswered questions stay unanswered');
  eq(t.fake.calls.rpc.filter(c => c.name === 'submit_participant_registration').length, 0, 'resuming does not submit anything');
  const resumed = clone(t.fake.tables);

  console.log('\nD. Logging out during the pre-test (scenario 3)');
  answer(t, ['pq4', 'pq5']);
  t.click(t.$('[data-action="sign-out"]'));
  await t.settle(120);
  const afterLogout = clone(t.fake.tables);
  t.dom.window.close();
  ok(Object.keys(afterLogout.pre_test_attempts[0].draft.answers).length === 5, 'the answers typed before signing out reached the database');
  eq(afterLogout.pre_test_attempts[0].status, 'in_progress', 'signing out does not complete or lose the attempt');

  t = await bootStudent(afterLogout);
  ok(!!t.$('.q-block'), 'after signing in again the pre-test is still available');
  ok(t.$('[data-preq="pq5"][value="c"]').checked, 'the work done before signing out is still there');
  t.dom.window.close();

  console.log('\nE. Refresh / another device (scenario 7)');
  t = await bootStudent(resumed);
  ok(!!t.$('.q-block'), 'a browser with no local copy still gets the pre-test');
  ok(t.$('[data-preq="pq1"][value="c"]').checked, 'the answers come from Supabase, not from this browser');
  eq(t.fake.tables.pre_test_attempts[0].status, 'in_progress', 'the attempt is still open');
  t.dom.window.close();

  console.log('\nF. Submitting the pre-test successfully (scenario 5)');
  t = await bootStudent(resumed);
  answer(t, ['pq1', 'pq2', 'pq3', 'pq4', 'pq5', 'pq6', 'pq7', 'pq8', 'pq9', 'pq10']);
  ok(t.fake.tables.pre_test_attempts[0].status === 'in_progress', 'answering every question still is not a completion');
  t.click(t.$('[data-action="reg-review"]'));
  await t.settle(40);
  ok(!!t.$('.rv-q'), 'the review page lists the answers');
  t.click(t.$('[data-action="reg-submit"]'));
  await t.waitFor(() => t.$('.welcome'), 6000);
  ok(!!t.$('.welcome'), 'the welcome screen confirms the submission');
  await t.settle(60);
  const doneTables = clone(t.fake.tables);
  const doneAt = doneTables.pre_test_attempts[0];
  eq(doneAt.status, 'completed', 'the pre-test is completed only after the successful submit');
  ok(!!doneAt.completed_at, 'the completion timestamp is stored');
  eq(doneAt.draft && Object.keys(doneAt.draft).length, 0, 'the draft is cleared on completion');
  eq(doneAt.user_id, STUDENT.id, 'the completion belongs to the authenticated user');
  ok(doneAt.student_name === 'ರಮೇಶ್ ಎಂ', 'the name is stored with the completion');
  ok(doneAt.account_email === STUDENT.email, 'the account email is stored with the completion');
  eq(doneTables.participant_registrations.length, 1, 'the registration record is written once');
  eq(JSON.parse(JSON.stringify(doneTables.participant_registrations[0].pre_assessment)).length, 10, 'the ten answers are stored with the registration');
  t.dom.window.close();

  console.log('\nG. Completed student logs out and back in (scenario 6)');
  t = await bootStudent(doneTables);
  await t.waitFor(() => t.$('.app-shell'), 6000);
  ok(!t.$('.reg-page'), 'the completed student is not asked again');
  ok(!!t.$('.app-shell'), 'the portal opens straight away');
  ok(t.$('.app-shell').textContent.indexOf('ನಮಸ್ಕಾರ') > -1, 'and greets the participant');
  eq(t.fake.calls.rpc.filter(c => c.name === 'start_pre_test').length, 0, 'no new attempt is created');
  t.dom.window.close();

  const completedWithDraft = clone(doneTables);
  completedWithDraft.pre_test_attempts[0].draft = { answers: { pq1: 'a' } };
  t = await bootStudent(completedWithDraft);
  await t.waitFor(() => t.$('.app-shell'), 6000);
  ok(!t.$('.reg-page'), 'a leftover draft cannot reopen a completed pre-test');
  t.dom.window.close();

  console.log('\nH. Another student\'s record is not used (scenario 8)');
  const mixed = dataFor({
    profiles: [clone(STUDENT), clone(OTHER)],
    pre_test_attempts: [{
      id: 'pt-other', user_id: OTHER.id, training_id: TRAINING.id, status: 'completed',
      student_name: 'ಸುಜಾತಾ ಕೆ', account_email: OTHER.email,
      started_at: '2026-11-02T09:00:00Z', completed_at: '2026-11-02T09:30:00Z',
      attempts: 1, draft: {}, updated_at: '2026-11-02T09:30:00Z'
    }]
  });
  t = await bootStudent(mixed);
  ok(!!t.$('.reg-page'), 'somebody else\'s completed pre-test does not unlock this account');
  ok(t.fake.tables.pre_test_attempts.filter(a => a.user_id === STUDENT.id)[0].status === 'in_progress',
     'the attempt it creates belongs to this student');
  t.dom.window.close();

  const selfCompleted = dataFor({
    profiles: [clone(STUDENT), clone(OTHER)],
    pre_test_attempts: [{
      id: 'pt-mine', user_id: STUDENT.id, training_id: TRAINING.id, status: 'completed',
      student_name: 'ರಮೇಶ್ ಎಂ', account_email: STUDENT.email,
      started_at: '2026-11-02T09:00:00Z', completed_at: '2026-11-02T09:30:00Z',
      attempts: 1, draft: {}, updated_at: '2026-11-02T09:30:00Z'
    }]
  });
  t = await bootStudent(selfCompleted);
  await t.waitFor(() => t.$('.app-shell'), 6000);
  ok(!t.$('.reg-page'), 'my own completion is honoured');
  t.dom.window.close();

  console.log('\nI. Restarting an unfinished attempt');
  t = await bootStudent(resumed);
  const restartBtn = t.$('[data-action="reg-restart"]');
  ok(!!restartBtn, 'a resumed attempt offers a restart');
  t.click(restartBtn);
  await t.settle(40);
  ok(!!t.$('[data-action="confirm-yes"]'), 'restarting asks for confirmation');
  t.click(t.$('[data-action="confirm-yes"]'));
  await t.settle(120);
  const restartCall = t.fake.calls.rpc.filter(c => c.name === 'start_pre_test').pop();
  eq(restartCall.args.p_restart, true, 'the restart is recorded by the database');
  eq(t.fake.tables.pre_test_attempts[0].attempts, 2, 'the attempt counter goes up');
  eq(t.fake.tables.pre_test_attempts[0].status, 'in_progress', 'a restart never marks the paper completed');
  ok(!!t.$('.q-block') && !t.$('[data-preq="pq1"]').checked, 'the answers are cleared');
  t.dom.window.close();

  console.log('\nJ. The Vice Principal');
  const adminData = dataFor({
    profiles: [clone(ADMIN), clone(STUDENT), clone(OTHER)],
    participant_registrations: [clone(REG_ROW)],
    pre_test_attempts: [
      { id: 'pt-1', user_id: STUDENT.id, training_id: TRAINING.id, status: 'completed',
        student_name: 'ರಮೇಶ್ ಎಂ', account_email: STUDENT.email,
        started_at: '2026-11-02T09:00:00Z', completed_at: '2026-11-02T09:30:00Z',
        attempts: 1, draft: {}, updated_at: '2026-11-02T09:30:00Z' },
      { id: 'pt-2', user_id: OTHER.id, training_id: TRAINING.id, status: 'in_progress',
        student_name: 'ಸುಜಾತಾ ಕೆ', account_email: OTHER.email,
        started_at: '2026-11-03T09:00:00Z', completed_at: null,
        attempts: 1, draft: { page: 1 }, updated_at: '2026-11-03T09:20:00Z' }
    ]
  });
  t = await boot(adminData, { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="registrations"]'));
  await t.settle(40);
  const section = t.$('.app-shell').textContent;
  ok(section.indexOf('ಪೂರ್ವ ಪರೀಕ್ಷೆ') > -1, 'the registrations table shows the pre-test state');
  ok(section.indexOf('ಪೂರ್ಣಗೊಂಡಿದೆ') > -1, 'a completed paper is shown as completed');
  ok(section.indexOf('ಆರಂಭಿಸಿ ಪೂರ್ಣಗೊಳಿಸದ ಪೂರ್ವ ಪರೀಕ್ಷೆಗಳು') > -1, 'open attempts are listed for the office');
  ok(section.indexOf('ಸುಜಾತಾ ಕೆ') > -1, 'with the participant who has not finished');

  t.click(t.$('[data-action="reg-view"]'));
  await t.settle(40);
  const modal = t.$('.modal-overlay');
  ok(!!modal, 'the registration detail opens');
  ok(modal.textContent.indexOf('ಪೂರ್ವ ಪರೀಕ್ಷೆಯ ಸ್ಥಿತಿ') > -1, 'the modal shows the pre-test state');
  const resetBtn = t.$('[data-action="reg-reset-pretest"]');
  ok(!!resetBtn, 'the Vice Principal can reopen the paper');
  t.click(resetBtn);
  await t.settle(40);
  t.click(t.$('[data-action="confirm-yes"]'));
  await t.settle(150);
  const resetCall = t.fake.calls.rpc.filter(c => c.name === 'admin_reset_pre_test')[0];
  ok(!!resetCall, 'the reset goes through the admin RPC');
  eq(resetCall.args.p_user_id, STUDENT.id, 'the reset targets the participant');
  eq(resetCall.args.p_training_id, TRAINING.id, 'the reset targets the training');
  eq(t.fake.tables.pre_test_attempts[0].status, 'in_progress', 'after a reset the paper counts as unfinished');
  t.dom.window.close();

  t = await bootStudent(clone(t.fake.tables));
  ok(!!t.$('.reg-page'), 'the participant can take the pre-test again after a reset');
  t.dom.window.close();

  t = await boot(adminData, { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="settings"]'));
  await t.settle(30);
  ok(t.$('.app-shell').textContent.indexOf('ಪೂರ್ವ ಪರೀಕ್ಷೆಯ ಸ್ಥಿತಿ') > -1, 'settings reports the pre-test table');
  t.dom.window.close();

  console.log('\nK. Degraded and untouched behaviour');
  t = await bootStudent(dataFor({ participant_registrations: [clone(REG_ROW)] }), { failTables: ['pre_test_attempts'] });
  await t.waitFor(() => t.$('.app-shell') || t.$('.reg-page'), 6000);
  ok(!t.$('.reg-page'), 'without the state migration the old registration rule still applies');
  t.dom.window.close();

  t = await bootStudent(dataFor());
  const stems = t.$$('.q-block .q-text').length;
  ok(stems === 0, 'page 1 carries no questions');
  fillPage1(t);
  t.click(t.$('[data-action="reg-next"]'));
  await t.settle(40);
  eq(t.$$('.q-block').length, 10, 'the pre-test still has ten questions');
  eq(t.$$('[data-preq]').length, 40, 'four options each');
  ok(t.$('.reg-page').textContent.indexOf('ಕೆಸಿಎಸ್\u200cಆರ್\u200c ಯಾವ ನಿಯಮದಲ್ಲಿ ಹೇಳಲಾಗಿದೆ?') > -1, 'the question text is unchanged');
  ok(!/ಉತ್ತರ\s*ಕೀ/.test(t.$('.reg-page').innerHTML), 'no answer key is exposed');
  t.dom.window.close();

  done();
})().catch(err => {
  console.error('\nTEST CRASH', (err && err.stack) || err);
  process.exit(1);
});
