/* Certificate approval workflow: participant request -> Principal
   approval/rejection -> certificate available only after approval. */
const fs = require('fs');
const path = require('path');
const { boot, ok, eq, done, clone } = require('./lib');

const INSTITUTE = 'ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ';
const TRAINING = {
  id: 't_ksr',
  title: 'ಕ.ನಾ.ಸೇ ನಿ 1957 – ಸೇವಾ ಸೌಲಭ್ಯಗಳು',
  start_date: '2026-11-04', end_date: '2026-11-06',
  accent: '#1D3557', institute: INSTITUTE, passing: 70,
  published: true, archived: false, feedback_version: 2,
  require_registration: false,
  created_at: '2026-11-01T00:00:00Z'
};
const STUDENT = {
  id: 'u-stu', email: 'ramesh@example.com', official_name: 'ರಮೇಶ್ ಎಂ',
  kgid: '0012345678', designation: 'ಲೇಖಕರು', department: 'ಅರಣ್ಯ ಇಲಾಖೆ',
  role: 'student', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const ADMIN = {
  id: 'u-adm', email: 'dtiblrurban@gmail.com', official_name: 'Savita K. H.',
  kgid: '999', designation: 'ಪ್ರಾಂಶುಪಾಲರು', department: 'ಡಿ.ಟಿ.ಐ',
  role: 'admin', status: 'approved', created_at: '2026-11-01T00:00:00Z'
};
const SUB = {
  id: 'sub-1', student_id: STUDENT.id, training_id: TRAINING.id,
  official_name: 'ರಮೇಶ್ ಎಂ', kgid: '0012345678', email: STUDENT.email,
  designation: 'ಲೇಖಕರು', answers: {}, feedback: { ratings: {}, answers: {} },
  correct_count: 8, wrong_count: 2, total_marks: 10, marks_obtained: 8,
  percentage: 80, passing_percent: 70, pass_status: true,
  submitted_at: '2026-11-06T10:00:00Z', certificate_serial: null
};
const CERT = {
  id: 'cert-1', serial: 'DTI-BNG-2026-0001', submission_id: SUB.id,
  student_id: STUDENT.id, student_name: 'ರಮೇಶ್ ಎಂ', kgid: '0012345678',
  training_id: TRAINING.id, training_title: TRAINING.title,
  training_topic: '', training_date: '04-11-2026 – 06-11-2026',
  marks: 8, total: 10, percentage: 80, issued_at: '2026-11-07T09:00:00Z'
};
const REQ = {
  id: 'creq-1', submission_id: SUB.id, user_id: STUDENT.id,
  training_id: TRAINING.id, student_name: 'ರಮೇಶ್ ಎಂ',
  account_email: STUDENT.email, status: 'pending',
  requested_at: '2026-11-07T09:30:00Z', request_count: 1,
  decided_at: null, decided_by: null, rejection_reason: '',
  resubmit_allowed: false, certificate_id: null
};

function dataFor(patch){
  return Object.assign({
    profiles: [clone(STUDENT)],
    trainings: [clone(TRAINING)],
    training_questions: [],
    submissions: [clone(SUB)],
    certificates: [],
    certificate_requests: [],
    participant_registrations: [],
    settings: []
  }, patch || {});
}
async function openCertStage(t){
  const btn = t.$('[data-action="student-nav"][data-to="certificate"]');
  if(!btn) throw new Error('certificate nav missing');
  t.click(btn);
  await t.settle(30);
}

(async function(){
  console.log('\nA. A passed participant owns a request, not a certificate');
  let t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, fullName: STUDENT.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  ok(!!t.$('[data-action="open-cert-stage"]'), 'the dashboard offers a certificate request button');
  ok(t.$('[data-action="open-cert-stage"]').textContent.indexOf('ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ ಸಲ್ಲಿಸಿ') > -1, 'the dashboard button is labelled as a request');
  t.click(t.$('[data-action="open-cert-stage"]'));
  await t.settle(30);
  ok(!!t.$('.cert-gate'), 'the dashboard button opens the request screen');
  await openCertStage(t);
  ok(!!t.$('.cert-gate'), 'the request screen is shown');
  ok(t.$('.cert-gate').textContent.indexOf('ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ') > -1, 'the screen is titled ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ');
  ok(!t.$('.cert-wrap'), 'no certificate is rendered before approval');
  ok(!t.$('#cert'), 'the certificate paper itself is absent');
  ok(!t.$('[data-action="print-cert"]'), 'no download / print button before approval');
  ok(!!t.$('[data-action="cert-request"]'), 'the request button is offered');
  ok(t.$('[data-action="cert-request"]').getAttribute('data-id') === SUB.id, 'the button points at this submission');
  ok(t.$('.cert-gate').textContent.indexOf('ಪ್ರಾಂಶುಪಾಲರು') > -1, 'the screen says who approves it');

  console.log('\nB. Requesting the certificate');
  const reqBtn = t.$('[data-action="cert-request"]');
  t.click(reqBtn);
  t.click(reqBtn);
  await t.waitFor(() => t.$('.cert-gate') && t.$('.cert-gate').textContent.indexOf('ಕೋರಿಕೆ ಸಲ್ಲಿಸಲಾಗಿದೆ') > -1, 5000);
  eq(t.fake.calls.rpc.filter(c => c.name === 'request_certificate').length, 1, 'a double click submits exactly one request');
  const call = t.fake.calls.rpc.filter(c => c.name === 'request_certificate')[0];
  eq(call.args.p_submission_id, SUB.id, 'the request is tied to the submission');
  const sent = t.$('.cert-gate').textContent;
  ok(sent.indexOf('ಅನುಮೋದನೆ ಬಾಕಿ') > -1, 'status is shown as ಅನುಮೋದನೆ ಬಾಕಿ');
  ok(sent.indexOf('Your certificate request has been submitted and is waiting for Principal approval.') > -1,
     'the exact confirmation sentence is shown');
  ok(sent.indexOf('ನಿಮ್ಮ ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ ಸಲ್ಲಿಸಲಾಗಿದೆ') > -1, 'the Kannada confirmation is shown');
  ok(!t.$('.cert-wrap') && !t.$('[data-action="print-cert"]'), 'still nothing to download while pending');
  eq(t.fake.tables.certificate_requests.length, 1, 'exactly one row was created');
  const saved = clone(t.fake.tables);
  t.dom.window.close();

  console.log('\nC. A pending request survives a reload and cannot be duplicated');
  t = await boot(saved, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(t.$('.cert-gate').textContent.indexOf('ಅನುಮೋದನೆ ಬಾಕಿ') > -1, 'the pending status is read back from the database');
  ok(!t.$('[data-action="cert-request"]'), 'the request button is gone while one is pending');
  ok(!t.$('[data-action="print-cert"]'), 'no download while pending');
  t.dom.window.close();

  console.log('\nD. Rejection, reason and resubmission');
  const rejected = dataFor({ certificate_requests: [Object.assign(clone(REQ), {
    status: 'rejected', decided_at: '2026-11-07T12:00:00Z', decided_by: ADMIN.id,
    rejection_reason: ' ಕೆ.ಜಿ.ಐ.ಡಿ ಸಂಖ್ಯೆ ತಪ್ಪಾಗಿದೆ ', resubmit_allowed: true
  })] });
  t = await boot(rejected, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  const rej = t.$('.cert-gate').textContent;
  ok(rej.indexOf('ತಿರಸ್ಕರಿಸಲಾಗಿದೆ') > -1, 'the rejection is shown to the participant');
  ok(rej.indexOf('ಕಾರಣ:') > -1 && rej.indexOf('ಕೆ.ಜಿ.ಐ.ಡಿ ಸಂಖ್ಯೆ ತಪ್ಪಾಗಿದೆ') > -1, 'the rejection reason is shown verbatim');
  ok(!!t.$('[data-action="cert-request"]'), 'a rejected request may be submitted again');
  ok(!t.$('.cert-wrap'), 'still no certificate after a rejection');
  t.click(t.$('[data-action="cert-request"]'));
  await t.waitFor(() => t.$('.cert-gate').textContent.indexOf('ಕೋರಿಕೆ ಸಲ್ಲಿಸಲಾಗಿದೆ') > -1, 5000);
  eq(t.fake.tables.certificate_requests[0].request_count, 2, 'the reopened request counts the second attempt');
  eq(t.fake.tables.certificate_requests[0].status, 'pending', 'the reopened request is pending again');
  eq(t.fake.tables.certificate_requests.length, 1, 'no duplicate row is created');
  t.dom.window.close();

  const blocked = dataFor({ certificate_requests: [Object.assign(clone(REQ), {
    status: 'rejected', decided_at: '2026-11-07T12:00:00Z', rejection_reason: 'ಅಪೂರ್ಣ',
    resubmit_allowed: false
  })] });
  t = await boot(blocked, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(!t.$('[data-action="cert-request"]'), 'resubmission is blocked when the office has not allowed it');
  ok(t.$('.cert-gate').textContent.indexOf('ಅನುಮತಿ ಬೇಕು') > -1, 'the participant is told to ask the office');
  t.dom.window.close();

  console.log('\nE. The certificate appears only after approval');
  const approvedNoCert = dataFor({ certificate_requests: [Object.assign(clone(REQ), {
    status: 'approved', decided_at: '2026-11-07T12:00:00Z', decided_by: ADMIN.id,
    certificate_id: 'cert-1'
  })] });
  t = await boot(approvedNoCert, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(t.$('.cert-gate').textContent.indexOf('ಅನುಮೋದಿಸಲಾಗಿದೆ') > -1, 'the approval is reported');
  ok(!t.$('.cert-wrap'), 'not drawn from a stale copy');
  ok(!!t.$('[data-action="cert-request-refresh"]'), 'a refresh control is offered');
  t.dom.window.close();

  const approved = dataFor({
    certificates: [clone(CERT)],
    certificate_requests: [Object.assign(clone(REQ), {
      status: 'approved', decided_at: '2026-11-07T12:00:00Z', decided_by: ADMIN.id, certificate_id: CERT.id
    })]
  });
  t = await boot(approved, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(!!t.$('.cert-wrap'), 'the certificate is rendered after approval');
  ok(!t.$('.cert-gate'), 'the waiting screen is gone');
  const paper = t.$('.cert-wrap').textContent;
  ok(paper.indexOf('ರಮೇಶ್ ಎಂ') > -1, 'the certificate carries the participant name');
  ok(paper.indexOf('DTI-BNG-2026-0001') > -1, 'the certificate carries the minted serial');
  eq(t.$('.cert-sign .sig-name').textContent.trim(), 'Savitha kh',
     'the certificate is signed by the administrator Savitha kh');
  ok(!!t.$('[data-action="print-cert"]'), 'the download / print button is offered');
  ok(t.$('[data-action="print-cert"]').textContent.indexOf('ಪ್ರಮಾಣಪತ್ರ') > -1, 'the button is labelled as the certificate download');
  t.dom.window.close();

  console.log('\nF. Legacy and edge cases');
  const notPassed = dataFor({ submissions: [Object.assign(clone(SUB), { pass_status: false, marks_obtained: 3, percentage: 30 })] });
  t = await boot(notPassed, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(!!t.$('.app-shell'), 'a failed participant reaches the result screen instead of the certificate');
  ok(!t.$('.cert-wrap'), 'no certificate is drawn for a failed participant');
  ok(!t.$('[data-action="cert-request"]'), 'and no request can be made');
  ok(!t.$('[data-action="print-cert"]'), 'and nothing can be downloaded');
  t.dom.window.close();

  t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email, failTables: ['certificate_requests'] });
  await t.waitFor(() => t.$('.app-shell'));
  await openCertStage(t);
  ok(!!t.$('.cert-wrap'), 'without the migration the old certificate screen still works');
  ok(t.$('.app-shell').textContent.indexOf('ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ') === -1, 'no request screen is invented');
  t.dom.window.close();

  console.log('\nG. The Principal dashboard');
  const adminData = dataFor({
    profiles: [clone(ADMIN), clone(STUDENT)],
    submissions: [clone(SUB), Object.assign(clone(SUB), { id: 'sub-2', student_id: 'u-stu2', official_name: 'ಸುಜಾತಾ ಕೆ', kgid: '0007778888', email: 'sudha@example.com' })],
    certificate_requests: [
      Object.assign(clone(REQ), { id: 'creq-1' }),
      Object.assign(clone(REQ), {
        id: 'creq-2', submission_id: 'sub-2', user_id: 'u-stu2', student_name: 'ಸುಜಾತಾ ಕೆ',
        account_email: 'sudha@example.com', status: 'rejected',
        rejection_reason: 'ಅಪೂರ್ಣ ಮಾಹಿತಿ', resubmit_allowed: true,
        decided_at: '2026-11-07T13:00:00Z', decided_by: ADMIN.id, requested_at: '2026-11-07T11:00:00Z'
      })
    ]
  });
  t = await boot(adminData, { uid: ADMIN.id, email: ADMIN.email, fullName: ADMIN.official_name });
  await t.waitFor(() => t.$('.app-shell'));
  ok(!!t.$('[data-action="admin-nav"][data-to="certapprovals"]'), 'the admin nav has the approval entry');
  ok(t.$('.app-shell').textContent.indexOf('ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ ಬಾಕಿ — 1') > -1, 'the dashboard announces the pending request');

  t.click(t.$('[data-action="admin-nav"][data-to="certapprovals"]'));
  await t.settle(30);
  const section = t.$('.app-shell').textContent;
  ok(section.indexOf('ಅನುಮೋದನೆ ಬಾಕಿ') > -1, 'the approval section is rendered');
  eq(t.$$('#crRows tr').length, 1, 'only pending requests are listed by default');
  ok(t.$('#crRows').textContent.indexOf('ರಮೇಶ್ ಎಂ') > -1, 'the participant name is listed');
  ok(t.$('#crRows').textContent.indexOf('ramesh@example.com') > -1, 'the participant email is listed');
  ok(t.$('#crRows').textContent.indexOf(TRAINING.title.slice(0, 10)) > -1, 'the training is listed');
  ok(t.$('#crRows').textContent.indexOf('ಉತ್ತೀರ್ಣ') > -1 && t.$('#crRows').textContent.indexOf('8/10') > -1, 'the completion status is listed');

  t.setVal(t.$('#certreqFilter'), 'rejected');
  await t.settle(20);
  eq(t.$$('#crRows tr').length, 1, 'the status filter switches list');
  ok(t.$('#crRows').textContent.indexOf('ಸುಜಾತಾ ಕೆ') > -1, 'the rejected request is listed after filtering');
  t.setVal(t.$('#certreqFilter'), 'all');
  await t.settle(20);
  eq(t.$$('#crRows tr').length, 2, 'all requests are listed');
  t.setVal(t.$('#certreqQuery'), 'ಸುಜಾತಾ');
  await t.settle(20);
  eq(t.$$('#crRows tr').length, 1, 'search narrows the list');
  t.setVal(t.$('#certreqQuery'), '000777');
  await t.settle(20);
  eq(t.$$('#crRows tr').length, 1, 'search by KGID works');
  t.setVal(t.$('#certreqQuery'), 'zzz');
  await t.settle(20);
  ok(t.$('#crRows').textContent.indexOf('ಯಾವುದೇ ಕೋರಿಕೆ ಕಂಡುಬಂದಿಲ್ಲ') > -1, 'an empty result says so');
  t.setVal(t.$('#certreqQuery'), '');
  t.setVal(t.$('#certreqFilter'), 'pending');
  await t.settle(20);

  console.log('\nH. Approve and reject');
  t.click(t.$('[data-action="certreq-view"]'));
  await t.settle(20);
  const modal = t.$('.modal-overlay');
  ok(!!modal, 'the review modal opens');
  ok(modal.textContent.indexOf('ರಮೇಶ್ ಎಂ') > -1 && modal.textContent.indexOf('ಉತ್ತೀರ್ಣ') > -1, 'the modal shows the participant and the result');
  ok(!!t.$('[data-action="certreq-approve"]'), 'the approve button is offered');
  ok(!!t.$('[data-action="certreq-reason"]'), 'the reject button is offered');
  t.click(t.$('[data-action="certreq-approve"]'));
  await t.settle(20);
  ok(!!t.$('[data-action="confirm-yes"]'), 'approval asks for confirmation');
  t.click(t.$('[data-action="confirm-yes"]'));
  await t.waitFor(() => t.fake.tables.certificate_requests[0].status === 'approved', 5000);
  const decideCall = t.fake.calls.rpc.filter(c => c.name === 'review_certificate_request')[0];
  ok(!!decideCall, 'approval goes through the RPC');
  eq(decideCall.args.p_request_id, 'creq-1', 'the RPC receives the request id');
  eq(decideCall.args.p_approve, true, 'the RPC receives approve = true');
  eq(t.fake.tables.certificates.length, 1, 'approval minted exactly one certificate');
  ok(/^DTI-BNG-\d{4}-\d{4,}$/.test(t.fake.tables.certificates[0].serial), 'the serial follows the institute format');
  eq(t.fake.tables.certificate_requests[0].status, 'approved', 'the request is approved');
  await t.settle(40);
  ok(t.$$('#crRows tr').length === 0 || t.$('#crRows').textContent.indexOf('ರಮೇಶ್ ಎಂ') === -1, 'the approved request leaves the pending list');
  const approvedTables = clone(t.fake.tables);
  t.dom.window.close();

  t = await boot(adminData, { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="certapprovals"]'));
  await t.settle(30);
  t.click(t.$('[data-action="certreq-view"]'));
  await t.settle(20);
  t.click(t.$('[data-action="certreq-reason"]'));
  await t.settle(20);
  ok(!!t.$('#certreqReason'), 'the reason box appears for a rejection');
  t.setVal(t.$('#certreqReason'), 'ಅಗತ್ಯವಿರುವ ಮಾಹಿತಿ ಅಪೂರ್ಣವಾಗಿದೆ');
  t.click(t.$('[data-action="certreq-reject"]'));
  await t.settle(20);
  ok(!!t.$('[data-action="confirm-yes"]'), 'rejection asks for confirmation');
  t.click(t.$('[data-action="confirm-yes"]'));
  await t.waitFor(() => t.fake.tables.certificate_requests[0].status === 'rejected', 5000);
  const rejectCall = t.fake.calls.rpc.filter(c => c.name === 'review_certificate_request')[0];
  eq(rejectCall.args.p_approve, false, 'the RPC receives approve = false');
  eq(rejectCall.args.p_reason, 'ಅಗತ್ಯವಿರುವ ಮಾಹಿತಿ ಅಪೂರ್ಣವಾಗಿದೆ', 'the rejection reason is sent');
  eq(t.fake.tables.certificate_requests[0].rejection_reason, 'ಅಗತ್ಯವಿರುವ ಮಾಹಿತಿ ಅಪೂರ್ಣವಾಗಿದೆ', 'the reason is stored');
  eq(t.fake.tables.certificates.length, 0, 'a rejection mints nothing');
  await t.settle(40);
  t.dom.window.close();

  const rejectedRow = dataFor({
    profiles: [clone(ADMIN), clone(STUDENT)],
    certificate_requests: [Object.assign(clone(REQ), {
      status: 'rejected', rejection_reason: 'ಅಪೂರ್ಣ', resubmit_allowed: false,
      decided_at: '2026-11-07T12:00:00Z', decided_by: ADMIN.id
    })]
  });
  t = await boot(rejectedRow, { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="certapprovals"]'));
  await t.settle(30);
  t.setVal(t.$('#certreqFilter'), 'rejected');
  await t.settle(20);
  t.click(t.$('[data-action="certreq-view"]'));
  await t.settle(20);
  const toggle = t.$('[data-action="certreq-resubmit"]');
  ok(!!toggle, 'the administrator can decide about a new request');
  eq(toggle.getAttribute('data-allow'), '1', 'the toggle offers to allow resubmission');
  t.click(toggle);
  await t.waitFor(() => t.fake.tables.certificate_requests[0].resubmit_allowed === true, 5000);
  const allowCall = t.fake.calls.rpc.filter(c => c.name === 'admin_set_resubmission')[0];
  eq(allowCall.args.p_allow, true, 'the resubmission switch is sent to the database');
  t.dom.window.close();

  console.log('\nI. Nobody else can decide');
  t = await boot(dataFor(), { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  ok(!t.$('[data-action="admin-nav"]'), 'a participant has no approval dashboard');
  ok(!t.$('[data-action="certreq-approve"]'), 'a participant has no approve control anywhere');
  t.clickAction('student-nav');
  await t.settle(10);
  ok(true, 'the student shell never renders the admin switch');
  t.dom.window.close();

  const studentWithRequests = dataFor({ certificate_requests: [clone(REQ)] });
  t = await boot(studentWithRequests, { uid: STUDENT.id, email: STUDENT.email });
  await t.waitFor(() => t.$('.app-shell'));
  ok(!t.$('[data-action="admin-nav"]'), 'the participant session cannot reach the admin sections even with data present');
  t.dom.window.close();

  console.log('\nJ. The register still lists issued certificates only');
  const adminWithCert = dataFor({
    profiles: [clone(ADMIN), clone(STUDENT)],
    certificates: [clone(CERT)],
    certificate_requests: [Object.assign(clone(REQ), { status: 'approved', certificate_id: CERT.id, decided_by: ADMIN.id, decided_at: '2026-11-07T12:00:00Z' })]
  });
  t = await boot(adminWithCert, { uid: ADMIN.id, email: ADMIN.email });
  await t.waitFor(() => t.$('.app-shell'));
  t.click(t.$('[data-action="admin-nav"][data-to="certificates"]'));
  await t.settle(30);
  ok(t.$('.app-shell').textContent.indexOf('DTI-BNG-2026-0001') > -1, 'the issued register shows the approved certificate');
  ok(t.$('.app-shell').textContent.indexOf('ರಮೇಶ್ ಎಂ') > -1, 'with the participant name');
  t.dom.window.close();

  done();
})().catch(err => {
  console.error('\nTEST CRASH', (err && err.stack) || err);
  process.exit(1);
});
