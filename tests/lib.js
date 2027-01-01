/* Shared harness: loads Ksgdhvsjh.html in jsdom with a small in-memory
   Supabase stand-in, so the portal can be driven like a browser. */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const APP = path.join(__dirname, '..', 'Ksgdhvsjh.html');

function clone(v){ return JSON.parse(JSON.stringify(v)); }

function strName(v){ return v === null || v === undefined ? '' : String(v); }

/* The papers migration gives every question row a (kind, version) and a
   training_papers row that decides which version is live. Fixtures written
   before that only carry plain question rows, so they are normalised here:
   post-test version 1, published — exactly what the migration backfills. */
function normalisePapers(tables){
  const rows = tables.training_questions || [];
  rows.forEach(function(q){
    if(q.kind === undefined) q.kind = 'post';
    if(q.version === undefined) q.version = Number(q.version || 1) || 1;
  });
  const papers = tables.training_papers || (tables.training_papers = []);
  const has = function(tid, kind, version){
    return papers.some(function(p){
      return p.training_id === tid && p.kind === kind && Number(p.version) === Number(version);
    });
  };
  rows.forEach(function(q){
    if(has(q.training_id, q.kind, q.version)) return;
    papers.push({
      training_id: q.training_id, kind: q.kind, version: Number(q.version),
      status: 'published', note: '', created_at: '2026-11-01T00:00:00Z',
      published_at: '2026-11-01T00:00:00Z'
    });
  });
  return tables;
}

