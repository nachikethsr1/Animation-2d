/* Shared harness: loads Ksgdhvsjh.html in jsdom with a small in-memory
   Supabase stand-in, so the portal can be driven like a browser. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..', 'Ksgdhvsjh.html');

function clone(v){ return JSON.parse(JSON.stringify(v)); }

function strName(v){ return v === null || v === undefined ? '' : String(v); }

function makeFake(db, opts){
  const calls = { rpc: [], writes: [] };
  const tables = clone(db);
  const now = () => new Date().toISOString();
  const rpcError = (message, code) => ({ data: null, error: { message: message, code: code } });
  const isAdmin = () => (tables.profiles || []).some(function(p){
    return p.id === opts.uid && p.role === 'admin' && p.status === 'approved';
  });

  function builder(table){
    const q = {
      _t: table, _op: 'select', _f: [], _order: null, _single: false, _payload: null,
      select(){ if(q._op === 'select') return q; q._op = 'select'; return q; },
      insert(p){ q._op = 'insert'; q._payload = p; return q; },
      update(p){ q._op = 'update'; q._payload = p; return q; },
      upsert(p){ q._op = 'upsert'; q._payload = p; return q; },
      delete(){ q._op = 'delete'; return q; },
      eq(k, v){ q._f.push([k, v]); return q; },
      neq(k, v){ q._f.push([k, v, 'neq']); return q; },
      in(k, v){ q._f.push([k, v, 'in']); return q; },
      is(k, v){ q._f.push([k, v, 'is']); return q; },
      order(k, o){ q._order = [k, o && o.ascending === false ? -1 : 1]; return q; },
      limit(n){ q._limit = n; return q; },
      maybeSingle(){ q._single = true; return q; },
      single(){ q._single = true; return q; },
      then(onOk, onErr){
        return Promise.resolve().then(function(){
          if(opts.failTables && opts.failTables.indexOf(q._t) !== -1){
            throw { message: 'relation "' + q._t + '" does not exist', code: '42P01' };
          }
          return q._run();
        }).then(onOk, onErr);
      },
      catch(onErr){ return q.then(null, onErr); },
      _run(){
        const rows = tables[q._t] || (tables[q._t] = []);
        const match = function(r){
          return q._f.every(function(f){
            const k = f[0], v = f[1], m = f[2];
            if(m === 'in') return Array.isArray(v) && v.indexOf(r[k]) !== -1;
            if(m === 'neq') return r[k] !== v;
            if(m === 'is') return r[k] === v || (v === null && r[k] == null);
            return r[k] === v;
          });
        };
        if(q._op === 'select'){
          let out = rows.filter(match);
          if(q._order){
            const k = q._order[0], dir = q._order[1];
            out = out.slice().sort(function(a, b){
              return String(a[k] || '').localeCompare(String(b[k] || '')) * dir;
            });
          }
          if(q._limit) out = out.slice(0, q._limit);
          return { data: q._single ? (out[0] || null) : out, error: null };
        }
        if(q._op === 'insert'){
          const arr = Array.isArray(q._payload) ? q._payload : [q._payload];
          const made = arr.map(function(r, i){
            const row = Object.assign({ id: 'row-' + (rows.length + i + 1) }, r);
            rows.push(row);
            return row;
          });
          calls.writes.push({ table: q._t, op: 'insert', n: made.length });
          return { data: q._single ? made[0] : made, error: null };
        }
        if(q._op === 'upsert'){
          const arr = Array.isArray(q._payload) ? q._payload : [q._payload];
          arr.forEach(function(r){
            const i = rows.findIndex(function(x){ return x.id === r.id; });
            if(i >= 0) rows[i] = Object.assign({}, rows[i], r); else rows.push(Object.assign({}, r));
          });
          calls.writes.push({ table: q._t, op: 'upsert', n: arr.length });
          return { data: arr, error: null };
        }
        if(q._op === 'update'){
          const hit = rows.filter(match);
          hit.forEach(function(r){ Object.assign(r, q._payload); });
          calls.writes.push({ table: q._t, op: 'update', n: hit.length });
          return { data: hit, error: null };
        }
        if(q._op === 'delete'){
          tables[q._t] = rows.filter(function(r){ return !match(r); });
          return { data: [], error: null };
        }
        return { data: null, error: null };
      }
    };
    return q;
  }

  function rpc(name, args){
    calls.rpc.push({ name: name, args: clone(args === undefined ? null : args) });
    return {
      then(onOk, onErr){
        return Promise.resolve().then(function(){
          /* ---------------------------------------------------- assessment */
          if(name === 'submit_assessment'){
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            if(!t) return rpcError('training-not-found', 'P0002');
            const subs = tables.submissions || (tables.submissions = []);
            if(subs.some(function(x){ return x.student_id === opts.uid && x.training_id === args.p_training_id; })){
              return rpcError('already-submitted', '23505');
            }
            const questions = (tables.training_questions || []).filter(function(q){
              return q.training_id === args.p_training_id;
            });
            const answers = args.p_answers || {};
            const name = strName(args.p_official_name) || '';
            /* the stand-in key is "the first option is right" */
            let correct = 0;
            questions.forEach(function(q){ if(String(answers[q.id]) === '0') correct += 1; });
            const total = questions.length || 1;
            const pct = Math.round(correct * 100 / total);
            const passing = Number(t.passing) || 70;
            const row = {
              id: 'sub-' + (subs.length + 1), student_id: opts.uid,
              training_id: args.p_training_id, training_title: t.title,
              official_name: name, kgid: args.p_kgid || '', email: args.p_email || '',
              designation: (args.p_feedback && args.p_feedback.designation) || '',
              answers: answers,
              /* stored exactly as the RPC stores it: a jsonb blob */
              feedback: clone(args.p_feedback || { ratings:{}, answers:{} }),
              correct_count: correct, wrong_count: total - correct,
              total_marks: total, marks_obtained: correct, percentage: pct,
              passing_percent: passing, pass_status: pct >= passing,
              submitted_at: now(), certificate_serial: null
            };
            subs.push(row);
            return { data: {
              marks: correct, percentage: pct, passed: row.pass_status,
              correct_count: correct, total_marks: total, certificate_serial: null
            }, error: null };
          }

          /* ---------------------------------------------------- registration */
          if(name === 'submit_participant_registration'){
            const list = tables.participant_registrations || (tables.participant_registrations = []);
            const p = args.p_payload || {};
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            const existing = list.filter(function(r){
              return r.user_id === opts.uid && r.training_id === args.p_training_id;
            })[0];
            const stamp = now();
            const row = Object.assign({
              id: existing ? existing.id : 'reg-1',
              user_id: opts.uid,
              account_email: opts.email || '',
              training_id: args.p_training_id,
              training_title: t ? t.title : '',
              submitted_at: stamp,
              updated_at: stamp,
              attendance_date: p.attendance_date || null,
              service_join_date: p.service_join_date || null
            }, {
              participant_name: p.participant_name, designation: p.designation,
              designation_grade: p.designation_grade, qualification: p.qualification,
              gender: p.gender, caste_category: p.caste_category, department: p.department,
              mobile: p.mobile, personal_email: p.personal_email,
              attendance_time: p.attendance_time, kgid: p.kgid,
              appointment_type: p.appointment_type, office_address: p.office_address,
              office_phone: p.office_phone, office_email: p.office_email,
              previous_training: p.previous_training, pre_assessment: p.pre_assessment,
              pre_test_version: p.pre_test_version
            });
            if(existing) Object.assign(existing, row); else list.push(row);

            /* private.mark_pre_test_completed(): the RPC (and only the RPC)
               moves the attempt to completed */
            const pts = tables.pre_test_attempts || (tables.pre_test_attempts = []);
            const pt = pts.filter(function(x){
              return x.user_id === opts.uid && x.training_id === args.p_training_id;
            })[0];
            if(pt){
              Object.assign(pt, {
                status: 'completed', completed_at: stamp, draft: {},
                student_name: p.participant_name || pt.student_name,
                account_email: opts.email || pt.account_email,
                updated_at: stamp
              });
            }else{
              pts.push({
                id: 'pt-' + (pts.length + 1), user_id: opts.uid,
                training_id: args.p_training_id, status: 'completed',
                student_name: p.participant_name || '', account_email: opts.email || '',
                started_at: stamp, completed_at: stamp, attempts: 1, draft: {},
                created_at: stamp, updated_at: stamp
              });
            }

            return new Promise(function(res){
              setTimeout(function(){ res({ data: row, error: null }); }, 40);
            });
          }

          /* ------------------------------------------------ certificate request */
          if(name === 'request_certificate'){
            const list = tables.certificate_requests || (tables.certificate_requests = []);
            const sub = (tables.submissions || []).filter(function(x){
              return x.id === args.p_submission_id && x.student_id === opts.uid;
            })[0];
            if(!sub) return rpcError('submission-not-found', 'P0002');
            if(!sub.pass_status) return rpcError('not-passed', '22023');
            const ex = list.filter(function(r){ return r.submission_id === sub.id; })[0];
            if(ex){
              if(ex.status === 'pending') return rpcError('already-requested', '23505');
              if(ex.status === 'approved') return rpcError('already-approved', '23505');
              if(!ex.resubmit_allowed) return rpcError('resubmission-not-allowed', '42501');
              Object.assign(ex, {
                status: 'pending', requested_at: now(),
                request_count: (ex.request_count || 1) + 1,
                decided_at: null, decided_by: null, rejection_reason: '', resubmit_allowed: false
              });
              return { data: ex, error: null };
            }
            const row = {
              id: 'creq-' + (list.length + 1), submission_id: sub.id, user_id: opts.uid,
              training_id: sub.training_id, student_name: sub.official_name || '',
              account_email: opts.email || '', status: 'pending',
              requested_at: now(), request_count: 1,
              decided_at: null, decided_by: null, rejection_reason: '',
              resubmit_allowed: false, certificate_id: null
            };
            list.push(row);
            return { data: row, error: null };
          }
          if(name === 'review_certificate_request'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const req = (tables.certificate_requests || []).filter(function(r){
              return r.id === args.p_request_id;
            })[0];
            if(!req) return rpcError('request-not-found', 'P0002');
            if(req.status !== 'pending') return rpcError('request-already-decided', '55000');
            const stamp = now();
            if(!args.p_approve){
              Object.assign(req, {
                status: 'rejected', decided_at: stamp, decided_by: opts.uid,
                rejection_reason: String(args.p_reason || ''), resubmit_allowed: true
              });
              return { data: req, error: null };
            }
            const sub = (tables.submissions || []).filter(function(x){ return x.id === req.submission_id; })[0];
            if(!sub) return rpcError('submission-not-found', 'P0002');
            if(!sub.pass_status) return rpcError('not-passed', '22023');
            const certs = tables.certificates || (tables.certificates = []);
            let cert = certs.filter(function(c){ return c.submission_id === sub.id; })[0];
            if(!cert){
              const n = certs.length + 1;
              cert = {
                id: 'cert-' + n, serial: 'DTI-BNG-2026-' + String(1000 + n),
                submission_id: sub.id, student_id: sub.student_id,
                student_name: req.student_name || sub.official_name || '',
                kgid: sub.kgid || '', training_id: sub.training_id,
                training_title: (tables.trainings || []).filter(function(t){
                  return t.id === sub.training_id;
                }).map(function(t){ return t.title; })[0] || '',
                training_topic: '', training_date: '',
                marks: sub.marks_obtained || 0, total: sub.total_marks || 0,
                percentage: sub.percentage || 0, issued_at: stamp
              };
              certs.push(cert);
            }
            Object.assign(req, {
              status: 'approved', decided_at: stamp, decided_by: opts.uid,
              rejection_reason: '', resubmit_allowed: false, certificate_id: cert.id
            });
            return { data: req, error: null };
          }
          if(name === 'admin_set_resubmission'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const req = (tables.certificate_requests || []).filter(function(r){
              return r.id === args.p_request_id;
            })[0];
            if(!req) return rpcError('request-not-found', 'P0002');
            if(req.status !== 'rejected') return rpcError('request-not-rejected', '55000');
            req.resubmit_allowed = !!args.p_allow;
            return { data: req, error: null };
          }

          /* ------------------------------------------------ pre-test state */
          if(name === 'start_pre_test'){
            const list = tables.pre_test_attempts || (tables.pre_test_attempts = []);
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            if(!t) return rpcError('training-not-found', 'P0002');
            if(!t.published || t.archived) return rpcError('training-not-open', '42501');
            const prof = (tables.profiles || []).filter(function(p){ return p.id === opts.uid; })[0] || {};
            const row = list.filter(function(r){
              return r.user_id === opts.uid && r.training_id === args.p_training_id;
            })[0];
            if(row){
              if(row.status === 'completed') return { data: row, error: null };
              if(args.p_restart){
                Object.assign(row, {
                  status: 'in_progress', started_at: now(), completed_at: null,
                  draft: {}, attempts: (row.attempts || 1) + 1, updated_at: now()
                });
              }
              return { data: row, error: null };
            }
            const made = {
              id: 'pt-' + (list.length + 1), user_id: opts.uid,
              training_id: args.p_training_id, status: 'in_progress',
              student_name: prof.official_name || '', account_email: prof.email || '',
              started_at: now(), completed_at: null, attempts: 1, draft: {},
              created_at: now(), updated_at: now()
            };
            list.push(made);
            return { data: made, error: null };
          }
          if(name === 'save_pre_test_draft'){
            const list = tables.pre_test_attempts || (tables.pre_test_attempts = []);
            const body = args.p_draft || {};
            if(JSON.stringify(body).length > 32768) return rpcError('draft-too-large', '22023');
            let row = list.filter(function(r){
              return r.user_id === opts.uid && r.training_id === args.p_training_id;
            })[0];
            if(!row){
              row = {
                id: 'pt-' + (list.length + 1), user_id: opts.uid,
                training_id: args.p_training_id, status: 'in_progress',
                student_name: '', account_email: '', started_at: now(),
                completed_at: null, attempts: 1, draft: body,
                created_at: now(), updated_at: now()
              };
              list.push(row);
              return { data: { saved: true, status: 'in_progress' }, error: null };
            }
            if(row.status === 'completed') return { data: { saved: false, status: 'completed' }, error: null };
            row.draft = body;
            row.updated_at = now();
            return { data: { saved: true, status: row.status }, error: null };
          }
          if(name === 'admin_reset_pre_test'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const row = (tables.pre_test_attempts || []).filter(function(r){
              return r.user_id === args.p_user_id && r.training_id === args.p_training_id;
            })[0];
            if(!row) return rpcError('pre-test-not-found', 'P0002');
            Object.assign(row, {
              status: 'in_progress', started_at: now(), completed_at: null,
              draft: {}, attempts: (row.attempts || 1) + 1, updated_at: now()
            });
            return { data: row, error: null };
          }

          /* ------------------------------- admin post-test analysis (admin only) */
          if(name === 'admin_post_test_analysis'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            if(!t) return rpcError('training-not-found', '23503');
            const subs = (tables.submissions || []).filter(function(x){ return x.training_id === args.p_training_id; });
            const qs = (tables.training_questions || [])
              .filter(function(q){ return q.training_id === args.p_training_id; })
              .sort(function(a, b){ return a.position - b.position; });
            const keyRow = (tables.answer_keys || []).filter(function(k){ return k.training_id === args.p_training_id; })[0];
            const key = (keyRow && keyRow.answer_key) || {};
            const questions = qs.map(function(q){
              const options = q.options || [];
              const counts = options.map(function(o, oi){
                return subs.filter(function(s){ return String((s.answers || {})[q.id]) === String(oi); }).length;
              });
              const correct = key[q.id] === undefined || key[q.id] === null ? null : Number(key[q.id]);
              return {
                id: q.id, position: q.position, text: q.text, options: options, marks: q.marks || 1,
                correct: correct,
                answered: counts.reduce(function(a, b){ return a + b; }, 0),
                counts: counts,
                correctCount: correct === null ? 0 : (counts[correct] || 0)
              };
            });
            return { data: { training_id: args.p_training_id, submissions: subs.length, questions: questions }, error: null };
          }

          return rpcError('unknown-rpc:' + name);
        }).then(onOk, onErr);
      },
      catch(onErr){ return this.then(null, onErr); }
    };
  }

  const client = {
    from: builder,
    rpc: rpc,
    storage: {
      from(){
        return {
          download(){ return Promise.resolve({ data: null, error: null }); },
          upload(){ return Promise.resolve({ data: null, error: null }); },
          list(){ return Promise.resolve({ data: [], error: null }); },
          getPublicUrl(){ return { data: { publicUrl: '' } }; },
          remove(){ return Promise.resolve({ data: null, error: null }); }
        };
      }
    },
    auth: {
      onAuthStateChange(){ return { data: { subscription: { unsubscribe(){} } } }; },
      getSession(){
        return Promise.resolve({
          data: { session: { user: { id: opts.uid, email: opts.email, user_metadata: { full_name: opts.fullName } } } },
          error: null
        });
      },
      getUser(){ return Promise.resolve({ data: { user: { id: opts.uid, email: opts.email } }, error: null }); },
      signInWithOAuth(){ return Promise.resolve({ data: {}, error: null }); },
      signOut(){ return Promise.resolve({ error: null }); }
    }
  };
  return { client: client, tables: tables, calls: calls };
}

