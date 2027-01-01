# ಜಿಲ್ಲಾ ತರಬೇತಿ ಸಂಸ್ಥೆ, ಬೆಂಗಳೂರು ನಗರ — Training Portal

District Training Institute, Bengaluru Urban — a single-page training portal
(Kannada UI) for government-officer training: feedback, a post-training
assessment, results, and digital certificates.

Everything lives in one self-contained file, `Ksgdhvsjh.html`. There is no build
step, no bundler, and no npm dependency — open the file (or serve it) and it runs.

## Backend

The portal uses [Supabase](https://supabase.com) for Postgres, Google sign-in and
private file storage.

* Project URL and the **publishable** key are at the top of `Ksgdhvsjh.html`
  (`SUPABASE_URL`, `SUPABASE_KEY`). Both are safe to ship in a page: every table
  is protected by row level security.
* The **service-role / secret key must never** be added to the page, to any other
  client file, or to this repository.
* Schema, policies, storage bucket and RPCs are defined in `supabase/migrations/`
  and are the source of truth for recreating the database.

### Tables

| table | holds |
| --- | --- |
| `profiles` | one row per account: name, KGID, designation, `role` (admin/student), `status` (`approved` on sign-up, `disabled` when an admin revokes access) |
| `trainings` | a training programme: title, start/end dates, feedback notice, ಭಾಗ-1/ಭಾಗ-2 questions, publish flag and the `archived` soft-delete flag |
| `training_questions` | the questions of one **version** of one paper of a training: `kind` = `pre` / `post`, `version`, `position`, text and options (no answer key) |
| `training_papers` | one row per paper version: training, `kind`, `version`, `status` (`draft` / `published` / `retired`), who published it and when. Only the `published` row is ever served |
| `submissions` | one marked paper per student per training |
| `certificates` | issued certificate register (`serial` = `DTI-BNG-YYYY-NNNN`); a row is written only by an approval, never by the marking RPC |
| `certificate_requests` | one row per submission: `pending` / `approved` / `rejected`, the decision, the reason and the "may ask again" switch |
| `participant_registrations` | one row per participant **per training**: the 18 registration fields plus the ten pre-training answers (`pre_assessment` jsonb) |
| `pre_test_attempts` | the pre-test **state** per participant per training (`not_started` = no row, `in_progress`, `completed`), the half-filled form as `draft`, the completion time and the attempt counter. Written only by the RPCs below |
| `portal_settings`, `certificate_design` | single-row settings and the certificate template |

Answer keys live in `private.training_answer_keys`, one key per paper version.
That schema is not reachable from the browser: only the `security definer` RPCs
read it.

### RPCs

* `paper_for_student(p_training_id, p_kind)` — the only way a participant's
  paper reaches a browser. Returns the questions of the **published** version
  with `a/b/c/d` option ids and no key, or `paper-not-published` (the page then
  falls back to the built-in paper). A draft is invisible to it.
* `admin_paper(p_training_id, p_kind)` — admin only, read-only: the published
  version, the draft being edited, every version, how many attempts /
  submissions exist, and the questions **with** their correct option.
* `admin_save_paper(p_training_id, p_kind, p_questions, p_publish boolean, p_note)` —
  admin only: validates the paper (four options, non-empty text, one correct
  option for the post-test, marks ≥ 1), writes a **new** version and, with
  `p_publish = true`, retires the previous one and makes the new one live.
  Published versions and their keys are immutable afterwards.
* `admin_discard_paper_draft(p_training_id, p_kind)` — admin only: throws away
  the unpublished draft and its questions. The live paper is untouched.
* `submit_assessment(p_training_id, p_answers, p_feedback, p_official_name, p_kgid, p_email, p_paper_version)`
  — marks the paper server-side, records the submission (the feedback jsonb is
  stored exactly as sent, so a multiple-choice answer is stored as a list),
  and returns `marks`,
  `percentage`, `passed`. It no longer mints a certificate (`certificate_serial`
  stays `null`): the paper is issued by an approval. `p_paper_version` is the
  version the browser was shown; the RPC refuses a draft (and any version that
  is not a paper of that training) and stores `paper_version` with the
  submission, so the questions and the key a paper was marked against never
  move. A version that was retired *after* the participant opened it is still
  accepted — the person answering is never punished for a publish.
* `request_certificate(p_submission_id)` — the participant asks for the
  certificate of their own passed submission. Re-checks ownership, the pass
  status and the previous decision, so a duplicate request and a request for
  somebody else's paper are both refused server side.
* `review_certificate_request(p_request_id, p_approve, p_reason)` — admin only.
  Approving mints the serial and inserts the `certificates` row in the same
  transaction; rejecting stores the (optional) reason and allows a new request.
* `admin_set_resubmission(p_request_id, p_allow)` — admin only, decides whether a
  rejected participant may ask again.
* `admin_save_answer_key(p_training_id, p_answer_key)` — admin only.
* `admin_set_profile_status(p_profile_id, p_status)` — admin only.
* `submit_participant_registration(p_training_id, p_payload)` — the only write
  path for the registration pages. The caller is taken from `auth.uid()` (never
  from the payload), the training is re-checked, the name/KGID/answers are
  re-validated server side, and the row is upserted through
  `unique (user_id, training_id)` — a double click therefore cannot create a
  second record. **This is also the only path that can complete the pre-test**:
  an `after insert or update of pre_assessment` trigger marks the attempt
  `completed`, and that trigger is `security invoker`, so it does nothing when a
  browser writes the table directly.
* `start_pre_test(p_training_id, p_restart boolean default false)` — opens an
  attempt, or returns the existing one. It never reopens a `completed` paper
  (an admin reset is needed for that); `p_restart = true` clears the draft and
  counts a new attempt. The page no longer calls it with `p_restart = true`:
  the participant writes the paper once, and only an administrator can reopen
  it.
* `save_pre_test_draft(p_training_id, p_draft jsonb)` — stores the half-filled
  form (page, the 18 fields, the answers typed so far; object, ≤ 32 KB). It
  ignores a late draft for a paper that is already `completed`.
* `admin_reset_pre_test(p_user_id, p_training_id)` — admin only: sets one
  participant's paper back to `in_progress` and counts a retake. The stored
  registration and its answers are never deleted.
* `admin_post_test_analysis(p_training_id)` — admin only, read-only. Returns the
  per-question option counts, how many answered, how many were right and the
  correct option for one training. It is the only way an answer key leaves the
  server: `security definer`, an `is_admin()` guard and no execute grant for
  `anon` (see *The admin dashboard* below).

### Storage

Bucket `certificate-assets` (private, 5 MB, `image/png` + `image/jpeg`). Approved
admins upload the certificate background there; approved accounts may read it.

## Running locally

Any static server works, e.g.:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/Ksgdhvsjh.html
```

## Deploying to Netlify (static, no build)

Upload exactly these files, keeping the folder structure:

```
Ksgdhvsjh.html                     the portal
vendor/supabase-js-2.45.4.js       the Supabase browser client
_redirects                         (optional) sends / to the portal
```

`_redirects`, if you want the bare domain to work:

```
/            /Ksgdhvsjh.html   302
```

No build command, no environment variables, no server. Do **not** publish the
repository root as-is: `README.md` and `supabase/migrations/*.sql` have no reason
to be public.

### About the vendored client

`vendor/supabase-js-2.45.4.js` is the unmodified npm build
`@supabase/supabase-js@2.45.4/dist/umd/supabase.js`
(sha256 `8596965fe918e656600a1b568d3a168f5c0d3d22a600886bb6f44a6555db01e7`,
110,797 bytes). It exposes `window.supabase`.

It is a plain `<script>` in `<head>` — deliberately **not** `defer`/`async`, so
`window.supabase` exists before the inline app script runs. (The earlier CDN tag
was both deferred *and* pointed at `dist/umd/supabase.min.js`, a file that does
not exist in that version, which is why the portal reported that the client had
not loaded.)

If the local file is missing, the page tries jsDelivr and then unpkg, and only
then shows an error that names `vendor/supabase-js-2.45.4.js` and lists every
URL it tried. To upgrade, drop a newer `dist/umd/supabase.js` in as
`vendor/supabase-js-<version>.js` and update the `<script src>` and the CDN
fallback URLs in `SECTION B.2a`.

## Google sign-in setup (one-time)

Sign-in is a plain OAuth redirect: browser → Supabase → Google → Supabase → back
to this page. Two consoles are involved.

**1. Google Cloud Console** — APIs & Services → Credentials → *Create credentials*
→ *OAuth client ID* → type **Web application**:

| field | value |
| --- | --- |
| Authorized redirect URI | `https://yjqfaexhoxbunnaydkdx.supabase.co/auth/v1/callback` |
| Authorized JavaScript origin (optional for this flow) | the page's origin, e.g. `http://localhost:8000` |

The redirect URI is the Supabase callback, **not** this page — Google returns to
Supabase, and Supabase returns to the page. Copy the resulting **Client ID** and
**Client secret**.

**2. Supabase Dashboard** — Authentication → Sign In / Providers → **Google**:
enable it and paste the Client ID and Client secret. Supabase stores the secret
(encrypted, server side). It must never be written into this repository or into
`Ksgdhvsjh.html`.

**3. Supabase Dashboard** — Authentication → URL Configuration:

* **Site URL**: the deployed site (or `http://localhost:8000` while developing)
* **Redirect URLs**: the page itself, e.g. `http://localhost:8000/Ksgdhvsjh.html`
  — wildcards such as `http://localhost:8000/**` also work. `signInGoogle()`
  sends `location.origin + location.pathname` as `redirectTo`, so this exact
  URL has to be allowed or Supabase falls back to the Site URL.

Consent screen scopes are only `openid`, `email`, `profile` — all non-sensitive,
so no Google verification review is needed. While the app is in *Testing* only
listed test users can sign in; publish it when the real users arrive.

## Accounts

There is no approval step. A Google sign-in creates a `profiles` row with
`status = 'approved'` (the `on_auth_user_created` trigger in
`20261127083858_auto_approve_new_signups.sql`), the student fills in name / KGID /
designation / department on the first visit, and the portal opens immediately.

Two institute addresses are promoted to the `admin` role by
`handle_new_user()`: **`dtiblrurban@gmail.com`** and **`savithakh80@gmail.com`**
(`20261211120000_second_admin.sql`). Every other Google account signs up as a
student. The list is defined in one place — inside `handle_new_user()` — so a
re-created login is still an administrator.

The administrator is **always printed as “Savitha kh”**, whichever of the two
accounts is signed in: the admin header and sidebar (`userDisplayName()`), the
settings page and the certificate signature (`principalName()`) all use that one
name. Both admin profile rows carry it too, so the account list agrees.

The administrator keeps a kill switch instead: **Admin → Student accounts** can
disable an account (`status = 'disabled'`) and re-enable it. A disabled account is
blocked at the gate and by every policy that calls `is_approved()`. Row level
security still scopes each student to their own submission and certificate rows.

Restoring the old behaviour is a one-line change to the trigger
(`'approved'` → `'pending'` in `handle_new_user`); the gate in the page still
handles `status = 'rejected'` / `'disabled'`.

## Training management

The administrator edits one training at a time in
**Admin → ತರಬೇತಿ ನಿರ್ವಹಣೆ → ಸಂಪಾದಿಸಿ**. The form now carries only what the
institute asked for:

| field | notes |
| --- | --- |
| ತರಬೇತಿ ಶೀರ್ಷಿಕೆ (Training Title) | the official name everywhere, including the certificate designer (`Training Name`) |
| ತರಬೇತಿ ಆರಂಭ ದಿನಾಂಕ / ಅಂತ್ಯ ದಿನಾಂಕ | start and end dates (`trainings.start_date` / `end_date`, ISO) |
| ಉತ್ತೀರ್ಣ ಶೇಕಡಾವಾರು | unchanged, used by the MCQ marking RPC |
| ಥೀಮ್ ಬಣ್ಣ | unchanged |
| ಭಾಗ-1 / ಭಾಗ-2 / MCQ editors | see below |

Training Topic, Training Description, Training Category and the whole session
management block (Add Session / Session Title / Session Heading / Session
Content / Session Teachers) were removed from the interface. The old columns
(`topic`, `description`, `category`, `feedback_sessions`, `feedback_questions`)
are **not dropped** and their rows are **not rewritten**: the page keeps them in
the database, still reads them for old records, and never sends them in an
update. The legacy single `date` column also stays, and is kept in step
(`start – end`) so older reports and `certificates.training_date` stay readable.

Deleting a training is now a soft delete: it sets `archived = true` (the row,
its questions, submissions and certificates stay put) and the training appears
under **ಅಳಿಸಿದ ತರಬೇತಿಗಳು** with *ಮರುಸ್ಥಾಪಿಸಿ* (restore) and *ಶಾಶ್ವತವಾಗಿ ಅಳಿಸಿ*
(permanent delete). A permanent delete is refused by the database while
submissions still reference the training, which protects the register.

## Feedback — ಭಾಗ-1 + ಭಾಗ-2

The feedback stage has two Kannada sections, managed independently of the MCQ
assessment. Both live in the training's own row, so every training has its own
questionnaire.

**ಭಾಗ-1 — ದಿನದ ಹಿಮ್ಮಾಹಿತಿ.** A list of large CSS question blocks. Each block
holds, in this order:

1. ದಿನ — a small input inside the block, with the seven Kannada weekdays offered
   by a `<datalist>`;
2. ದಿನಾಂಕ — a date input;
3. three lines of visual spacing;
4. ಅಧಿವೇಶನ (ಆರಂಭ – ಅಂತ್ಯ) — the session range, e.g. 1–3;
5. ವಿಷಯ — a wide single-line subject input;
6. ಮುಖ್ಯ ಪ್ರಶ್ನೆ — a large multi-line question editor;
7. ಉಪನ್ಯಾಸಕರು — the lecturer's name.

Day, date and session range each carry a **ಒಂದಕ್ಕೆ (Edit for One) /
ಎಲ್ಲಕ್ಕೂ (Edit for All)** switch. With *Edit for All* typed values are copied to
every other block (the whole range for sessions); with *Edit for One* only that
block changes. Subject, main question and lecturer are always edited directly,
and the switch is not offered for them. Blocks can be added, deleted (soft),
restored and permanently removed, and the layout reflows automatically.

The participant sees each block as a styled card (day, date, session range,
subject, question, lecturer) and rates that day with exactly four options, in
this order: **ಅತ್ಯುತ್ತಮ / ಅತಿ ಉತ್ತಮ / ಉತ್ತಮ / ಸಾಧಾರಣ** — positive or neutral
only. The earlier form ended with a negative option (*ಅತೃಪ್ತಿಕರ*); it is no
longer offered anywhere. The four options are fixed institute-wide
(`PART1_RATINGS`), so they are shown read-only in the administrator's block
editor and are not administered per question. The chosen Kannada value is stored
in `submissions.feedback.ratings[blockId]` (the map shape already used by
earlier submissions, so nothing had to change in the database) and the
administrator sees it in the feedback detail view. Rows saved while the form
briefly offered English wording (`Excellent`, `Good`, `Average`, `Unsatisfied`)
are displayed through `PART1_RATING_ALIASES`, so the office reads the Kannada
label without the stored answer being rewritten. **Historic answers keep their
own label**: a row that answered *ಅತೃಪ್ತಿಕರ* keeps saying so on every admin
screen and is counted as its own slice of the distribution — nothing is deleted
or rewritten.

**ಭಾಗ-2 — ತರಬೇತಿ ಉಪಯುಕ್ತತೆ ಕುರಿತು ಹಿಮ್ಮಾಹಿತಿ.** The eight institute questions
are preloaded with exactly the wording and options supplied. Each question has a
format the administrator can change:

| format | editor | participant |
| --- | --- | --- |
| ಆಯ್ಕೆ (choice) | any number of options (2–10), each editable | one choice, or several (see below) |
| ರೇಟಿಂಗ್ (rating) | its own scale, any number of points, editable labels | round rating chips |
| ವಿವರಣಾತ್ಮಕ (descriptive) | no options at all | a large free-text box |

Each option question also carries an **ಆಯ್ಕೆ ವಿಧಾನ (Selection)** setting:

| setting | participant | stored as |
| --- | --- | --- |
| ಒಂದೇ ಆಯ್ಕೆ (Single choice) — the default | radio buttons, one answer | `answers[qid] = "option"` |
| ಹಲವು ಆಯ್ಕೆಗಳು (Multiple choice) | checkboxes: one, two, three or every option, and a tick can be taken back | `answers[qid] = ["option", "option"]` |

The line under a multiple-choice question lists what is ticked
(`ಆಯ್ಕೆ ಮಾಡಲಾಗಿದೆ: …`), so the participant sees the selection before moving on.
`ಈ ತರಬೇತಿಯು ಪ್ರಾಯೋಗಿಕಾತ್ಮವಾಗಿತ್ತೆ ?` (theoretical / practical) ships as *multiple
choice*, because participants usually attended both; the administrator can
switch any question either way in the editor — the wording and the options are
never changed by the switch.

Nothing extra is required in the database: `submissions.feedback` is jsonb and
`answers` is a free-form map, so the list rides next to the old strings and
`20261127180000_feedback_multi_choice.sql` only documents the shape and guards
it (`feedback` must stay a jsonb object). Old submissions keep their single
string answers and read back unchanged; the office's ಪ್ರತಿಕ್ರಿಯೆ ಉತ್ತರಗಳು →
ಪೂರ್ಣ ಪ್ರತಿಕ್ರಿಯೆ window shows every selected option as a chip and marks the
question *ಹಲವು ಆಯ್ಕೆ*.

Questions can be reordered, edited, deleted (soft), restored and permanently
removed; option counts are per question, never hard-coded. Completing every
active question (and every ಭಾಗ-1 block) is required before the MCQ stage opens —
for a multiple-choice question one ticked option is enough.

**ಪ್ರತಿಕ್ರಿಯೆ ಮುನ್ನ ಸೂಚನೆ (Notice)** — an optional free-text notice, saved in
`trainings.feedback_notice`, shown in a highlighted card above the feedback.

## One attempt — the exam closes on submit

A training is a five-step workflow (ವಿವರಗಳು → ಪ್ರತಿಕ್ರಿಯೆ → ಮೌಲ್ಯಮಾಪನ → ಫಲಿತಾಂಶ →
ಪ್ರಮಾಣಪತ್ರ). The assessment is a **single attempt**, and the moment
`submit_assessment()` stores the paper the earlier three steps are closed for
good — on that browser, after a reload, and on any other device:

* the database refuses a second paper (`unique (student_id, training_id)` plus
  the `already-submitted` refusal inside the RPC), so this is not just a hidden
  button;
* the stepper shows 🔒 on ವಿವರಗಳು / ಪ್ರತಿಕ್ರಿಯೆ / ಮೌಲ್ಯಮಾಪನ, and clicking one
  keeps the participant on the result with an explanation;
* `open-training` (dashboard card, sidebar, any stored draft) always lands on
  the result, so the questions, the chosen answers and the feedback can never be
  reopened; only `ಫಲಿತಾಂಶ` and (when passed) `ಪ್ರಮಾಣಪತ್ರ` stay reachable;
* the result screen states it in words: *ಈ ಪರೀಕ್ಷೆಯನ್ನು ಒಮ್ಮೆ ಮಾತ್ರ
  ತೆಗೆದುಕೊಳ್ಳಬಹುದು — ಸಲ್ಲಿಸಿದ ನಂತರ ಪ್ರಶ್ನೆಗಳು, ಪ್ರತಿಕ್ರಿಯೆ ಮತ್ತು ವಿವರಗಳನ್ನು ಮತ್ತೆ
  ತೆರೆಯಲು ಆಗುವುದಿಲ್ಲ.*

Admins are unaffected: ಫಲಿತಾಂಶಗಳು / ಪ್ರತಿಕ್ರಿಯೆ ಉತ್ತರಗಳು / ಪ್ರಮಾಣಪತ್ರ ದಾಖಲೆಗಳು
still show the full submission.

## Certificate designer

The manual designer (upload a PNG/JPG background, drag labels, set position,
width, height, font size, colour and alignment, save) is unchanged. Every label
has its **own** width and **own** height, plus its own font size, so changing one
label never moves or resizes another. Height is a percentage of the certificate
height and is optional: leave it empty for the automatic height, or type a value
/ drag the gold bar under the label. A fixed height crops text that overflows,
in the designer and on the issued certificate alike. All labels are **always
bold** — the weight option was removed rather than hidden.

The canvas is a **live preview**: it repaints on every keystroke of position,
width, height, font size or text, without saving or refreshing, over the
uploaded background. It starts on realistic sample values (Sample Student /
Teacher / 123456 / Sample Training with sample dates) and can be switched to any
real participant and training, in which case the real start and end dates come
from `trainings.start_date` / `end_date`. The automatic labels are exactly:

1. Student Name — participant profile / submission
2. Designation — participant profile / submission
3. KGID Number — participant profile / submission
4. Training Start Date — `trainings.start_date`
5. Training End Date — `trainings.end_date`
6. Training Name — `trainings.title`

Old automatic labels (Training Topic, Training Date, Marks, Total Marks,
Percentage, Certificate ID, Email, Institute Name) are gone from the picker.
A saved design is sanitised when it is read: `Training Date` becomes *Training
Start Date*, `Training Title` becomes *Training Name*, and the remaining
outdated labels are dropped, so an old design keeps working. Hand-placed static
text (headings such as "This is to certify that") is kept — it carries no data.
The canvas previews either the sample values or a real participant and training,
both switchable from the panel, which makes checking label positions
straightforward.

**A label type may be placed any number of times.** `+ Student Name` adds a new
box on every click; each box is an element of its own with a unique id
(`cd_…`), so three Student Name boxes can sit on three lines of the scan, each
with its own position, width, height and font size, selected, dragged, resized
and deleted independently. Nothing identifies a box by its label type, and
saving/reopening keeps every instance exactly as placed — the only ids that are
ever regenerated are genuinely missing or duplicated ones.

**The saved design is the single source of truth for the certificate.** The old
"use custom certificate for students" switch is gone: whenever the saved design
has fields, every certificate — the designer canvas, the student's on-screen
certificate and the printed/downloaded page — is drawn by `certFieldStyle()`
from that design over the uploaded background, with the participant's real name,
designation and KGID and the training's real name and dates. The built-in layout
is only used while nothing has been saved at all. If the design exists but its
background cannot be loaded, the student sees a clear *loading* or
*background missing / could not be loaded* card with a retry button instead of a
substitute certificate, and the download button is not offered until the real
certificate is on screen.

The sign-in screen and the administrator's Settings page print a **Build** line
(`APP_BUILD`). It is the quickest way to tell whether a browser — or a hosted
copy of the file — is really running the latest build after a change.

**One date per box.** The old free-text `date` column held the whole period
("23-11-2026 – 25-11-2026"), and rows whose `start_date` was never backfilled
handed that whole string to both date labels, so the Start and the End box each
printed the period. Training dates are now always split (`splitDateValue()` /
`trainingPeriod()`): the certificate — designer preview, student view and print
— plus the results, register and admin editor show only the start date in the
Start box and only the end date in the End box, whether the period came from
`date`, from a range stored in `start_date`, or from two normal columns.
`supabase/migrations/20261127130000_training_period_backfill.sql` repairs the
stored columns for such rows as well; the page is correct even without it.

`trainings.start_date`, `end_date`, `feedback_version`, `feedback_part1` and
`feedback_part2` are added by
`supabase/migrations/20261127120000_training_system_feedback_v2.sql`. That
migration also backfills the two dates from the legacy free-text `date`. A
project that has not run it yet still saves: the page retries the write in the
legacy shape (the two sections go into `feedback_sessions` / `feedback_questions`,
which are read back by shape), so no work is lost.


## Participant registration and the pre-training assessment

Every participant must finish two pages before the portal opens, for the newest
training that has the flag on (`trainings.require_registration`, default `true`,
switchable per training in the training editor under “ನೋಂದಣಿ ಮತ್ತು ಪೂರ್ವ ಪರೀಕ್ಷೆ
ಕಡ್ಡಾಯ”):

1. **Page 1 — ಶಿಕ್ಷಣಾರ್ಥಿಗಳ ನೊಂದಣಿ.** 18 fields, all required, in the order the
   institute supplied them. The heading and the training period are read from
   the training row, so a second training on another date gets its own heading.
2. **Page 2 — ಪ್ರವೇಶ ಪೂರ್ವ ಪರೀಕ್ಷೆ.** Ten questions, four options each, one radio
   per question. This paper is **not** the post-training MCQ: it has no answer
   key, it is never marked, and it never affects the result or the certificate.
   The answers are stored as `participant_registrations.pre_assessment`
   (`[{qid, question, position, optionId, optionText}]`), so a later change to
   the wording of a question cannot orphan an old answer.
There is **no review screen and no “ಪರಿಶೀಲಿಸಿ” button**: page 2 ends with
`ಸಲ್ಲಿಸಿ ಮುಂದುವರಿಯಿರಿ`, and that single button writes the record. It first
re-checks page 1 and all ten answers, so a missing field or an unanswered
question shows its message and nothing is sent. `← ಹಿಂದೆ` goes back to page 1
with everything kept, and the “start again” (`ಆರಂಭದಿಂದ ಉತ್ತರಿಸಿ`) control is
gone too — one attempt, no reset from the browser.

On success the participant sees the welcome screen (inline SVG rangoli, CSS
petals, `prefers-reduced-motion` respected) and then `ಮುಂದುವರಿಯಿರಿ` opens the
portal. The record is keyed by **training id**, so the same person registering
for a later training gets a second row instead of overwriting the first.

### What the gate actually asks the database

Being registered is not the same as having written the pre-test. On every login
the app reads `pre_test_attempts` for the account and the training; the gate
opens unless that row says `completed`:

| state | how it is reached | what the participant sees |
| --- | --- | --- |
| `not_started` (no row) | never opened the page | page 1 (or page 2 if a registration row already exists, so the 18 fields are reused instead of retyped) |
| `in_progress` | opened the page, did not submit — tab closed, refresh, lost connection, signed out, another device | the page they left, with the saved fields and answers filled in, ready to submit |
| `completed` | `submit_participant_registration()` succeeded | the portal, never the pre-test again |

Opening the page, pressing start and answering questions write `in_progress`
(and nothing more). Only the successful submission moves the row to
`completed`, and only the database can do that — `pre_test_attempts` has one
`select` policy, no write grant for `authenticated`, and no update policy at all,
so a student cannot set their own status.

The half-filled form is mirrored to Supabase (`draft`, debounced 1.2 s and
flushed on every page change, on `ಸಲ್ಲಿಸಿ` and on sign-out) and cached in
`localStorage` under `dti.reg.draft.v1.<user>.<training>`. The server copy is
what makes an interrupted attempt survive a cleared browser, a different
browser or another device; the local copy only makes typing feel instant. The
local copy is deleted as soon as the paper is submitted.

If `20261127160000_pre_test_state.sql` has not been applied, the old rule is
used (a stored registration row means “done”) so a half-deployed project still
works; if `participant_registrations` cannot be read either, the gate stays
**off** and the portal behaves exactly as before (both admin sections show the
reason) — nobody is locked out by a missing table.

### Admin: ನೋಂದಣಿ ಮತ್ತು ಪೂರ್ವ ಪರೀಕ್ಷೆ

The admin section lists every registration with a total count, a per-training
count, a training filter and a search over name / KGID / mobile / department /
e-mail. **Excel ಡೌನ್‌ಲೋಡ್** writes a real `.xlsx` (OOXML, stored ZIP, inline
strings) in the browser from the rows on screen — bold frozen header, autofilter,
column widths, `dd-mm-yyyy` dates, KGID and phone kept as text, Kannada
preserved, 32 columns (serial, the 18 fields, training title, training id,
submitted timestamp, the ten answers). Nothing is uploaded and there is no
download URL: the database stays the only source of truth and the file is built
on demand.

The section also carries a `ಪೂರ್ವ ಪರೀಕ್ಷೆ` column (ನೀಡಿಲ್ಲ / ಆರಂಭಿಸಲಾಗಿದೆ /
ಪೂರ್ಣಗೊಂಡಿದೆ), a list of the papers that were opened and never submitted, and —
inside a registration — the pre-test state with **ಪೂರ್ವ ಪರೀಕ್ಷೆ ಮರುಸ್ಥಾಪಿಸಿ**:
that admin action puts one paper back to `in_progress` (for a retake, or for a
participant who got stuck), and the stored registration and answers are kept.

`supabase/migrations/20261127140000_participant_registration.sql` adds the flag,
the table, its RLS policies and the RPC, and
`20261127160000_pre_test_state.sql` adds `pre_test_attempts`, its trigger and the
three state RPCs (it backfills existing registrations: a complete paper becomes
`completed` with its original submission time, an incomplete one stays
`in_progress`). **Run both before uploading this file**:
without the migration a training save drops the new column automatically (the
write retries without it), but the registration pages stay dormant.

## Question papers — ಪ್ರತಿ ತರಬೇತಿಗೆ ಪ್ರಶ್ನೆ ನಿರ್ವಹಣೆ

Every training owns **two independent papers**: the pre-training assessment
(`kind = 'pre'`) and the post-training assessment (`kind = 'post'`). They are
separate question sets, separate versions and separate keys — editing one never
touches the other, and editing a training never touches another training.

### Where the administrator edits them

`ತರಬೇತಿ ನಿರ್ವಹಣೆ → ಸಂಪಾದಿಸಿ → ಪ್ರಶ್ನೆಪತ್ರಿಕೆಗಳು` carries two buttons —
**ಪೂರ್ವ ಪರೀಕ್ಷೆ ಪ್ರಶ್ನೆಗಳು (n)** and **ಅಂತ್ಯ ಪರೀಕ್ಷೆ ಪ್ರಶ್ನೆಗಳು (n)**. The same
two buttons sit on top of the `ಪೂರ್ವ ಪರೀಕ್ಷೆ` and `ಅಂತ್ಯ ಪರೀಕ್ಷೆ` sections once a
training is chosen there, so a paper can be reached from either place. Saving a
**new** training opens its post-test manager straight away.

The manager shows the published version, the questions in order, and for each
question the text, the four options, the marks and (for the post-test) the
correct option. It can add, edit, delete, move up/down, change the correct
answer, and replace the whole set. Two buttons decide what happens:

* **ಕರಡು ಉಳಿಸಿ** — writes a new version as a `draft`. Nothing reaches anybody
  yet; the live paper keeps serving the current questions.
* **ಪ್ರಕಟಿಸಿ** — asks for confirmation, then saves the draft as a new version and
  retires the previous one. **ರದ್ದು ಮಾಡಿ** on a draft throws it away and leaves
  the live paper exactly as it was.

A banner warns when participants are answering right now (`in_progress > 0` —
they keep the paper they started) and, on the post-test, when submissions
already exist (their scores and results will not change).

### Why an edit never rewrites history

`training_papers` is an append-only register of versions; `training_questions`
holds one row per question **per version**. Publishing inserts a new version,
retires the old one and never updates a published row, so:

* a submission stores `paper_version` and keeps the questions, the chosen
  answers, the marks and the key it was actually marked against;
* `admin_post_test_analysis` analyses **only the live version** and says how many
  submissions belong to it — the older ones stay on their own version;
* a pre-test attempt stores `paper_version` when it starts and finishes against
  that version, so a publish in the middle of an attempt changes nothing for the
  person answering;
* deleting a question deletes it from *that* version only; every older version
  keeps its full set.

Triggers (`guard_paper_write`, the pin triggers on `pre_test_attempts` and
`participant_registrations`) make a published version, its questions, its key
and the version a submission/attempt points to immutable — even for the SQL
owner, and even when the write comes from an old page.

### Participant side

Nothing new to learn: the same gate, the same question card, the same single
attempt. The paper is fetched with `paper_for_student(training, kind)`, which
returns the published version with `a/b/c/d` option ids and **no key**. If the
training has no published paper (a project that has not run the migration), the
page keeps the built-in ten pre-test questions, exactly as before.

### Excel reports

The registration export appends one column per pre-test question instead of the
fixed ten, using the paper each participant actually answered (`ಪ್ರಶ್ನೆ 1 ಉತ್ತರ`,
`ಪ್ರಶ್ನೆ 2 ಉತ್ತರ`, …) so a paper of any length fits. The 32 fixed columns stay
exactly where they were, and the post-test analysis reads the live version.

### Migration

`supabase/migrations/20261211180000_question_papers.sql` adds `training_papers`,
the `kind`/`version` columns, the keys per version, the four security definer
RPCs (`paper_for_student`, `admin_paper`, `admin_save_paper`,
`admin_discard_paper_draft`), the `paper_visible` helper and the RLS policies,
the immutability guards, the pre-test template and the `paper_version` columns.
A training that exists before the migration keeps its questions as a published
`post` version 1, and every training created afterwards starts with the built-in
ten-question pre-test paper. **Run it before uploading the page**; without it the
page still works (built-in papers) but no paper can be edited.

### Tests

`tests/test-question-papers.js` (81 checks) drives the manager in a browser:
open per training, edit / add / reorder / delete, save a draft, publish, replace
the whole set, throw a draft away, the in-progress warning, another training
untouched, historical submissions unchanged, a participant seeing the live paper
with no key, a participant locked out of the manager, the fallback on a project
without papers, and the old behaviour on a project without the papers table.
`tests/dbtest.py` proves the same rules against a real Postgres: publish/retire,
drafts invisible, historical submissions byte-identical after a re-publish,
immutability, `t_ksr` isolation, `anon` cannot execute any of the four RPCs, and
a participant gets `not-admin`.

## The admin dashboard — six sections in workflow order

The hamburger (three-line) menu of the admin shell carries the six sections the
Principal works through, in this exact order, numbered 1–6:

| # | section | what it answers |
| --- | --- | --- |
| 1 | ನೋಂದಣಿ (Registration) | how many students registered, and who they are |
| 2 | ಪೂರ್ವ ಪರೀಕ್ಷೆ (Pre-Test) | who attended the pre-test, who finished, who is pending |
| 3 | ಅಂತ್ಯ ಪರೀಕ್ಷೆ (Post-Test) | scores, per-student papers and per-question analysis |
| 4 | ಪ್ರತಿಕ್ರಿಯೆ (Feedback) | how the sessions were rated, question by question |
| 5 | ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ (Certificate Approval) | what is pending, what was decided |
| 6 | ಪ್ರಮಾಣಪತ್ರ ವಿನ್ಯಾಸ (Certificate Design) | the template, unchanged |

The older tools — ಸಾರಾಂಶ (the summary dashboard), ತರಬೇತಿ ನಿರ್ವಹಣೆ (the training
editor), ಫಲಿತಾಂಶಗಳು, ಪ್ರಮಾಣಪತ್ರ ದಾಖಲೆ, ಖಾತೆಗಳು, ಡೇಟಾ ಬ್ಯಾಕಪ್ and ಸಂಯೋಜನೆಗಳು —
sit below them under *ಇತರ ಸಾಧನಗಳು*, so reorganizing the menu removed nothing.
Every section that needs it carries the training selector in its header; the
dashboard opens on **Registration** and shows a pending-approval banner while
the Principal still has certificate requests to decide.

Every number comes from the rows Supabase returns for the signed-in admin
(`participant_registrations`, `pre_test_attempts`, `submissions`,
`certificate_requests`, `certificates`, `profiles`) — never from a hard-coded
list and never from "the rows currently on screen". Search boxes filter the
table in the browser; a draft, a reload or pagination never changes the totals.

**Registration.** Total registrations, the count for the selected training,
today's registrations and how many rows the filter is showing, then a searchable
table (name, KGID, e-mail, department, training, submitted, pre-test state). Each
row opens the full registration — all 18 fields, the ten pre-training answers and
the pre-test state — and `Excel ಡೌನ್‌ಲೋಡ್` writes the 32-column workbook described
below.

**Pre-Test.** Four cards — registered, attended (opened the paper), completed,
not attempted. The list shows name, KGID, e-mail, attempt status, how many of the
ten questions were answered and both timestamps; the status filter can also show
the students who never started, and every row opens the full paper: the student's
details, every question with the option they chose, and an explicit note that the
pre-test is **not marked** (there is no answer key for it, and that has not
changed).

**Post-Test.** Four cards — registered, submitted, passed (with the average
score), not attended. Rows carry correct answers, marks, percentage, result and
the submission time; `ವಿವರ` opens the paper with a ✔/✘ on every question and the
correct option printed for the administrator. Below the list sits **ಪ್ರಶ್ನೆ ಮಟ್ಟದ
ವಿಶ್ಲೇಷಣೆ**: per question, every option with the number of students who chose it,
the percentage and the correct answer, plus how many answered and how many were
right.

### The training's own date and session

The date and the time on the registration form are properties of the **training**
(every participant of a training attends the same day and the same session), so
they are no longer asked from the participant. They are set once, on the
training:

* `ತರಬೇತಿ ನಿರ್ವಹಣೆ → ಸಂಪಾದಿಸಿ → ತರಬೇತಿ ದಿನಾಂಕ ಮತ್ತು ಸಮಯ` — a date field plus two
  check boxes, **ಪೂರ್ವಾಹ್ನ** and **ಅಪರಾಹ್ನ**. Only one box can be ticked:
  ticking the second one clears the first, ticking the ticked one clears it
  again. Leaving the date empty uses the training's start date.
* The registration page shows both as a read-only card above the form
  (*“ಈ ದಿನಾಂಕ ಮತ್ತು ಸಮಯವನ್ನು ಸಂಸ್ಥೆಯೇ ನಿಗದಿಪಡಿಸಿದೆ”*) and the 18-field form is now
  16 fields; nothing about the participant's own details changed.
* `submit_participant_registration()` copies the training's date and session into
  `participant_registrations.attendance_date / attendance_time`, so every
  register, detail view, pre-test list and Excel export keeps showing them
  exactly where they were. Registrations that already exist keep their stored
  values, and an older page that still sends them is accepted when the training
  has neither.

Columns: `trainings.session_date` (date) and `trainings.session_slot`
(`''` / `ಪೂರ್ವಾಹ್ನ` / `ಅಪರಾಹ್ನ`, enforced by a check constraint) in
`supabase/migrations/20261212120000_training_session.sql`.

The printed institute line is **Bengaluru Urban** everywhere (sign-in brand,
sidebar card, page title, `README`), not “Bengaluru City”.

### Excel reports (real `.xlsx`, always available)

`ಪೂರ್ವ ಪರೀಕ್ಷೆ Excel ವರದಿ` and `ಅಂತ್ಯ ಪರೀಕ್ಷೆ Excel ವರದಿ` build the workbook in
the browser with the same OOXML + ZIP writer the registration export already
used — no library, no CDN, no server round-trip. Both buttons stay enabled with
zero rows: the workbook is still produced and carries *“ಯಾವುದೇ ದಾಖಲೆ ಇಲ್ಲ”*
instead of silently doing nothing.

* **Pre-Test report** — one sheet named after the training: serial, name, KGID,
  e-mail, training, status, answered count, total questions, one column per
  question (**ಪ್ರಶ್ನೆ 1 ಉತ್ತರ …**, the chosen option text — ten columns for the
  built-in paper, as many as the training's own paper has otherwise), start and
  submission time. Every student who opened the
  paper is exported even while the search box is showing an empty list.
* **Post-Test report** — three sheets: `ಅಂತ್ಯ ಪರೀಕ್ಷೆ` (one row per paper: status,
  correct/wrong, total questions, marks, percentage, result, submitted),
  `ಪ್ರಶ್ನೆ ವಿಶ್ಲೇಷಣೆ` (one row per option: question, option, students, percentage,
  correct flag) and `ಉತ್ತರಗಳು` (one column per question with the chosen option,
  marked ✔ or ✘).

Every sheet keeps a bold, frozen, navy heading row, an autofilter, column widths
and `inlineStr` cells, so Kannada survives the round trip and the file opens in
Excel, LibreOffice and Google Sheets. `tests/verify_admin_xlsx.py` opens both
workbooks with openpyxl and checks the sheets, headings and rows.

### Feedback

Four cards (students who submitted, question count, total answers, share of
*ಅತ್ಯುತ್ತಮ / ಅತಿ ಉತ್ತಮ*), an SVG donut of the real answer distribution with a
legend that shows counts and percentages (no hard-coded slices), a per-question
breakdown for ಭಾಗ-1 (rating bars) and ಭಾಗ-2 (option bars, with the *“percentages
may add up to more than 100%”* note on multiple-choice questions, and the written
answers listed with the student's name), and the list of every student who
submitted feedback — with both answer counts, the date and two buttons:
`ಪ್ರತಿಕ್ರಿಯೆ` (just the feedback) and `ಪೂರ್ಣ ವಿವರ` (the whole submission).
Students who did not submit feedback are never listed.

### Security

* Reading is unchanged: every table is protected by RLS, and the admin sees all
  rows only because `public.is_admin()` is true for that account.
* The **answer key** stays in `private.training_answer_keys`, which the browser
  role cannot read at all (`permission denied` — asserted in `tests/dbtest.py`).
  The question-level analysis and the ✔/✘ in a student's paper come from
  `public.admin_post_test_analysis(p_training_id)`
  (`supabase/migrations/20261210120000_admin_analytics.sql`): `security definer`,
  an explicit `is_admin()` check, `execute` revoked from `public`/`anon` and
  granted to `authenticated` only. A participant who calls it gets `42501
  not-admin` and no data; the key cannot be reached straight from a query.
* The RPC only reads. It writes nothing, so there is nothing to roll back, and
  the migration is a plain `create or replace` that can be re-run.

## Certificate approval — ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ

A passing participant no longer receives a certificate. They receive a *request*:

1. **Participant.** Stage 5 (and the dashboard card) offers
   `ಪ್ರಮಾಣಪತ್ರ ಕೋರಿಕೆ ಸಲ್ಲಿಸಿ`. After the click the screen shows
   `ಅನುಮೋದನೆ ಬಾಕಿ`, the submission time and the sentence *“Your certificate
   request has been submitted and is waiting for Principal approval.”*
   Nothing can be viewed, printed or downloaded while the request is pending.
   A rejection shows the reason verbatim; if the office has allowed it, the
   participant may ask again (the same row is reopened, `request_count` + 1).
2. **Principal.** Admin → `ಪ್ರಮಾಣಪತ್ರ ಅನುಮೋದನೆ` lists the requests
   (counts for total / pending / approved / rejected, search by name, e-mail or
   KGID, status filter). Below the pending list the same section carries
   **ಪ್ರಮಾಣಪತ್ರ ಪಟ್ಟಿ** — every request with its request date, decision date,
   status and certificate serial, its own pending/approved/rejected filter, and a
   button that opens an approved record. `ಪರಿಶೀಲಿಸಿ` opens the review panel with the participant, the
   training, the marks and the request date; the decision is
   `ಅನುಮೋದಿಸಿ` or `ತಿರಸ್ಕರಿಸಿ (ಕಾರಣ ಸಹಿತ)` with an optional reason. The admin
   dashboard also announces pending requests with a link to the section.
3. **After approval.** Only then does `certificates` get a row (serial
   `DTI-BNG-YYYY-NNNN`), and the participant's stage 5 shows the same design as
   before plus `ಪ್ರಮಾಣಪತ್ರ ಡೌನ್‌ಲೋಡ್ / ಮುದ್ರಿಸಿ`. If the browser still holds the
   old state, `↻ ಸ್ಥಿತಿ ನೋಡಿ / Refresh` reloads it.

Both writes are `security definer` RPCs, so the browser cannot approve anything,
and `certificate_requests` has a single policy — read your own row, or every row
if you are an administrator. Certificates are drawn in the browser from the
administrator's design, so no certificate file is ever written to the private
`certificate-assets` bucket: there is no early download link to protect, and the
bucket's four policies are untouched. Certificates issued before this workflow
existed are kept as they are (their rows are never rewritten) and are reused if
such a submission is ever approved.

`supabase/migrations/20261127150000_certificate_approval.sql` adds the table, its
policy, the three RPCs and the two-line change to `submit_assessment`. **Run it
before uploading this file.** Without it the portal keeps working exactly as
before (a passed participant sees the old certificate screen and the admin
section says which migration is missing), so a browser is never trapped.

## Participant details and Designation

The details stage and the first-sign-in form both use **Designation**
(`profiles.designation`); the old "Position" wording is gone. The details stage
asks for e-mail, name, KGID and designation, and the designation is written back
to the participant's own profile through the one column the student role may
update. `submit_assessment` already copies `profiles.designation` into
`submissions.designation` when the paper is marked — that column was simply not
being displayed before — so the certificate always has the designation without
any change to the marking RPC.

## Applying the migrations

Migrations are plain SQL, named for their applied version. On a fresh project they
can be run in order with the Supabase CLI:

```sh
supabase link --project-ref <project-ref>
supabase db push
```

They match the migrations applied to the live project — the only later
edits are comments (the principal's title), never SQL.