function makeFake(db, opts){
  const calls = { rpc: [], writes: [] };
  const tables = normalisePapers(clone(db));
  const now = () => new Date().toISOString();
  const rpcError = (message, code) => ({ data: null, error: { message: message, code: code } });
  const isAdmin = () => (tables.profiles || []).some(function(p){
    return p.id === opts.uid && p.role === 'admin' && p.status === 'approved';
  });
  const isApproved = () => (tables.profiles || []).some(function(p){
    return p.id === opts.uid && p.status === 'approved';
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
          /* a project that never ran a migration: PostgREST answers 42703 and
             the page has to retry without the column */
          const gone = (opts.missingColumns || []).filter(function(c){
            return arr.some(function(r){ return Object.prototype.hasOwnProperty.call(r, c); });
          });
          if(gone.length){
            return { data: null, error: { code: '42703',
              message: 'column "' + gone[0] + '" of relation "' + q._t + '" does not exist' } };
          }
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

  /* ---- papers: the same rules the SQL enforces, so the page is driven
     through the same door a real project would use ---- */
  function paperRow(tid, kind, version){
    return (tables.training_papers || []).filter(function(p){
      return p.training_id === tid && p.kind === kind && Number(p.version) === Number(version);
    })[0] || null;
  }
  function livePaper(tid, kind){
    return (tables.training_papers || []).filter(function(p){
      return p.training_id === tid && p.kind === kind && p.status === 'published';
    })[0] || null;
  }
  function paperQuestions(tid, kind, version, withKey){
    const keyRow = (tables.answer_keys || []).filter(function(k){
      return k.training_id === tid && (k.kind || 'post') === kind && Number(k.version || 1) === Number(version);
    })[0];
    const key = (keyRow && keyRow.answer_key) || {};
    return (tables.training_questions || [])
      .filter(function(q){
        return q.training_id === tid && (q.kind || 'post') === kind && Number(q.version || 1) === Number(version);
      })
      .sort(function(a, b){ return (a.position || 0) - (b.position || 0); })
      .map(function(q, i){
        const options = (q.options || []).map(function(o, oi){
          if(o && typeof o === 'object') return { id: String(o.id || oi), text: String(o.text || '') };
          return { id: String(oi), text: String(o == null ? '' : o) };
        });
        return {
          id: q.id, position: q.position || (i + 1), text: q.text || '',
          marks: Number(q.marks) || 1, options: options,
          correct: withKey && key[q.id] !== undefined && key[q.id] !== null ? Number(key[q.id]) : null
        };
      });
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
            const wanted = args.p_paper_version === undefined || args.p_paper_version === null
              ? (livePaper(args.p_training_id, 'post') || {}).version
              : Number(args.p_paper_version);
            const version = wanted == null ? 1 : Number(wanted);
            const versionRow = paperRow(args.p_training_id, 'post', version);
            if(versionRow && versionRow.status === 'draft') return rpcError('paper-not-published', '55000');
            const questions = (tables.training_questions || []).filter(function(q){
              return q.training_id === args.p_training_id
                && (q.kind || 'post') === 'post' && Number(q.version || 1) === version;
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
              submitted_at: now(), certificate_serial: null, paper_version: version
            };
            subs.push(row);
            return { data: {
              marks: correct, percentage: pct, passed: row.pass_status,
              correct_count: correct, total_marks: total, certificate_serial: null,
              paper_version: version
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
              /* the training's own day and session win; the payload is only a
                 fallback, exactly like public.submit_participant_registration */
              attendance_date: (t && t.session_date) || p.attendance_date || null,
              attendance_time: (t && t.session_slot) || p.attendance_time || '',
              service_join_date: p.service_join_date || null
            }, {
              participant_name: p.participant_name, designation: p.designation,
              designation_grade: p.designation_grade, qualification: p.qualification,
              gender: p.gender, caste_category: p.caste_category, department: p.department,
              mobile: p.mobile, personal_email: p.personal_email, kgid: p.kgid,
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

          /* ------------------------------------------------ papers (students) */
          if(name === 'paper_for_student'){
            if(!isApproved()) return rpcError('not-approved', '42501');
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            if(!t) return rpcError('training-not-found', 'P0002');
            if(t.published === false || t.archived) return rpcError('training-not-open', '42501');
            const paper = livePaper(args.p_training_id, args.p_kind || 'post');
            if(!paper) return rpcError('paper-not-published', 'P0002');
            return { data: {
              training_id: args.p_training_id, kind: args.p_kind || 'post',
              version: Number(paper.version), published_at: paper.published_at || null,
              questions: paperQuestions(args.p_training_id, args.p_kind || 'post', paper.version, false)
            }, error: null };
          }

          /* ------------------------------------------------ papers (admin) */
          if(name === 'admin_paper'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            if(!(tables.trainings || []).some(function(x){ return x.id === args.p_training_id; })){
              return rpcError('training-not-found', '23503');
            }
            const kind = args.p_kind;
            const pub = livePaper(args.p_training_id, kind);
            const draft = (tables.training_papers || []).filter(function(p){
              return p.training_id === args.p_training_id && p.kind === kind && p.status === 'draft';
            })[0];
            const versions = (tables.training_papers || [])
              .filter(function(p){ return p.training_id === args.p_training_id && p.kind === kind; })
              .map(function(p){
                return { version: Number(p.version), status: p.status, note: p.note || '',
                         created_at: p.created_at || '', published_at: p.published_at || null,
                         questions: (tables.training_questions || []).filter(function(q){
                           return q.training_id === p.training_id && q.kind === p.kind
                             && Number(q.version) === Number(p.version);
                         }).length };
              })
              .sort(function(a, b){ return b.version - a.version; });
            const inProgress = kind === 'pre'
              ? (tables.pre_test_attempts || []).filter(function(a){
                  return a.training_id === args.p_training_id && a.status === 'in_progress';
                }).length
              : 0;
            const subs = (tables.submissions || []).filter(function(x){ return x.training_id === args.p_training_id; });
            return { data: {
              training_id: args.p_training_id, kind: kind, versions: versions,
              published: pub ? { version: Number(pub.version), note: pub.note || '',
                                 published_at: pub.published_at || null,
                                 questions: paperQuestions(args.p_training_id, kind, pub.version, true) } : null,
              draft: draft ? { version: Number(draft.version), note: draft.note || '',
                               updated_at: draft.updated_at || '',
                               questions: paperQuestions(args.p_training_id, kind, draft.version, true) } : null,
              in_progress: inProgress, submissions: subs.length,
              attempts: kind === 'pre'
                ? (tables.pre_test_attempts || []).filter(function(a){ return a.training_id === args.p_training_id; }).length
                : subs.length
            }, error: null };
          }

          if(name === 'admin_save_paper'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            if(!(tables.trainings || []).some(function(x){ return x.id === args.p_training_id; })){
              return rpcError('training-not-found', '23503');
            }
            const kind = args.p_kind;
            const list = args.p_questions;
            if(!Array.isArray(list) || !list.length) return rpcError('paper-needs-a-question', '22023');
            for(let i = 0; i < list.length; i++){
              const item = list[i] || {};
              if(!String(item.text || '').trim()) return rpcError('question-' + (i + 1) + ':empty-text', '22023');
              const opts = item.options || [];
              if(opts.length !== 4 || opts.some(function(o){ return !String(o || '').trim(); })){
                return rpcError('question-' + (i + 1) + ':four-options', '22023');
              }
              const has = item.correct !== null && item.correct !== undefined && String(item.correct) !== '';
              if(kind === 'post' && !has) return rpcError('question-' + (i + 1) + ':correct-required', '22023');
            }
            const papers = tables.training_papers || (tables.training_papers = []);
            let draft = papers.filter(function(p){
              return p.training_id === args.p_training_id && p.kind === kind && p.status === 'draft';
            })[0];
            if(!draft){
              const maxVersion = papers.filter(function(p){
                return p.training_id === args.p_training_id && p.kind === kind;
              }).reduce(function(n, p){ return Math.max(n, Number(p.version)); }, 0);
              draft = { training_id: args.p_training_id, kind: kind, version: maxVersion + 1,
                        status: 'draft', note: args.p_note || '', created_at: now() };
              papers.push(draft);
            }
            tables.training_questions = (tables.training_questions || []).filter(function(q){
              return !(q.training_id === args.p_training_id && q.kind === kind
                       && Number(q.version) === Number(draft.version));
            });
            const key = {};
            list.forEach(function(item, i){
              const qid = String(item.id || (kind + (i + 1)));
              const options = kind === 'post'
                ? item.options.map(function(o){ return String(o).trim(); })
                : item.options.map(function(o, j){
                    return { id: String.fromCharCode(97 + j), text: String(o).trim() };
                  });
              (tables.training_questions = tables.training_questions || []).push({
                training_id: args.p_training_id, kind: kind, version: draft.version,
                id: qid, position: i + 1, text: String(item.text).trim(),
                options: options, marks: Number(item.marks) || 1
              });
              const has = item.correct !== null && item.correct !== undefined && String(item.correct) !== '';
              if(has) key[qid] = Number(item.correct);
            });
            tables.answer_keys = (tables.answer_keys || []).filter(function(k){
              return !(k.training_id === args.p_training_id && (k.kind || 'post') === kind
                       && Number(k.version || 1) === Number(draft.version));
            });
            if(Object.keys(key).length){
              tables.answer_keys.push({ training_id: args.p_training_id, kind: kind,
                                        version: draft.version, answer_key: key });
            }
            if(args.p_publish){
              papers.forEach(function(p){
                if(p.training_id === args.p_training_id && p.kind === kind && p.status === 'published'){
                  p.status = 'retired';
                }
              });
              draft.status = 'published';
              draft.published_at = now();
            }
            return { data: {
              training_id: args.p_training_id, kind: kind, version: Number(draft.version),
              status: draft.status, questions: list.length,
              published_version: (livePaper(args.p_training_id, kind) || {}).version || null
            }, error: null };
          }

          if(name === 'admin_discard_paper_draft'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const kind = args.p_kind;
            const papers = tables.training_papers || [];
            const draft = papers.filter(function(p){
              return p.training_id === args.p_training_id && p.kind === kind && p.status === 'draft';
            })[0];
            if(!draft) return { data: { discarded: false }, error: null };
            tables.training_papers = papers.filter(function(p){ return p !== draft; });
            tables.training_questions = (tables.training_questions || []).filter(function(q){
              return !(q.training_id === args.p_training_id && q.kind === kind
                       && Number(q.version) === Number(draft.version));
            });
            tables.answer_keys = (tables.answer_keys || []).filter(function(k){
              return !(k.training_id === args.p_training_id && (k.kind || 'post') === kind
                       && Number(k.version || 1) === Number(draft.version));
            });
            return { data: { discarded: true, version: Number(draft.version) }, error: null };
          }

          /* ------------------------------- admin post-test analysis (admin only) */
          if(name === 'admin_post_test_analysis'){
            if(!isAdmin()) return rpcError('not-admin', '42501');
            const t = (tables.trainings || []).filter(function(x){ return x.id === args.p_training_id; })[0];
            if(!t) return rpcError('training-not-found', '23503');
            const live = livePaper(args.p_training_id, 'post');
            const liveVersion = live ? Number(live.version) : 1;
            const allSubs = (tables.submissions || []).filter(function(x){ return x.training_id === args.p_training_id; });
            const subs = allSubs.filter(function(x){
              return Number(x.paper_version || 1) === liveVersion;
            });
            const qs = (tables.training_questions || [])
              .filter(function(q){
                return q.training_id === args.p_training_id && (q.kind || 'post') === 'post'
                  && Number(q.version || 1) === liveVersion;
              })
              .sort(function(a, b){ return a.position - b.position; });
            const keyRow = (tables.answer_keys || []).filter(function(k){
              return k.training_id === args.p_training_id && (k.kind || 'post') === 'post'
                && Number(k.version || 1) === liveVersion;
            })[0];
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
            return { data: { training_id: args.p_training_id, version: liveVersion,
                            submissions: allSubs.length, analysed: subs.length,
                            questions: questions }, error: null };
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