async function boot(data, opts){
  opts = opts || {};
  const fake = makeFake(data, opts);
  const captured = {};
  const dom = new JSDOM(fs.readFileSync(APP, 'utf8'), {
    url: 'https://portal.test/app',
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window){
      window.supabase = { createClient(){ return fake.client; } };
      window.TextEncoder = TextEncoder;
      window.TextDecoder = TextDecoder;
      window.scrollTo = function(){};
      window.matchMedia = function(){
        return { matches: false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){} };
      };
      window.URL.createObjectURL = function(blob){ captured.blob = blob; return 'blob:dti-test'; };
      window.URL.revokeObjectURL = function(){};
      window.HTMLAnchorElement.prototype.click = function(){};
      window.print = function(){};
      class TestBlob {
        constructor(parts, o){
          this.parts = parts || [];
          this.type = (o && o.type) || '';
          this.size = this.parts.reduce(function(n, p){ return n + (p && p.length ? p.length : 0); }, 0);
        }
        arrayBuffer(){
          const bufs = this.parts.map(function(p){
            if(p == null) return Buffer.alloc(0);
            if(typeof p === 'string') return Buffer.from(p);
            if(Buffer.isBuffer(p)) return p;
            if(typeof p === 'object' && typeof p.length === 'number') return Buffer.from(p);
            return Buffer.from(String(p));
          });
          const b = Buffer.concat(bufs);
          return Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
        }
      }
      window.Blob = TestBlob;
    }
  });
  const win = dom.window;
  const doc = win.document;
  const wait = ms => new Promise(r => setTimeout(r, ms));

  async function settle(extra){ await wait(extra || 40); await wait(extra || 40); }
  async function waitFor(fn, timeout){
    const limit = Date.now() + (timeout || 4000);
    for(;;){
      let v = null;
      try{ v = fn(); }catch(e){ v = null; }
      if(v) return v;
      if(Date.now() > limit) throw new Error('waitFor timeout');
      await wait(25);
    }
  }
  const $ = sel => doc.querySelector(sel);
  const $$ = sel => Array.from(doc.querySelectorAll(sel));
  function click(el){
    if(!el) throw new Error('click: element missing');
    el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  }
  function clickAction(action){
    const el = doc.querySelector('[data-action="' + action + '"]');
    if(!el) throw new Error('action missing: ' + action);
    click(el);
  }
  function setVal(el, value){
    el.value = value;
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
  }
  function pickRadio(selector){
    const el = doc.querySelector(selector);
    if(!el) throw new Error('radio missing: ' + selector);
    el.click();
  }
  return { dom, window: win, document: doc, fake, captured,
    wait, settle, waitFor, $, $$, click, clickAction, setVal, pickRadio };
}

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, detail){
  if(cond){ pass++; console.log('  PASS  ' + label); }
  else {
    fail++;
    failures.push(label + (detail ? ' :: ' + detail : ''));
    console.log('  FAIL  ' + label + (detail ? '  [' + detail + ']' : ''));
  }
}
function eq(a, b, label){
  ok(String(a) === String(b), label, 'got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b));
}
function done(){
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  if(fail){ failures.forEach(function(f){ console.log(' - ' + f); }); process.exit(1); }
}

module.exports = { boot, ok, eq, done, clone, APP };
