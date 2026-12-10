# Campus Recruitment — product and build spec

**Scored Campus Recruitment**: a web app that runs a campus hiring drive from start to finish. Colleges send
students, students register and pick a track, sit a proctored online test like an NTA/NEET CBT, the best are
shortlisted, interviewed by panels, and offered a job.

Written 10 Dec 2026 from four documents the owner supplied: the **Technical** and **Marketing** sample question
papers and their answer keys. This page is the brief, the decisions, the exact test design, every screen, the API,
the data model and a checklist to build it. **"continue campus"** means: take the first unticked item in §19, do it,
tick it, and log it in `docs/project-log.md`.

The answer keys are marked **Confidential** ("for Super Admin and authorised reviewers only"). They're not in git
and must never be committed. They reach the system only through the question import, into a bank whose keys only
`campus-key:read` can see (§3).

---

## Contents

1. [What we're building](#1-what-were-building)
2. [What already exists and is reused](#2-what-already-exists-and-is-reused)
3. [Users, roles and permissions](#3-users-roles-and-permissions)
4. [Tenancy and identity](#4-tenancy-and-identity)
5. [The candidate's journey](#5-the-candidates-journey)
6. [The test, exactly](#6-the-test-exactly)
7. [Test-day rules: delivery, proctoring, autosave, submit](#7-test-day-rules)
8. [Scoring, merit list and shortlist](#8-scoring-merit-list-and-shortlist)
9. [Interviews](#9-interviews)
10. [Decisions and offers](#10-decisions-and-offers)
11. [Notifications](#11-notifications)
12. [Reports and analytics](#12-reports-and-analytics)
13. [Frontend: apps, routes and screens](#13-frontend-apps-routes-and-screens)
14. [API](#14-api)
15. [Data model](#15-data-model)
16. [Security and integrity](#16-security-and-integrity)
17. [Non-functional requirements](#17-non-functional-requirements)
18. [Testing](#18-testing)
19. [Build checklist](#19-build-checklist)
20. [Open questions for the owner](#20-open-questions-for-the-owner)

---

## 1. What we're building

### In scope (v1)

- **Drives.** A drive is one hiring campaign (for example "Scored Campus Hiring 2027, South India"). It has
  colleges, eligibility rules, tracks, a registration window, test sessions, interview rounds and offers.
- **Colleges and departments.** A master list. Each college has a three-character code and a placement-officer
  (TPO) contact.
- **Candidate registration.** A public drive page and a registration wizard. The candidate picks a **track**
  (Technical or Marketing) and, on Technical, a **language** (Python or Java). A Candidate ID in the format
  `CCCDDNNNN` is issued.
- **A practice test** in the real test screen, using the public sample paper, so nobody meets the interface for
  the first time on test day.
- **Proctored online test.** Fullscreen, tab and window switches recorded, warnings, auto-submit after the allowed
  warnings, per-candidate question order, autosave that survives bad Wi-Fi, a server-held timer, and a "Submitted"
  screen with no score.
- **Live monitor** for proctors: who's in, who's offline, warnings, time left, and actions (extend time, force
  submit, allow re-entry).
- **Automatic marking** with the platform's marking engine, a merit list per track, and a **shortlist** built from
  cut-offs.
- **Interviews.** Rounds (Technical, HR and so on), slots, panels, rubric scorecards, blind scoring and panel
  aggregates.
- **Decisions and offer letters.** Select, waitlist or reject, then a branded offer PDF that the candidate accepts or
  declines online.
- **Notifications** by email, SMS, WhatsApp and in-app at every step.
- **Reports.** Funnel, college-wise results, score distributions, question analysis, proctoring and interviewer
  calibration.

### Not in v1 (said plainly so nobody builds it by accident)

- Webcam or microphone proctoring, face matching, screen recording. The browser can't stop a second device. Lab
  invigilation covers that. See open question Q4.
- Coding questions with a code runner. The papers are MCQ, MSQ and Numerical only.
- Built-in video interviews. An online interview stores a meeting link (Meet, Zoom or Teams).
- A native mobile test. The test runs on a laptop or desktop only (§13.1). The candidate portal works on phones.
- Showing candidates their score. The papers say "After you submit, you will see only a Submitted message".

---

## 2. What already exists and is reused

Most of the hard machinery exists. The real new work is **test delivery** (attempts, autosave, proctoring), which
LS-94 planned but never built in this repo (`docs/load-testing.md`, `docs/integration-map.md`).

| Need | Already built | Where | How campus uses it |
| --- | --- | --- | --- |
| MCQ / MSQ / Numerical marking | Marking interpreter (LS-83), exact fractions | `server/src/assessment/marking.ts`, `rational.ts` | `markAttempt()` unchanged. MSQ is all-or-nothing because the campus rule has no `partialPerCorrectOption`. Numerical uses the key's `min`/`max` range. |
| Exam pattern as data | Pattern schema with checked totals (LS-82) | `server/src/assessment/pattern.ts`, `patterns.ts` | Three new patterns (§6.3). No engine change. |
| Rank, percentile, topic strengths | Results API (LS-97) | `server/src/assessment/results.ts`, `POST /assessment/results` | `computeResults()` per paper, then a small `rankDrive()` merges the Python and Java cohorts (§8.2). |
| Question bank with versions, review, import | LS-62 onwards | `migrations/0015_question_bank.sql`, `questionRepository.ts`, `questionImportRoutes.ts`, `QuestionBankView.tsx`, `ReviewQueueView.tsx` | New exam targets `CAMPUS_TECH` and `CAMPUS_MKT`, a topic tree per section (§6.5), CSV import of the samples. |
| Paper generation from a blueprint | QPG (LS-74), approval step | `paperGeneration.ts`, `PaperWizard.tsx`, `BlueprintDesigner.tsx`, `ApprovalStep.tsx` | Builds each drive's paper per track variant, then approve and lock. |
| Seeded shuffle that keeps passages together | Paper sets (LS-84) | `server/src/services/paperSets.ts` (`seedFrom`, `rngFrom`, `shuffled`, `keepPassagesTogether`) | Export these three helpers and seed per attempt instead of per set label (§6.6). |
| Question renderers and numeric keypad | LS-84 | `web/src/components/assessment/*` (`QuestionRenderer`, `NumericAnswer`, `ParagraphSet`, `responseModel`) | The test screen's question pane. `CandidatePreview.tsx` already shows a paper as a candidate sees it. |
| Slots with capacity, one live booking per kind | Admissions tests and interviews (ADM-039/040) | `admissionAssessmentRepository.ts` | Same locking rules for interview slots (§9.3). |
| Panel of evaluators with their own scores | Admissions panel (LS-421) | `admissionPanelRepository.ts` | Same model for interview panels, with a rubric added (§9.4). |
| Merit lists | Admissions | `web/src/views/admin/admissions/MeritListsPanel.tsx` | UI pattern for the shortlist screen. |
| Admit card with QR verify | Hall tickets (LS-360) | `hallTicketPdf.ts`, `hallTicketVerify.ts`, `publicHallTicketRoutes.ts` | Admit cards for test sessions, rendered from a snapshot, verified at the lab door. |
| Offer letter PDF with numbering and versions | LS-341 | `offerLetters.ts`, `numberingRepository.ts` | Same snapshot-per-version model, series `campus_offer_letter`, prefix `CO-`. |
| OTP sign-in | LS-43 | `src/auth/otp.ts`, `docs/parent-otp-signin.md` | Candidate portal sign-in by mobile OTP. |
| Email, SMS, WhatsApp, push, in-app | Notifications | `server/src/services/notifications/*` (Resend, MSG91, Meta WhatsApp, FCM) | Every campus message (§11). |
| Live updates | SSE `GET /events` (LS-437) | `server/src/services/liveEvents.ts` | Live monitor refetches on `campus.session.changed`. |
| Offline outbox | Teacher's register outbox (LS-172) | `web/apps/teacher/useOutbox.ts` | The model for the answer and event outbox (§7.6). |
| Load test harness | LS-91 | `npm run load:delivery --workspace server` | First real delivery API to point it at (§17). |
| Feature flags per tenant | LS-261 | `server/src/services/features.ts`, `featureGate` | New flag `campus_recruitment`, off for schools. |
| Consent and DPDP | 0023, DPDPA view | `migrations/0023_consent.sql`, `DPDPAComplianceView.tsx` | Registration consent and retention (§16). |
| Design system | Tokens, components | `web/src/index.css`, `web/src/components/common/*` (`ui.tsx`, `DataTable`, `StatTile`, `StatusTag`, `FilterBar`, `EntryDialog`, `QrCode`, `PrintPortal`, `ScoredWordmark`) | All new screens. No raw hex. |
| Audit log | Platform | `AuditLogView.tsx` and the server audit writer | Every key read, proctor action, re-mark and decision. |

---

## 3. Users, roles and permissions

Routes gate on a permission, never a role (CLAUDE.md rule 3). The roles below are bundles of permissions.

| Role (new, display name) | Who | Sees and does |
| --- | --- | --- |
| `campus_admin` "Recruitment admin (Super Admin)" | The hiring lead | Everything in the module, including answer keys and reopening an attempt. |
| `campus_coordinator` "Drive coordinator" | Recruitment team | Drives, colleges, candidates, sessions, shortlists, interview scheduling, offers. No keys. |
| `campus_proctor` "Proctor" | Invigilators in labs | Live monitor for sessions they're assigned to. Extend time, allow re-entry, force submit. |
| `campus_interviewer` "Interviewer" | Panel members | Only "My interviews": their slots, the candidate brief, their own scorecard. |
| `examiner` (existing) "Question reviewer" | Subject experts | Question bank review. With `campus-key:read` granted, the authorised reviewers the key PDFs mention. |
| `candidate` (new) | Students | The candidate app: their registration, practice, test, interviews, offer. |

New permissions, added to `PERMISSIONS` in `server/src/rbac/permissions.ts` in the existing `noun:verb` style:

| Permission | Allows | Roles |
| --- | --- | --- |
| `campus:manage` | Drives, colleges, departments, settings, sessions, papers for a drive | admin, coordinator |
| `campus-candidate:read` | Candidate list and 360 view | admin, coordinator, proctor (own sessions only) |
| `campus-candidate:manage` | Eligibility, edits, withdrawals, bulk messages | admin, coordinator |
| `campus-key:read` | Answer keys, key notes, per-question correctness in results | admin, granted examiners |
| `campus-test:proctor` | Live monitor and proctor actions | admin, coordinator, proctor |
| `campus-test:reopen` | Reopen a submitted attempt | admin only |
| `campus-result:read` | Merit list, section scores, analytics | admin, coordinator |
| `campus-shortlist:manage` | Build, apply and publish shortlists | admin, coordinator |
| `campus-interview:manage` | Rounds, rubrics, slots, panels, bookings | admin, coordinator |
| `campus-interview:score` | Score interviews they're on the panel for | interviewer, admin, coordinator |
| `campus-decision:make` | Final select, waitlist or reject | admin |
| `campus-offer:issue` | Offer templates, issue, withdraw | admin, coordinator |
| `campus-test:attempt` | Start, answer and submit their own attempt | candidate |
| `campus:self` | Own registration, admit card, bookings, offer | candidate |

Question bank and papers keep their existing permissions: `question:author`, `question:review`, `paper:generate`,
`paper:approve`.

**Scope rules.** A proctor sees only sessions in `campus_session_proctors`. An interviewer sees only bookings on
slots where they're a panelist. Both are enforced in the repository query, the way `scopeRules.ts` scopes teachers
to their sections, and both get a negative isolation test (§18).

`APP_ACCEPTS` in `web/apps/shared/appSignIn.ts` gains `campus: ['candidate']`. Staff use the console.

---

## 4. Tenancy and identity

- **The tenant is the recruiting organisation** (Scored first). Colleges, drives, candidates, attempts and offers are
  tenant-scoped rows with `tenant_id`, the RLS policy from `0001_foundation.sql`, composite foreign keys on
  `(tenant_id, id)`, and every query inside `withTenant()`. If Scored later runs drives for client companies, each
  client is a tenant. See Q5.
- **One identity system**, the foundation's (`docs/integration-map.md`). A candidate is a `users` row with the
  `candidate` role, keyed `(tenant_id, lower(email))`. Their mobile is the OTP sign-in key.
- **Test-day sign-in** is separate from portal sign-in, because phones are usually banned in exam labs: Candidate ID
  plus date of birth plus the **session code** the proctor reads out at start time. It gives a token that carries
  only `campus-test:attempt`, for that one session, and expires at the session's end. See Q6.
- The module sits behind the `campus_recruitment` feature flag. Schools never see it.

---

## 5. The candidate's journey

```mermaid
stateDiagram-v2
  [*] --> registered: submits registration
  registered --> eligible: passes eligibility (auto or manual)
  registered --> ineligible: fails eligibility
  registered --> withdrawn: candidate withdraws
  eligible --> scheduled: assigned to a test session (admit card issued)
  scheduled --> tested: attempt submitted (manual, time up, or violations)
  scheduled --> absent: session closed with no attempt
  tested --> shortlisted: shortlist applied and published
  tested --> not_shortlisted
  shortlisted --> interviewing: booked into round 1
  interviewing --> interviewing: passes round n, booked into n+1
  interviewing --> rejected: fails a round or no-show
  interviewing --> selected: final decision
  interviewing --> waitlisted
  waitlisted --> selected
  waitlisted --> rejected
  selected --> offered: offer issued
  offered --> accepted
  offered --> declined
  offered --> expired: deadline passed
  accepted --> [*]
```

`campus_registrations.stage` holds the current state. Every change writes a row to `campus_stage_history` with who,
when and why. The candidate's home screen draws this as a timeline (§13.2). A candidate sees **pass or fail only**
for the shortlist and interviews, never marks.

### Eligibility

Set per drive, checked automatically at registration and re-checkable in bulk:

| Rule | Example |
| --- | --- |
| Passing years | 2026, 2027 |
| Degrees and departments per track | Technical: B.E./B.Tech CSE, IT, ECE, MCA. Marketing: MBA, BBA, any B.Com |
| Minimum aggregate | 60% or CGPA 6.0, with the conversion rule stated on the form |
| Active backlogs | At most 0 |
| Colleges | Only the drive's colleges |

A failed rule shows the candidate which rule failed. A coordinator can override with a reason, which is audited.

### Candidate ID: `CCCDDNNNN`

| Part | Meaning | Rule |
| --- | --- | --- |
| `CCC` | College code | Three upper-case letters or digits from the college master, for example `SRM` |
| `DD` | Department code | Two digits from the department master, for example `01` CSE, `02` IT, `03` ECE, `11` MBA |
| `NNNN` | Serial | Four digits, allocated per college and department from `numberingRepository`, `0001` to `9999` |

Example: `SRM010042`. Unique per tenant and kept across drives, so a student who registers again keeps their ID.
Confirm the meaning of `DD` (Q3).

---

## 6. The test, exactly

### 6.1 Common to both tracks

From the sample papers:

| Item | Value |
| --- | --- |
| Total | 70 questions, 120 marks |
| Domain questions | 50 × 2 marks = 100 |
| Communication | 20 × 1 mark = 20 |
| Question types | MCQ (`single_correct`), MSQ (`msq`), Numerical (`numeric`) |
| Negative marking | None. Unattempted and wrong both score 0. |
| MCQ | Exactly one correct option |
| MSQ | Select every correct option. Marks only if the full set is right, no partial credit. |
| Numerical | Type the number only. Exact, unless the key gives a range (for example "accept 3.4 to 3.6") |
| Order | Different for every candidate (§6.6) |
| Mode | Fullscreen. Leaving fullscreen or switching tabs or windows is recorded, and the test auto-submits after the allowed warnings. |
| Saving | Autosave. After submit, only a "Submitted" message. |
| Duration | **Not in the papers.** Proposed 90 minutes, one clock, free navigation (Q1). |
| Calculator | None. Rough sheets in the lab. Technical Q15 (62⁷ in trillions) is hard without a calculator: reword it or allow one (Q9). |
| Language | English only (migration 0204) |

### 6.2 Sections

**Technical track** (each candidate sees 70 questions: Section B in their own language only)

| Section | Id | Questions | Marks each | Marks | MCQ | MSQ | NUM | Topics |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: System Design | `system_design` | 30 | 2 | 60 | 19 | 6 | 5 | Scaling, caching, queues, CAP, databases, APIs, reliability, estimation |
| B1: Programming and OOP (Python) | `prog_python` | 10 | 2 | 20 | 6 | 2 | 2 | Python language, OOP |
| B2: Programming and OOP (Java) | `prog_java` | 10 | 2 | 20 | 6 | 2 | 2 | Java language, OOP, collections |
| C: Database, Operating Systems and Data Structures | `db_os_ds` | 10 | 2 | 20 | 7 | 2 | 1 | DBMS/SQL 6, OS 2, DS 2 |
| D: Communication | `communication` | 20 | 1 | 20 | 15 | 3 | 2 | Grammar, vocabulary, comprehension passage (3 questions), email etiquette, interview skills |
| **Total** | | **70** | | **120** | 47 | 13 | 10 | |

**Marketing track**

| Section | Id | Questions | Marks each | Marks | MCQ | MSQ | NUM | Topics |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A: Marketing Plan and Product Management | `marketing_plan_pm` | 30 | 2 | 60 | 20 | 4 | 6 | 4Ps, STP, PLC, BCG, CAC/LTV, break-even, pricing, GTM, funnel, TAM, MVP, prioritisation |
| B: Digital Marketing, Principles, Materials, Negotiation and People Management | `digital_principles_people` | 20 | 2 | 40 | 12 | 6 | 2 | Digital (SEO/SEM, VFX, SFX) 6, principles 5, material management 3, negotiation 3, people management 3 |
| C: Communication | `communication` | 20 | 1 | 20 | 15 | 3 | 2 | Same as Technical D |
| **Total** | | **70** | | **120** | 47 | 13 | 10 | |

The type mix in each section is fixed, so every day's paper is the same shape. The communication section is the same
bank and blueprint in both tracks, so communication scores compare across tracks.

### 6.3 Patterns (code, in the `patterns.ts` format)

Three patterns. Python and Java are separate patterns that differ only in Section B. That keeps the engine unchanged:
each attempt is marked against its own pattern.

```ts
// server/src/assessment/campusPatterns.ts
const campusRule = {
  // Full marks of the question when correct, nothing otherwise: no negative marking, MSQ all or nothing.
  campus_mark: { correct: { ofMarks: '1' }, incorrect: { points: '0' } },
};
const campusRules = { single_correct: 'campus_mark', msq: 'campus_mark', numeric: 'campus_mark' } as const;

const slotsOf = (mcq: number, msq: number, num: number, marks: number) => [
  { count: mcq, marks, types: ['single_correct'] },
  { count: msq, marks, types: ['msq'] },
  { count: num, marks, types: ['numeric'] },
];

const communication = { id: 'communication', name: 'Communication', slots: slotsOf(15, 3, 2, 1) };

const technical = (code: 'CAMPUS_TECH_PY' | 'CAMPUS_TECH_JAVA', language: 'Python' | 'Java') => ({
  code,
  year: 2027,
  name: `Scored Campus Recruitment 2027 — Technical (${language})`,
  durationMinutes: 90, // Q1
  navigation: 'free',
  calculator: 'none', // Q9
  totalQuestions: 70,
  totalMarks: 120,
  markingRules: campusRule,
  rules: campusRules,
  sections: [
    { id: 'system_design', name: 'Section A: System Design', slots: slotsOf(19, 6, 5, 2) },
    {
      id: language === 'Python' ? 'prog_python' : 'prog_java',
      name: `Section B: Programming and OOP (${language})`,
      slots: slotsOf(6, 2, 2, 2),
    },
    { id: 'db_os_ds', name: 'Section C: Database, Operating Systems and Data Structures', slots: slotsOf(7, 2, 1, 2) },
    { ...communication, name: 'Section D: Communication' },
  ],
  source: 'Scored Campus Recruitment Technical sample paper and answer key, received 10 Dec 2026',
});

export const CAMPUS_PATTERNS = [
  technical('CAMPUS_TECH_PY', 'Python'),
  technical('CAMPUS_TECH_JAVA', 'Java'),
  {
    code: 'CAMPUS_MKT',
    year: 2027,
    name: 'Scored Campus Recruitment 2027 — Marketing',
    durationMinutes: 90,
    navigation: 'free',
    calculator: 'none',
    totalQuestions: 70,
    totalMarks: 120,
    markingRules: campusRule,
    rules: campusRules,
    sections: [
      { id: 'marketing_plan_pm', name: 'Section A: Marketing Plan and Product Management', slots: slotsOf(20, 4, 6, 2) },
      {
        id: 'digital_principles_people',
        name: 'Section B: Digital Marketing, Principles, Materials, Negotiation and People Management',
        slots: slotsOf(12, 6, 2, 2),
      },
      { ...communication, name: 'Section C: Communication' },
    ],
    source: 'Scored Campus Recruitment Marketing sample paper and answer key, received 10 Dec 2026',
  },
].map(definePattern);
```

`definePattern` checks that the sections add up to 70 and 120, so a typo fails at start-up, not on test day. Add
them to `PATTERNS` and add `EXAM_CONFIGS` entries joining each to its topic tree.

### 6.4 Answer keys

- MCQ key: the bank option label, for example `D`.
- MSQ key: the set of labels, for example `B, C, D`. A candidate's set must equal it exactly.
- Numerical key: `question_numeric_answers.min_value` and `max_value` (the key's `min`/`max` in `marking.ts`). Exact answers have `min_value = max_value`. From the samples:
  Technical Q15 is 3.4 to 3.6 and Q21 is 43 to 43.2. Every other numerical answer is exact.
- The key's **note** (the working, for example "8,640,000 / 86,400 s = 100") is stored as the question's solution.
  It goes in `question_versions.solution`. It's shown to `campus-key:read` holders and, for the practice paper only, to candidates after a practice attempt.

### 6.5 Question bank layout

Exam targets `CAMPUS_TECH` and `CAMPUS_MKT`. Communication questions carry both. Topic tree:

| Subject | Topics |
| --- | --- |
| System Design | Scalability, load balancing, caching, CDN, queues and pub/sub, databases (sharding, replicas, NoSQL), consistency and CAP, APIs and gateways, reliability (circuit breaker, SPOF, availability maths), capacity estimation, real-time protocols |
| Python | Types and built-ins, operators, collections, strings and slicing, comprehensions, OOP |
| Java | Program structure, types, operators, control flow, interfaces and inheritance, strings, collections |
| DBMS | SQL clauses, joins, keys, ACID, normalisation |
| Operating Systems | Scheduling, deadlock, memory |
| Data Structures | Complexity, linear and non-linear structures, searching |
| Communication | Grammar, vocabulary, reading comprehension, punctuation, business email, idioms, interview skills, listening |
| Marketing Plan and PM | Marketing mix, STP, PLC, BCG, unit economics (CAC, LTV, break-even), pricing, GTM, funnel, segmentation, SMART goals, positioning, prioritisation (MoSCoW), MVP, KPIs, TAM, personas, competitive response |
| Digital Marketing | SEO/SEM, paid metrics (CPC, CTR), organic channels, VFX and SFX in promo video |
| Marketing Principles | Marketing concept, USP, brand equity, PESTLE, market share |
| Marketing Material Management | Collateral, version control, asset practices |
| Negotiation | BATNA, interests over positions, behaviours |
| People Management | Delegation, conflict, motivation |

**The sample papers are public, so they can't be the live paper.** Import the sample questions with the tag
`campus_sample`, use them only for the **practice paper**, and exclude that tag from live paper generation. The live
bank needs at least 3× each section's count per type per drive (for example 57 System Design MCQs) so that papers on
different days don't repeat. Batches go through the existing AI-draft-then-review flow (`question:review`).

### 6.6 Per-candidate order

When an attempt starts, the server fixes and stores the candidate's order in `campus_attempt_questions`:

1. Sections stay in pattern order (A, B, C, D).
2. Questions are shuffled within their section with `shuffled(ids, rngFrom(seedFrom(`${attemptId}:${sectionId}:order`)))`.
3. A passage's questions (Communication Q55–57) stay together, in their original order, at the place the first one
   landed (`keepPassagesTogether`).
4. MCQ and MSQ options are shuffled per candidate with seed `${attemptId}:${questionId}:options`, except questions
   flagged `fixed_option_order` (for example "All of the above").
5. The client shows options as A, B, C, D **by position** but sends back the bank's own option label. Responses stay
   in the key's label space, so `markAttempt` needs no change and a leaked screenshot's letters don't match the key.

Stored, not recomputed, so a resume, a proctor's view and a dispute all see exactly what the candidate saw.

---

## 7. Test-day rules

These are the rules the screens in §13.3 and the API in §14.3 must enforce. Where the client and server disagree,
**the server wins**.

### 7.1 Before the test

- **System check** (`/campus/system-check`, also run on the test-day sign-in page): a supported browser (latest two
  major versions of Chrome or Edge, or latest Firefox; Safari is refused because its fullscreen and visibility
  events are unreliable), Fullscreen API available, a viewport of at least 1024 × 640, no touch-only device, cookies
  and `localStorage` writable, a round trip to `GET /health` under 1.5 s, and the clock within 2 minutes of the
  server's (else a warning: the timer uses server time anyway).
- **Admit card**: session date, reporting time, window start and end, lab or room, Candidate ID, photo, track and
  language, instructions, and a QR code verified at the lab door (`/campus-verify/:token`).

### 7.2 Starting

1. Candidate signs in with Candidate ID, date of birth and session code (§4). Five wrong codes lock the candidate
   out of that session for 10 minutes.
2. The code is accepted only between `window_start` and `window_end − duration`, so a late starter still gets the
   full clock (configurable: `late_start_policy` = `full_time` or `window_end`, Q1).
3. **Instructions** page: the paper's own instructions, the section table, the palette legend, the warning count, and
   a checkbox "I have read and understood the instructions". Start is disabled until it's ticked.
4. **Start** requests fullscreen from that click (the browser needs a user gesture), then calls
   `POST /campus/attempts/start`. The server creates the attempt, fixes the order (§6.6), sets
   `deadline_at = now + duration` (plus any session extension), and returns the questions **without keys**.
5. One attempt per registration per session (unique index). Calling start again returns the same attempt: that's
   the resume path.

### 7.3 Navigation and the palette (NTA-style)

- Free navigation within and across sections. Section tabs show `answered / total`.
- **Palette statuses**:

| Status | Meaning | Shape (colour from theme tokens) |
| --- | --- | --- |
| Not visited | Never opened | Grey square |
| Not answered | Opened, no answer | Red square (`status-red`) |
| Answered | Has an answer | Green square (`status-green`) |
| Marked for review | No answer, flagged | Violet circle (`status-violet`, a new token added to `index.css` and the mobile tokens together) |
| Answered and marked for review | Has an answer, flagged | Violet circle with a green tick. **Is marked** like any answered question. |

- Buttons: **Previous**, **Clear response**, **Mark for review & next**, **Save & next**. With autosave, "Save & next"
  is "next", but the label stays because candidates know it from NTA exams.
- Keyboard: `←`/`→` previous and next; `1`–`4` choose option 1–4 (toggle for MSQ); `M` mark for review. Shortcuts are
  off while focus is in the numeric input.
- The question header shows the number in the candidate's order, the type ("Single correct", "Select all that apply",
  "Numerical: type the number"), and the marks. A passage stays pinned on the left for its questions.

### 7.4 Timer

- The server's `deadline_at` is the truth. Every API response carries `serverTime`. The client keeps
  `skew = serverTime − Date.now()` (median of the last 5) and shows `deadline_at − (Date.now() + skew)`.
- Warnings at **10, 5 and 1 minute** left: a toast plus the timer turning amber, then red.
- At zero the client flushes the outbox and calls submit with `reason: 'time_up'`. If the client never does (closed
  laptop), the server's job submits it (§7.8).

### 7.5 Proctoring: violations, warnings and auto-submit

Recorded events (`campus_attempt_events.kind`):

| Event | Detected by | Counts as a violation? |
| --- | --- | --- |
| `fullscreen_exit` | `fullscreenchange` with no fullscreen element | **Yes** |
| `tab_hidden` | `visibilitychange` to `hidden` | **Yes** |
| `window_blur` | `blur` on `window` lasting more than 2 s | **Yes** |
| `copy`, `cut`, `paste`, `context_menu`, `print_attempt`, `devtools_key` (F12, Ctrl+Shift+I/J/C, Ctrl+U) | Key and clipboard listeners; the action is blocked | No, logged only |
| `second_client` | Another device or tab resumed this attempt (§7.7) | No, flagged to the proctor |
| `offline`, `online` | `navigator.onLine` and failed saves | No |
| `resumed` | Start called on an in-progress attempt | No |
| `warning_issued`, `auto_submitted`, `time_extended`, `reentry_allowed`, `force_submitted`, `reopened` | Server | — |

Rules:

- Events within **2 seconds** of each other are **one violation**. Pressing Esc fires `fullscreen_exit`, then `blur`,
  then `tab_hidden`: that's one, not three.
- Allowed warnings per drive: `max_warnings`, default **2**, range 0–5 (Q2). Violation 1 shows "Warning 1 of 2",
  violation 2 shows "Warning 2 of 2: one more and your test is submitted", violation 3 auto-submits with
  `reason: 'violations'`.
- **The server counts.** The client sends events. The server dedupes, counts, writes `warning_issued` and, at the
  limit, submits. The response tells the client what happened. A tampered client that sends nothing still shows up:
  the attempt has no heartbeat while away, and the proctor sees it.
- After a warning, the screen is covered by a blocking overlay: what happened, the count, and a
  **Return to fullscreen** button. The test can't be used until fullscreen is back. The clock keeps running.
- A proctor can **allow re-entry** (reset the count to 0, with a reason) for a genuine accident, such as an OS update
  dialog. It's audited.
- Deterrents, not guarantees: text selection off in the question pane, the copy, paste and right-click listeners
  above, `@media print` hiding the paper, and a faint diagonal watermark of the Candidate ID and the time over the
  question pane, so a phone photo of the screen can be traced.

### 7.6 Autosave and bad Wi-Fi

- Every answer change goes into an **outbox** (`localStorage`, key `campus-outbox:<attemptId>`) with a rising
  `seq`. A sender batches the outbox to `PUT /campus/attempts/:id/answers` **800 ms** after the last change, and at
  least every **30 s** as a heartbeat (an empty batch).
- The server upserts each answer only if its `seq` is higher than the stored one, so a late retry can't overwrite a
  newer answer. It answers `{ savedSeq, serverTime, deadlineAt, status, warnings }`, and the client drops outbox
  entries up to `savedSeq`.
- Header status: **"All answers saved"**, **"Saving…"**, or **"Offline: your answers are kept on this computer and
  will be sent when the connection returns"**. Retries back off 1, 2, 4, 8 s, capped at 15 s.
- Events (§7.5) use the same outbox and endpoint pattern (`POST …/events`).
- `timeSpentMs` per question is accumulated client-side and sent with each save, for analytics (§12) only. It
  never affects marks.

### 7.7 Resume, refresh and a second device

- Refresh or crash: the candidate signs in again with the same code, start returns the same attempt with the saved
  answers, the stored order and the same deadline. The time lost isn't refunded unless a proctor extends.
  Unsent outbox entries from that browser are replayed first.
- Each start or resume issues a new `clientId`. Saves carrying an older `clientId` get `409 superseded_client`, and
  that older screen shows "This test was opened on another computer" and stops. The proctor sees `second_client`.

### 7.8 Submitting

- **Manual**: Submit (in the palette footer) opens a dialog with a per-section table of answered, not answered,
  marked for review and not visited, a warning if anything is unanswered, and **Submit test** / **Go back**. On
  confirm, flush the outbox, then `POST …/submit { reason: 'manual' }`.
- **Time up** and **violations**: as above, automatically.
- **Server backstop**: a job every minute (in `server/src/jobs/`) submits every `in_progress` attempt past
  `deadline_at + 60 s` grace, with `reason: 'time_up'`, using the answers it holds.
- Submit is idempotent: a second call returns the same result.
- Answers received after `deadline_at + 60 s`, or after submit, get `409 attempt_closed` and aren't stored.
- **After submit** the candidate sees only: "Submitted", their name, Candidate ID, the submitted time, and "You can
  close this window." Fullscreen is released. No score, no answers, no key, here or anywhere in the candidate app.

### 7.9 Practice test

- `/campus/practice`: the sample paper (tag `campus_sample`) for the candidate's track and language, in the same
  screen with the same palette, timer and fullscreen.
- Proctoring events are shown as warnings but **never auto-submit**. Scored on submit, and the candidate sees their
  score, each question's correct answer and the key's note, because the sample is public anyway.
- Unlimited attempts. Practice attempts are flagged `is_practice` and never appear in results.

---

## 8. Scoring, merit list and shortlist

### 8.1 Marking

On submit, in the same transaction that closes the attempt, the server runs
`markAttempt(pattern, paper, responses)` and stores `campus_attempt_results`: total (exact rational text and display
value), per-section scores, outcome counts, and `key_version` (the highest `question_versions` version used). Nothing
is shown to the candidate.

### 8.2 Merit list

Per drive and track. Python and Java candidates are one Technical merit list: both are out of 120.
`rankDrive(results)` applies LS-97's rules to the merged cohort: equal totals share a rank and the next rank is
skipped, and percentile is the share of the cohort at or below. Sectional ranks are given for A, C and D across the
track, and for B within the language. Default sort: rank, then Candidate ID. No hidden tie-breaks (Q12).

Columns: rank, Candidate ID, name, college, department, language, each section's score, total, percentile, warnings,
submit reason (manual, time up, violations), time taken. `campus-key:read` holders can open a candidate's paper with
each answer and correctness. Others see scores only.

### 8.3 Key corrections and re-marking

If a key is wrong (found by a reviewer or a candidate challenge), the reviewer publishes a new question version. The
admin presses **Re-mark** on the drive. All attempts are re-marked against the new key, the screen shows how many
totals and ranks changed, and it's audited. A published shortlist isn't changed automatically: the admin sees "N
candidates would now cross the cut-off" and decides.

### 8.4 Shortlist rules

Per drive and track:

| Rule | Example |
| --- | --- |
| Overall cut-off | Total ≥ 66 / 120 |
| Section minimums | Communication ≥ 10 / 20; System Design ≥ 24 / 60 |
| Top N | Top 150 overall. **Ties at the boundary are all included.** |
| College quota (optional) | At most 30 per college, best first |
| Exclusions | Submit reason `violations` excluded unless a proctor cleared it |

The screen previews the count overall and per college as rules change. **Apply** writes `shortlisted` or
`not_shortlisted` to each `tested` registration. **Publish** sends the notifications (§11). Apply can be redone until
publish. After publish, only single-candidate changes with a reason.

---

## 9. Interviews

### 9.1 Rounds

Per drive and track, ordered. Defaults (Q8):

| Track | Round 1 | Round 2 |
| --- | --- | --- |
| Technical | Technical interview (45 min) | HR interview (30 min) |
| Marketing | Domain interview (45 min) | HR interview (30 min) |

A round has a name, kind (`technical`, `domain`, `hr`, `managerial`, `group_discussion`), duration, mode, rubric,
pass mark, and minimum panel size. Passing round *n* is needed to book round *n + 1*.

### 9.2 Default rubrics (1–5 per criterion, weights sum to 100)

Scale anchors shown next to every criterion: 1 Poor, 2 Below expectations, 3 Meets expectations, 4 Strong,
5 Exceptional.

| Technical interview | Weight | Domain interview (Marketing) | Weight | HR interview | Weight |
| --- | --- | --- | --- | --- | --- |
| Problem solving | 25 | Marketing fundamentals | 25 | Communication | 25 |
| CS fundamentals (DB, OS, DS) | 25 | Product thinking | 20 | Attitude and ownership | 25 |
| Programming in chosen language | 20 | Digital marketing | 15 | Team fit | 20 |
| System design | 15 | Negotiation and persuasion | 20 | Career goals and motivation | 15 |
| Communication | 15 | Communication | 20 | Flexibility (location, shifts) | 15 |

Weighted score out of 100 = Σ (criterion score ÷ 5 × weight). Plus a recommendation (**Strong hire**, **Hire**,
**Hold**, **No hire**) and comments (required for Hold and No hire). Rubrics are editable per round before the first
scorecard is submitted, then locked.

### 9.3 Slots and bookings

- **Bulk create**: date, start and end time, slot length, number of parallel panels, mode (`in_person` with a room, or
  `online` with a meeting link per panel), and panelists per panel.
- Capacity is 1 per slot per panel. The slot row is locked while a booking is counted (the admissions rule), so two
  candidates can't take the last place.
- **Booking**: the coordinator assigns (single or bulk, filling slots in rank order) or opens slots to candidates,
  who pick one in the app. One live booking per round per candidate. Moving a booking cancels the old one in the same
  transaction. Candidates can reschedule until `reschedule_cutoff_hours` (default 12) before the slot.
- After the slot: `attended` (automatic when a scorecard is submitted) or `no_show` (marked by a panelist or the
  coordinator). A no-show can be rebooked once, then the candidate is rejected for that round.

### 9.4 Scorecards and panels

- Every panelist scores on their own. **Blind until submitted**: a panelist can't see the others' scorecards until
  they've submitted their own.
- A scorecard can be edited until the round's decision is recorded. Every edit is versioned.
- **Panel result**: mean weighted score, recommendation counts, and a suggested outcome: **pass** if the mean is at or
  above the pass mark (default 60) and most panelists said Hire or Strong hire. The decider records pass, fail or hold
  per candidate (single or bulk). Overriding the suggestion needs a reason.
- **The interviewer's candidate brief** shows the profile, resume (PDF viewer), track and language, test **section
  scores and rank** (not answers), earlier rounds' panel results, and their own past notes. Contact details are hidden
  from interviewers.

---

## 10. Decisions and offers

- **Final decision** after the last round: `selected`, `waitlisted` or `rejected`, by `campus-decision:make`. Bulk,
  with a reason when it goes against the panel. A waitlisted candidate can be promoted while the drive is open.
- **Offer template** per drive and role: role title, CTC (annual, INR, with an optional breakup table), location,
  joining date, probation, terms text, acceptance deadline, signatory name and signature image, company logo.
- **Issue** (single or bulk to selected candidates). Each offer is a snapshot row with a number from
  series `campus_offer_letter` (`CO-00001`), versioned like `offerLetters.ts`: a reissue supersedes the old one, and
  the PDF is rendered from the snapshot on every download.
- **Candidate response**: the offer page shows the PDF with **Accept** and **Decline**. Accept asks them to type their
  full name exactly as registered and tick "I accept this offer". Decline asks for a reason (optional). Both are final
  unless the admin reopens. The deadline expires the offer automatically (nightly job).
- **Withdraw** an offer with a reason. The candidate is notified.

---

## 11. Notifications

Each message goes through the existing dispatcher, logged per channel. Email always, SMS and WhatsApp where the drive
enables them, in-app always. **SMS in India needs DLT-registered templates and a sender ID; WhatsApp needs approved
templates** (Q11). The wording below is the template body. `{…}` are fields.

| Event | When | Text |
| --- | --- | --- |
| Registration received | On submit | "You're registered for {drive}. Your Candidate ID is {candidateId}. Track: {track}{, language}." |
| Eligibility result | On check | Eligible: "You're eligible for {drive}. We'll send your test date soon." Ineligible: "You're not eligible for {drive}: {rule}." |
| Admit card ready | Session assigned | "Your test is on {date}, reporting at {time}, at {venue}. Download your admit card: {link}" |
| Test reminder | 24 h and 1 h before | "Reminder: your {drive} test starts at {time} on {date}, {venue}. Bring your admit card and college ID." |
| Test submitted | On submit | "We've received your test for {drive}, submitted at {time}." |
| Shortlist published | Publish | Shortlisted: "You're shortlisted for interviews in {drive}. Book your slot: {link}". Not: "Thank you for taking the {drive} test. You haven't been shortlisted this time." |
| Interview booked or moved | On booking | "{round}: {date} {time}, {mode: room or link}." |
| Interview reminder | 24 h and 1 h before | Same as above with "Reminder:". |
| Round result | Decision recorded | Pass: "You've cleared {round}. Next: {nextRound}." Fail: "Thank you for interviewing. You won't be moving forward this time." |
| Offer issued | Issue | "Congratulations, you've been offered {role}. View and respond by {deadline}: {link}" |
| Offer reminder | 48 h before deadline | "Your offer expires on {deadline}." |
| Offer withdrawn | Withdraw | "Your offer for {role} has been withdrawn. {reason}" |

TPOs get a daily digest per college during a drive: registered, eligible, tested, shortlisted, selected counts. They
don't get individual scores.

---

## 12. Reports and analytics

All filterable by drive, track, college, department and date, exportable as CSV or XLSX through the existing export
button, and readable with `campus-result:read`.

1. **Funnel**: registered → eligible → scheduled → tested → shortlisted → interviewed (per round) → selected →
   offered → accepted, with counts and conversion between each step. Per college and overall.
2. **College report**: per college, the funnel plus the average, median and highest score. A PDF version for the TPO
   has counts and names of shortlisted and selected candidates only.
3. **Score distributions**: total and per-section histograms, mean, median, standard deviation, and the cut-off line.
4. **Question analysis** (for reviewers, `campus-key:read`): per question, the share correct (difficulty), the
   discrimination index (top 27% minus bottom 27% share correct), the share unattempted, the median time spent, and
   option choice counts. Flags: share correct under 20%, discrimination under 0.1, or a distractor chosen more than
   the key. That's the signal for a key challenge or a reword.
5. **Proctoring**: per session and candidate, violations by kind, warnings, auto-submits, second-client flags,
   offline minutes, and proctor actions with reasons.
6. **Interviewer calibration**: per interviewer, the number scored, their mean weighted score against the panel mean,
   and the spread. Flags anyone more than 15 points off the panel mean on average.
7. **Time to offer**: registration to offer, per stage.

---

## 13. Frontend: apps, routes and screens

### 13.1 Apps and conventions

| App | Path | Who | Built as |
| --- | --- | --- | --- |
| **Candidate app** (new) | `web/apps/campus/` → `dist/campus`, served at `/campus/` | Candidates | New entry in `WEB_APPS` in `web/vite.config.ts`, `dev:campus` on port **3005**, `APP_ACCEPTS.campus = ['candidate']` |
| **Console module** (new) | `web/src/views/admin/campus/` | Admin, coordinator, proctor, interviewer, reviewer | New "Campus Recruitment" sidebar group, shown when the `campus_recruitment` flag is on and the user holds any `campus*` permission |

Conventions for both:

- React 19, Vite 6, Tailwind 4. Colours, type and spacing from `web/src/index.css` tokens only. No raw hex, `rgb()` or
  `hsl()`.
- API calls through `web/src/lib/api`, with types in `lib/api/types.ts`. The app shell, session and query helpers
  come from `web/apps/shared` (`webApp.tsx`, `appSession.ts`, `appQuery.tsx`, `AppSignInForm.tsx`,
  `AppErrorBoundary.tsx`).
- Every screen has loading, empty and error states, and none shows an invented record.
- Logic in pure model files next to the screens (`*Model.ts`), tested with the web harness, the same way as
  `examDeskModel.ts` and `pickerModel.ts`.
- Accessibility: every control is reachable by keyboard, has a visible focus ring and a label, colour is never the
  only signal (palette statuses also differ by shape), and contrast meets WCAG AA.
- English only.
- **Test screens** (`/campus/test/*`, `/campus/practice/*`) need at least 1024 × 640 and a non-touch device. Smaller
  screens see "Open this on a laptop or desktop" with the system check. The **portal screens** work from 360 px wide.

### 13.2 Candidate app screens (`/campus/`)

| Route | Screen | Contents and actions | API |
| --- | --- | --- | --- |
| `/campus/d/:driveSlug` | **Drive page** (public) | Company logo, drive name, roles and CTC band, locations, eligibility table, tracks with section tables (§6.2), key dates, colleges, **Register** and **Sign in** | `GET /public/campus/drives/:slug` |
| `/campus/register/:driveSlug` | **Registration wizard** (public, 5 steps, progress bar, back without losing input, draft kept in `sessionStorage`) | **1 Personal**: full name (as on college ID), email, mobile with OTP verify, date of birth, gender (optional). **2 Academic**: college (search, the drive's only), department, degree, passing year, aggregate (% or CGPA with a toggle), active backlogs. Eligibility is checked as they type, with the failing rule named. **3 Track**: two cards, Technical or Marketing, each with its section table. Technical asks Python or Java with "You can change this until {registration close}". **4 Documents**: resume PDF up to 2 MB, photo JPG or PNG up to 500 KB with a crop-to-passport preview (reuse `PhotoCapture.tsx`). **5 Review and consent**: everything read-only with Edit links, consent checkboxes (data use, communications), Submit | `POST /public/campus/registrations/otp`, `POST /public/campus/registrations` |
| — | **Registered** | Candidate ID large, "Save this", next steps, **Sign in to your portal** | — |
| `/campus/sign-in` | **Sign in** | Mobile, then OTP (reuse `AppSignInForm` with an OTP mode). A link to test-day sign-in. | `POST /auth/otp/request`, `/auth/otp/verify` |
| `/campus/home` | **Home** | Status timeline (§5) with the current step highlighted; one **next action** card (download admit card, run system check, take the practice test, book an interview, respond to the offer); drive dates; notices | `GET /campus/me` |
| `/campus/admit-card` | **Admit card** | Preview and PDF download; "not issued yet" when there's none | `GET /campus/me/admit-card(.pdf)` |
| `/campus/system-check` | **System check** | Each check (§7.1) as a row: pass, warning or fail, with how to fix it. A fullscreen try button. **Run again**. | `GET /health` |
| `/campus/practice` | **Practice** | Paper summary, past practice scores, **Start practice**. Same flow as the test (instructions, then the test screen). Practice results show score, per-section scores and each question with the key and note. | `POST /campus/practice/attempts`, then the attempt endpoints |
| `/campus/test` | **Test-day sign-in** (public) | Candidate ID, date of birth, session code (6 characters, upper case, auto-advance). Runs the system check alongside. Errors: wrong details, not yet open (with the start time), closed, locked for 10 minutes. | `POST /campus/test/sign-in` |
| `/campus/test/instructions` | **Instructions** | Candidate photo, name and ID to confirm identity, the paper instructions, the section table, the palette legend, "You can leave fullscreen {max_warnings} times; the next time, your test is submitted", the checkbox, **Start test** (enters fullscreen) | `GET /campus/test/session` |
| `/campus/test/attempt` | **Test screen** | §13.3 | §14.3 |
| `/campus/test/submitted` | **Submitted** | §7.8. Nothing else. | — |
| `/campus/interviews` | **Interviews** | Per round: status; if open for booking, a calendar of free slots (day tabs, time chips) → confirm; a booked slot shows date, time, mode, room or **Join** link (active from 10 minutes before), **Reschedule** (until the cut-off), **Add to calendar** (.ics) | `GET /campus/me/interviews`, `GET /campus/me/interviews/:roundId/slots`, `POST`/`DELETE /campus/me/bookings` |
| `/campus/offer` | **Offer** | PDF viewer, key terms summary, deadline countdown, **Accept** (type full name and tick) and **Decline** (optional reason), the result after responding | `GET /campus/me/offer(.pdf)`, `POST /campus/me/offer/accept`, `/decline` |
| `/campus/profile` | **Profile** | Details read-only after registration closes; before that, edit academic details, track and language, and documents. **Withdraw from drive** with a confirm. | `GET`/`PATCH /campus/me`, `POST /campus/me/withdraw` |
| `/campus/notifications` | **Notifications** | In-app messages, newest first | existing in-app routes |

App chrome: `ScoredWordmark`, the drive name, the candidate's name and ID, and sign out. Bottom tabs on phones (Home,
Interviews, Offer, Profile). No chrome on the test screens.

### 13.3 The test screen

Layout at 1280 px (stacked, top to bottom):

```
┌───────────────────────────────────────────────────────────────────────────────────────────┐
│ Scored ▪ Campus Hiring 2027 — Technical (Python)       [photo] Asha R · SRM010042  ⏱ 01:12:45 │
│                                                        ● All answers saved                 │
├───────────────────────────────────────────────────────────────────────────────────────────┤
│ [A: System Design 12/30] [B: Python 3/10] [C: DB, OS, DS 0/10] [D: Communication 0/20]      │
├──────────────────────────────────────────────────────────────┬────────────────────────────┤
│ Question 13 · Select all that apply · 2 marks                │ Legend                     │
│                                                              │ ▢ Not visited  ▢ Not answ. │
│ Which are valid reasons to use a CDN?                        │ ▢ Answered  ◯ Marked  ◯✓   │
│  ☐ A  Serve static files from locations near users           │                            │
│  ☐ B  Guarantee ACID transactions                            │ Section A                  │
│  ☐ C  Faster page loads for a global audience                │  1  2  3  4  5  6  7  8    │
│  ☐ D  Reduce load on the origin server                       │  9 10 11 12 13 14 15 16    │
│                                    (watermark SRM010042)     │ ...                        │
├──────────────────────────────────────────────────────────────┤ Answered 15 · Marked 2     │
│ [Previous] [Clear response]   [Mark for review & next] [Save & next] │ [ Submit test ]    │
└──────────────────────────────────────────────────────────────┴────────────────────────────┘
```

Component tree, in `web/apps/campus/test/`:

```
TestScreen
└─ AttemptProvider            state from attemptModel.ts (pure reducer)
   ├─ ProctorGuard            fullscreen, visibility, blur, clipboard, key and print listeners → events outbox
   ├─ SyncEngine              answers and events outbox, batching, heartbeat, retries, clock skew (from useOutbox.ts)
   ├─ TestHeader              wordmark, drive and track, candidate photo, name and ID, <Timer>, <SaveStatus>
   ├─ SectionTabs             name and answered/total, keyboard-navigable tablist
   ├─ QuestionPane            <ParagraphSet> | <QuestionRenderer> | <NumericAnswer>, type badge, marks, <Watermark>
   ├─ ActionBar               Previous, Clear response, Mark for review & next, Save & next
   ├─ Palette                 legend, per-section grid, counts, Submit
   ├─ SubmitDialog            per-section summary, confirm
   ├─ ViolationOverlay        blocking, the warning count, Return to fullscreen
   ├─ TimeWarning             toasts at 10, 5 and 1 minute
   └─ ClosedNotice            superseded client, attempt closed by the server, auto-submitted
```

`attemptModel.ts` (pure, fully unit-tested):

```ts
interface AttemptState {
  attemptId: string;
  clientId: string;
  status: 'in_progress' | 'submitting' | 'submitted' | 'closed';
  sections: { id: string; name: string; questionIds: string[] }[];
  questions: Record<string, CampusQuestion>;           // no keys, options in the candidate's order
  answers: Record<string, {
    response?: CandidateResponse;                      // responseModel.ts shape, bank option labels
    markedForReview: boolean;
    visited: boolean;
    timeSpentMs: number;
  }>;
  current: { sectionId: string; index: number };
  deadlineAt: number;                                  // ms, server clock
  skewMs: number;
  warnings: { used: number; max: number };
  outbox: { seq: number; questionId: string; response: CandidateResponse | null; markedForReview: boolean; timeSpentMs: number }[];
  savedSeq: number;
  network: 'saved' | 'saving' | 'offline';
}

type Action =
  | { type: 'answer'; questionId: string; response: CandidateResponse | null }
  | { type: 'toggleMark'; questionId: string }
  | { type: 'go'; sectionId: string; index: number }
  | { type: 'next' } | { type: 'previous' }
  | { type: 'saved'; savedSeq: number; serverTime: number; deadlineAt: number; warnings: number; status: string }
  | { type: 'saveFailed'; offline: boolean }
  | { type: 'tick'; now: number }                      // adds time to the current question
  | { type: 'closed'; reason: 'submitted' | 'superseded_client' | 'attempt_closed' };

// Derived, never stored
paletteStatus(state, questionId): 'not_visited' | 'not_answered' | 'answered' | 'marked' | 'answered_marked';
sectionCounts(state, sectionId): { answered: number; notAnswered: number; marked: number; notVisited: number; total: number };
remainingMs(state, now): number;
```

`ProctorGuard` (in `proctorGuard.ts`, pure rules with a thin React hook):

- `dedupe(events, windowMs = 2000)`: the client-side copy of the server's rule, only used to keep the overlay calm.
  The server's count is what's shown.
- It listens on `document` and `window` while the attempt is `in_progress` and removes listeners when it isn't.
- A practice attempt runs the same guard with `autoSubmit: false`.

### 13.4 Console screens (`web/src/views/admin/campus/`)

Sidebar group **Campus Recruitment**. Each item shows only with its permission. A drive switcher sits at the top of
every screen (like `BranchSwitcher`).

| Screen | Permission | Contents and actions |
| --- | --- | --- |
| **Overview** | `campus:manage` or `campus-result:read` | Stat tiles (registered, eligible, tested, shortlisted, selected, offers accepted), funnel bar, today's sessions with live counts, alerts (questions awaiting review, papers not locked, sessions starting within 24 h without proctors, slots without panelists) |
| **Drives** | `campus:manage` | List with status chips (Draft, Registration open, Registration closed, Testing, Interviewing, Closed). **New drive wizard**: Basics (name, slug, roles, CTC band, locations, logo); Eligibility (§5); Colleges and departments; Tracks (which patterns, languages offered); Schedule (registration window); Test settings (duration, `max_warnings`, late-start policy, practice on or off); Interviews (rounds from defaults); Notifications (channels); Review and **Publish** (opens registration) |
| **Colleges** | `campus:manage` | DataTable: code, name, city, TPO name, email and phone, active. Add, edit, CSV import (preview and row errors first). A departments master tab. |
| **Candidates** | `campus-candidate:read` | DataTable with `FilterBar`: drive, college, department, track, language, stage, eligibility, session. Bulk: mark eligible or ineligible (with reason), assign to a session, send a message, export. Row → **Candidate 360** drawer: profile, documents, registration and stage history, attempt summary (session, start, submit, reason, warnings, the proctoring event timeline), scores (keys only with `campus-key:read`), interview bookings and scorecards, decisions, offers, notification log, audit trail. |
| **Question bank** | `question:read` and up | The existing `QuestionBankView` filtered to `CAMPUS_TECH` and `CAMPUS_MKT`, with a coverage strip per section and type against the 3× target (§6.5). Import, review queue (`ReviewQueueView`). |
| **Papers** | `paper:generate` / `paper:approve` | Per drive, one paper per pattern (Tech Python, Tech Java, Marketing), and one per test day if days differ. Generate from the blueprint (`PaperWizard`), **Preview as candidate** (`CandidatePreview`), approve, **Lock** (needed before a session can start; a locked paper can't change). **Answer key** tab only with `campus-key:read`, and each view is audited. |
| **Test sessions** | `campus:manage` | List and calendar. Create: name, date, window start and end, track or tracks, venue or lab and capacity, candidates (by college, department or a hand-picked list), proctors. Generate admit cards (bulk PDF). The session code is hidden until 15 minutes before the start, then shown large with **Copy** and **Show full screen** for a projector. |
| **Live monitor** | `campus-test:proctor` | §13.5 |
| **Results** | `campus-result:read` | Per drive and track: the merit table (§8.2), histograms, section filters, **Re-mark** (§8.3, admin), export. Candidate row → paper view (correctness only with `campus-key:read`). |
| **Shortlist** | `campus-shortlist:manage` | The rule builder (§8.4) with a live preview: totals, per-college table, the boundary list (who's just in and just out). **Apply** → review list → **Publish** with a confirm that names the number of messages about to go. |
| **Interviews** | `campus-interview:manage` | **Rounds** (rubric editor with weights that must sum to 100, and the pass mark). **Slots** (week calendar, bulk create, edit, delete when empty). **Bookings** board: columns per slot, candidate cards dragged or auto-filled by rank, no-show marking, open or close self-booking. **Progress**: scorecards submitted against expected, per panel. |
| **My interviews** | `campus-interview:score` | Today and upcoming list with **Join** for online slots. Candidate brief (§9.4). **Scorecard**: each criterion with 1–5 buttons and the anchors, a running weighted score, recommendation, comments, **Submit**. After submitting, the panel's other scorecards appear. Marks no-show. |
| **Decisions** | `campus-decision:make` | Per round: candidates with the panel mean, recommendation counts and suggested outcome, and pass, fail or hold (single or bulk; a reason when overriding). **Final**: select, waitlist or reject. |
| **Offers** | `campus-offer:issue` | Templates (form plus live PDF preview), issue to selected (bulk), a status board (issued, accepted, declined, expired, withdrawn), reissue, withdraw, download. |
| **Reports** | `campus-result:read` | §12, one tab each |
| **Settings** | `campus:manage` | Notification templates, branding, defaults (duration, warnings, reschedule cut-off, pass marks), retention period |

### 13.5 Live monitor

- **Header**: session name, window, a countdown to the window end, the session code (hidden until 15 minutes before
  the start), and counts: assigned, not started, in progress, submitted, auto-submitted, offline (no save in the last
  2 minutes).
- **Grid** of candidate tiles: name, ID, status chip, answered `x/70`, time left, warnings `n/max` (amber at max − 1,
  red when auto-submitted), last seen. Filters: status, warnings ≥ 1, offline. Sort: warnings, last seen, ID.
- **Tile → drawer**: the event timeline (every event with its time), the client device line (browser, screen size),
  and actions:
  - **Extend time** by N minutes, with a reason. Also session-wide for a lab power cut.
  - **Allow re-entry**: reset warnings to 0, with a reason.
  - **Force submit**, with a reason.
  - **Reopen** a submitted attempt (`campus-test:reopen` only), with a reason. It puts the attempt back
    `in_progress` with the time it had left.
- Updates: SSE event `campus.session.changed` triggers a refetch, with 10-second polling as the fallback. Every
  action is audited and appears in the candidate's timeline.

---

## 14. API

All under `/campus` and behind `featureGate('campus_recruitment')`. Errors use the platform's
`{ error: { code, message } }` shape. Lists are paged.

### 14.1 Public

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/public/campus/drives/:slug` | The drive page. Only published drives. |
| POST | `/public/campus/registrations/otp` | `{ driveSlug, mobile }`. Rate limited per mobile and IP. |
| POST | `/public/campus/registrations` | The full form plus `otpToken`. Returns `{ candidateId }`. Uploads use the existing document storage. |
| GET | `/public/campus/admit-cards/verify/:token` | The lab door check: name, ID, photo, session, current or not |

### 14.2 Candidate (`campus:self`)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/campus/me` | Profile, registration, stage, timeline, next action |
| PATCH | `/campus/me` | Only while registration is open |
| POST | `/campus/me/withdraw` | |
| GET | `/campus/me/admit-card`, `/campus/me/admit-card.pdf` | |
| GET | `/campus/me/interviews` | Rounds, status and bookings |
| GET | `/campus/me/interviews/:roundId/slots` | Free slots, when self-booking is open |
| POST | `/campus/me/bookings` | `{ slotId }`. Moves an existing booking for the round. |
| DELETE | `/campus/me/bookings/:id` | Before the cut-off |
| GET | `/campus/me/offer`, `/campus/me/offer.pdf` | |
| POST | `/campus/me/offer/accept` | `{ typedName }`, which must match the registered name, ignoring case and spacing |
| POST | `/campus/me/offer/decline` | `{ reason? }` |
| POST | `/campus/practice/attempts` | Starts a practice attempt. The attempt endpoints below then apply. |
| GET | `/campus/practice/attempts/:id/review` | Only for a submitted practice attempt: score, keys and notes |

### 14.3 Test delivery (`campus-test:attempt`, session-scoped token)

| Method | Path | Body → answer |
| --- | --- | --- |
| POST | `/campus/test/sign-in` (public) | `{ tenantSlug, candidateId, dateOfBirth, sessionCode }` → `{ accessToken, session }`. Errors: `invalid_details`, `session_not_open` (with `opensAt`), `session_closed`, `locked` (with `until`). |
| GET | `/campus/test/session` | → session, candidate (name, ID, photo URL), pattern summary, instructions, `maxWarnings` |
| POST | `/campus/attempts/start` | `{}` → `{ attemptId, clientId, deadlineAt, serverTime, status, warnings, sections, questions, answers }`. Questions carry `id`, `sectionId`, `type`, `stem`, `options` (`{ label, text }` in the candidate's order), `passage`, `unit`, `marks`. **Never** `correct`, `min`, `max`, `solution` or tags. |
| GET | `/campus/attempts/:id` | The same shape. A resume without a new `clientId`. |
| PUT | `/campus/attempts/:id/answers` | Header `X-Client-Id`. `{ answers: [{ seq, questionId, response \| null, markedForReview, timeSpentMs }] }` (up to 100) → `{ savedSeq, serverTime, deadlineAt, status, warnings }`. `409 superseded_client`, `409 attempt_closed`. |
| POST | `/campus/attempts/:id/events` | `{ events: [{ kind, at, detail? }] }` (up to 50) → `{ warnings: { used, max }, status }`. The server dedupes, counts and may auto-submit. |
| POST | `/campus/attempts/:id/submit` | `{ reason: 'manual' \| 'time_up' }` → `{ status: 'submitted', submittedAt }`. Idempotent. **No score.** |

### 14.4 Console

| Method | Path | Permission |
| --- | --- | --- |
| GET, POST, PATCH | `/campus/drives`, `/campus/drives/:id` | `campus:manage` |
| POST | `/campus/drives/:id/publish`, `/close` | `campus:manage` |
| GET, POST, PATCH | `/campus/colleges`, `/campus/departments`; POST `/campus/colleges/import` | `campus:manage` |
| GET | `/campus/drives/:id/candidates`, `/campus/registrations/:id` | `campus-candidate:read` |
| POST | `/campus/registrations/bulk` (eligibility, session assignment, message) | `campus-candidate:manage` |
| GET, POST | `/campus/drives/:id/papers`; POST `/campus/papers/:id/approve`, `/lock` | `paper:generate`, `paper:approve` |
| GET | `/campus/papers/:id/key` | `campus-key:read` (audited) |
| GET, POST, PATCH | `/campus/drives/:id/sessions`, `/campus/sessions/:id`; POST `/campus/sessions/:id/admit-cards` | `campus:manage` |
| GET | `/campus/sessions/:id/code` | `campus-test:proctor`, only from 15 minutes before the start |
| GET | `/campus/sessions/:id/monitor` | `campus-test:proctor` |
| POST | `/campus/attempts/:id/extend`, `/allow-reentry`, `/force-submit` (`{ minutes?, reason }`) | `campus-test:proctor` |
| POST | `/campus/sessions/:id/extend` | `campus-test:proctor` |
| POST | `/campus/attempts/:id/reopen` | `campus-test:reopen` |
| GET | `/campus/drives/:id/results?track=` | `campus-result:read` |
| GET | `/campus/attempts/:id/paper` | `campus-result:read`; correctness only with `campus-key:read` |
| POST | `/campus/drives/:id/remark` | `campus-key:read` and `campus:manage` |
| POST | `/campus/drives/:id/shortlist/preview`, `/apply`, `/publish` | `campus-shortlist:manage` |
| CRUD | `/campus/drives/:id/rounds`, `/campus/rounds/:id/slots`, `/campus/slots/:id/bookings` | `campus-interview:manage` |
| GET | `/campus/my-interviews` | `campus-interview:score` |
| GET, PUT | `/campus/bookings/:id/scorecard`; POST `/campus/bookings/:id/no-show` | `campus-interview:score`, panelists only |
| GET | `/campus/bookings/:id/panel` | `campus-interview:score` after own submit; `campus-interview:manage` |
| POST | `/campus/rounds/:id/decisions`, `/campus/drives/:id/final-decisions` | `campus-decision:make` |
| CRUD | `/campus/drives/:id/offer-templates`; POST `/campus/offers/issue`, `/campus/offers/:id/withdraw`, `/reissue` | `campus-offer:issue` |
| GET | `/campus/drives/:id/reports/:report` | `campus-result:read` |

Every route is added to the role-by-route matrix test, which already caught a missing `/assessment` entry once
(project log, LS-97).

---

## 15. Data model

One migration per phase, numbered after the latest (0214 today). Every table has `tenant_id uuid NOT NULL`, the RLS
policy pattern of `0001_foundation.sql`, `created_at`, and composite foreign keys on `(tenant_id, id)`. Grants go to
`lumen_app`. `assertRlsEnforced()` will refuse to start if a policy is missing.

| Table | Key columns | Constraints and notes |
| --- | --- | --- |
| `campus_colleges` | `id`, `code char(3)`, `name`, `city`, `state`, `tpo_name`, `tpo_email`, `tpo_phone`, `active` | unique `(tenant_id, code)`; code `^[A-Z0-9]{3}$` |
| `campus_departments` | `id`, `code char(2)`, `name` | unique `(tenant_id, code)`; code `^[0-9]{2}$` |
| `campus_drives` | `id`, `slug`, `name`, `status`, `roles jsonb`, `ctc_band`, `locations text[]`, `registration_opens_at`, `registration_closes_at`, `eligibility jsonb`, `tracks jsonb` (pattern codes, languages), `duration_minutes`, `max_warnings int CHECK 0..5`, `late_start_policy`, `practice_enabled`, `reschedule_cutoff_hours`, `channels jsonb`, `logo_document_id` | unique `(tenant_id, slug)`; status enum as §13.4 |
| `campus_drive_colleges` | `drive_id`, `college_id` | PK `(tenant_id, drive_id, college_id)` |
| `campus_candidates` | `id`, `user_id`, `candidate_code char(9)`, `college_id`, `department_id`, `full_name`, `email`, `mobile`, `date_of_birth`, `gender`, `degree`, `passing_year`, `aggregate_value`, `aggregate_scale` (`percent` or `cgpa10`), `active_backlogs`, `resume_document_id`, `photo_document_id` | unique `(tenant_id, candidate_code)`, `(tenant_id, lower(email))`, `(tenant_id, mobile)` |
| `campus_registrations` | `id`, `drive_id`, `candidate_id`, `track` (`technical` or `marketing`), `language` (`python`, `java` or null), `pattern_code`, `stage`, `eligibility jsonb` (rule results), `eligibility_override_reason`, `consented_at` | unique `(tenant_id, drive_id, candidate_id)`; CHECK language is set exactly when track is technical |
| `campus_stage_history` | `registration_id`, `from_stage`, `to_stage`, `by_user_id`, `reason`, `at` | append-only (no UPDATE or DELETE grant) |
| `campus_papers` | `id`, `drive_id`, `pattern_code`, `pattern_year`, `label`, `status` (`draft`, `approved`, `locked`), `is_practice`, `approved_by`, `locked_at` | |
| `campus_paper_questions` | `paper_id`, `section_id`, `position`, `question_id`, `question_version_id`, `marks` | PK `(tenant_id, paper_id, question_id)`; no change after lock (trigger) |
| `campus_sessions` | `id`, `drive_id`, `name`, `window_start`, `window_end`, `venue`, `capacity`, `code_hash`, `code_reveal_at`, `extension_minutes`, `status` | `window_end > window_start` |
| `campus_session_papers` | `session_id`, `pattern_code`, `paper_id` | one paper per pattern per session; the paper must be locked |
| `campus_session_candidates` | `session_id`, `registration_id`, `admit_card_token`, `admit_snapshot jsonb`, `serial`, `superseded_at` | one current card per registration and session (partial unique) |
| `campus_session_proctors` | `session_id`, `user_id` | |
| `campus_attempts` | `id`, `registration_id` (null for practice), `candidate_id`, `session_id`, `paper_id`, `is_practice`, `status` (`in_progress`, `submitted`), `submit_reason` (`manual`, `time_up`, `violations`, `proctor`), `started_at`, `deadline_at`, `submitted_at`, `client_id`, `warnings_used`, `max_warnings`, `last_seen_at`, `user_agent`, `screen` | partial unique `(tenant_id, registration_id, session_id) WHERE NOT is_practice` |
| `campus_attempt_questions` | `attempt_id`, `question_id`, `section_id`, `display_order`, `option_order text[]` | PK `(tenant_id, attempt_id, question_id)` |
| `campus_attempt_answers` | `attempt_id`, `question_id`, `response jsonb`, `marked_for_review`, `time_spent_ms`, `seq`, `saved_at` | PK `(tenant_id, attempt_id, question_id)`; upsert `WHERE excluded.seq > campus_attempt_answers.seq` |
| `campus_attempt_events` | `id`, `attempt_id`, `kind`, `client_at`, `server_at`, `detail jsonb`, `counted bool`, `by_user_id`, `reason` | append-only; index `(tenant_id, attempt_id, server_at)` |
| `campus_attempt_results` | `attempt_id`, `total text` (exact), `total_display numeric(6,2)`, `sections jsonb`, `outcomes jsonb`, `key_version`, `marked_at` | one row per attempt, replaced on re-mark with the old one kept in `campus_remark_log` |
| `campus_remark_log` | `drive_id`, `by_user_id`, `at`, `changed_totals`, `changed_ranks`, `detail jsonb` | |
| `campus_shortlist_runs` | `id`, `drive_id`, `track`, `rules jsonb`, `applied_at`, `published_at`, `counts jsonb` | |
| `campus_rounds` | `id`, `drive_id`, `track`, `position`, `name`, `kind`, `duration_minutes`, `mode`, `rubric jsonb`, `pass_mark`, `min_panel`, `self_booking_open`, `rubric_locked_at` | unique `(tenant_id, drive_id, track, position)`; CHECK weights sum to 100 (in code, on save) |
| `campus_slots` | `id`, `round_id`, `starts_at`, `ends_at`, `mode`, `room`, `meeting_url`, `panel_no` | |
| `campus_slot_panelists` | `slot_id`, `user_id` | |
| `campus_bookings` | `id`, `slot_id`, `registration_id`, `round_id`, `status` (`booked`, `attended`, `no_show`, `cancelled`), `booked_by` | partial unique: one live booking per `(registration_id, round_id)`; one live booking per slot |
| `campus_scorecards` | `id`, `booking_id`, `interviewer_id`, `scores jsonb`, `weighted numeric(5,2)`, `recommendation`, `comments`, `version`, `submitted_at` | unique `(tenant_id, booking_id, interviewer_id)`; earlier versions in `campus_scorecard_versions` |
| `campus_round_decisions` | `registration_id`, `round_id`, `outcome` (`pass`, `fail`, `hold`), `panel_mean`, `suggested`, `reason`, `by_user_id`, `at` | |
| `campus_offer_templates` | `id`, `drive_id`, `role_title`, `ctc_annual_paise bigint`, `ctc_breakup jsonb`, `location`, `joining_date`, `probation_months`, `terms`, `deadline_days`, `signatory_name`, `signature_document_id` | money in paise, like fees |
| `campus_offers` | `id`, `registration_id`, `number`, `version`, `snapshot jsonb`, `status` (`issued`, `accepted`, `declined`, `expired`, `withdrawn`), `issued_at`, `deadline_at`, `responded_at`, `typed_name`, `decline_reason`, `superseded_at` | partial unique: one current offer per registration |

---

## 16. Security and integrity

| Risk | Rule |
| --- | --- |
| The answer key reaches a browser | The delivery payload is built from an allow-list of fields. A test fails if `correct`, `min`, `max`, `solution`, `explanation` or `isCorrect` appears in any `/campus/attempts*` or `/campus/test*` response. Marking only runs on the server. |
| Early access to the paper | Questions are served only after `start`, which needs the session code inside the window. The code is stored hashed and shown to proctors only from 15 minutes before. |
| Guessing the session code | Six characters from a 31-character alphabet with no look-alikes; five wrong tries per candidate lock that candidate for 10 minutes; rate limit per IP. |
| Another candidate's attempt | The test token names one candidate and one session. Every attempt query filters by that candidate inside `withTenant()`. An isolation test (as `lumen_app`) proves candidate A gets 404 on candidate B's attempt. |
| Answers after time | The server checks `deadline_at + 60 s` on every save and refuses after it. Client clocks are never trusted. |
| Replay or reordering of saves | Per-answer `seq`, upsert only when higher. |
| Two devices | `clientId` superseding (§7.7). |
| A tampered client that skips proctoring | Heartbeat gaps show as offline on the monitor; lab invigilation is the real control. The spec doesn't claim the browser can prevent cheating. |
| Leaked questions across days | A different locked paper per test day, a bank at 3× (§6.5), per-candidate order and option shuffle, a watermark. |
| Sample paper used live | Questions tagged `campus_sample` are excluded from live generation by the generator. Tested. |
| Key or score views by the wrong staff | `campus-key:read` is separate and audited; interviewers see section scores only. |
| Personal data (DPDP Act 2023) | Consent stored at registration (`consent` tables), purpose stated, a retention period per tenant (default: personal data of candidates not selected deleted or anonymised 12 months after the drive closes, by the nightly cleanup), access and correction through the profile page, and documents served through signed short-lived links. |
| Audit | Key views, proctor actions, re-marks, shortlist apply and publish, decisions, offer issue and withdraw, eligibility overrides. |

---

## 17. Non-functional requirements

| Item | Target |
| --- | --- |
| Concurrent candidates per session | 500 (to confirm, Q14) |
| Save (`PUT …/answers`) | p95 under 300 ms at 500 candidates, each saving every few seconds |
| Start | p95 under 1.5 s |
| Submit at the same minute (LS-91 barrier step) | p95 under 1.5 s, 0 lost answers |
| Load test | Point `npm run load:delivery` at staging with a campus scenario (sign-in, start, 70 saves with think time, events, submit on a barrier), record the numbers in `docs/load-testing.md`, and close LS-91 with them. |
| Payload | Start under 150 KB for 70 questions (no images in v1). Saves under 2 KB. |
| Browser | Chrome and Edge latest two, Firefox latest. Safari refused for the test. |
| Availability | No deploys during a live session: the console warns when a session is live. |
| Observability | Request logging and error tracking as the rest of the API. Metrics: saves per minute, save failures, auto-submits by reason. |

---

## 18. Testing

Follows the repo's rules: every security behaviour gets a test that fails if it's removed; isolation tests connect as
`lumen_app`; nothing is skipped to go green.

- **Server unit (Vitest)**: campus patterns pass `definePattern` (70 and 120); `markAttempt` with campus rules (MSQ
  all-or-nothing, numeric range, no negatives) on **synthetic** questions, never the confidential keys; `rankDrive`
  merging Python and Java with ties; shortlist rules with ties at the boundary and college quotas; violation dedupe
  and the auto-submit count; per-attempt shuffle is reproducible and keeps passages together; rubric weighting.
- **Server integration (as `lumen_app`)**: RLS on every new table; candidate A can't read B's attempt; a proctor
  can't see a session they're not on; an interviewer can't read a booking they're not on; no key fields in delivery
  responses; saves refused after the deadline plus grace; `seq` ordering; superseded client; idempotent submit; the
  auto-submit job; the code lockout; the paper lock trigger; `campus_sample` excluded from live generation.
- **Web model tests (`scripts/test.mjs` harness)**: `attemptModel.ts` (palette statuses, counts, navigation, outbox
  and `savedSeq`, skew and remaining time), `proctorGuard.ts` dedupe, the registration wizard's eligibility and form
  rules, the shortlist preview model, the scorecard maths.
- **End to end (Playwright, `--trace off`)**: register → sign in → practice → test-day sign-in → answer each type →
  go offline (`context.setOffline(true)`) and back → refresh and resume with answers intact → leave fullscreen
  (`document.exitFullscreen()`) up to the limit and see the auto-submit → submitted screen shows no score. A proctor
  extends time and the candidate's timer moves. A second browser context supersedes the first.
- **Load**: §17.
- **By hand on real lab machines before the pilot drive**: Windows lab PCs with old Chrome, a lab with a proxy, OS
  notification pop-ups during the test, a power cut and resume.

---

## 19. Build checklist

Tick each item as it's done, and log it in `docs/project-log.md`.

**Phase 0 — Decisions**

- [ ] Get answers to §20 Q1–Q15 from the owner. Update §6.1, §5 and §7 with them.

**Phase 1 — Foundation**

- [x] Migration: colleges, departments, drives, drive colleges, candidates, registrations, stage history (RLS, grants, composite FKs).
- [x] Roles `campus_admin`, `campus_coordinator`, `campus_proctor`, `campus_interviewer`, `candidate` and the §3 permissions; scope rules for proctors and interviewers; route matrix entries.
- [x] Feature flag `campus_recruitment` in `features.ts` and `featureGate`. *(Standalone build: `tenants.features` + `featureGate` in `server/src/http.ts`.)*
- [x] Drive, college and department API (§14.4) with tests.
- [x] Console: sidebar group, drive switcher, Drives list and wizard, Colleges and Departments (with CSV import).

**Phase 2 — Registration and portal**

- [x] `web/apps/campus` entry (`WEB_APPS`, `dev:campus` on 3005, `APP_ACCEPTS.campus`), app shell and chrome. *(Standalone build: `web/campus/` Vite entry; dev server on 3005.)*
- [x] Public drive page and registration wizard with OTP, eligibility, uploads and consent; Candidate ID allocation (`CCCDDNNNN`).
- [x] Candidate sign-in, Home timeline, Profile (edit and withdraw), Notifications.
- [x] Console Candidates list, bulk actions, Candidate 360 drawer.
- [x] Notifications: registration and eligibility templates on every enabled channel.

**Phase 3 — Content and papers**

- [x] Exam targets `CAMPUS_TECH` and `CAMPUS_MKT`, topic trees (§6.5), `fixed_option_order` flag.
- [ ] Import both sample papers with keys, notes and ranges, tagged `campus_sample`; build the practice papers. *(Importer and the `campus_sample` tag are built. The real papers and keys are confidential and are not in git: a Super Admin imports them through Question bank → Import.)*
- [x] `campusPatterns.ts` (§6.3) in `PATTERNS`, and `EXAM_CONFIGS` entries.
- [x] Generator excludes `campus_sample` from live papers (with a test); coverage strip against the 3× target.
- [ ] Live bank: author and review enough questions for the first drive.
- [x] Papers screen: generate, preview, approve, lock, audited key view.

**Phase 4 — Test delivery** (the largest phase)

- [x] Migration: papers, sessions, session candidates and proctors, attempts, attempt questions, answers, events, results.
- [x] Export `seedFrom`, `rngFrom`, `shuffled`, `keepPassagesTogether` from `paperSets.ts`; per-attempt order and option shuffle. *(Standalone build: `shared/shuffle.ts`.)*
- [x] Delivery API §14.3: sign-in with code and lockout, start and resume, answers with `seq` and `clientId`, events with dedupe, counting and auto-submit, submit (idempotent, marks inside the transaction).
- [x] Auto-submit job (every minute) and the no-key payload test.
- [x] Sessions screen with admit cards (PDF and QR verify) and the code reveal.
- [x] Candidate: system check, test-day sign-in, instructions.
- [x] Test screen: `attemptModel.ts`, `SyncEngine`, `ProctorGuard`, header, timer, section tabs, question pane, palette, action bar, submit dialog, violation overlay, watermark, submitted screen.
- [x] Practice mode and practice review.
- [x] Live monitor with SSE and proctor actions.
- [ ] Load test against staging and record the numbers (closes LS-91).
- [ ] Playwright journey (§18).

**Phase 5 — Results and shortlist**

- [x] `rankDrive()`; Results screen; candidate paper view with key gating; re-mark with the log.
- [x] Shortlist rule builder, preview, apply and publish; notifications.

**Phase 6 — Interviews**

- [x] Migration: rounds, slots, panelists, bookings, scorecards, decisions.
- [x] Rounds and rubric editor; slots bulk create and calendar; bookings board.
- [x] Candidate self-booking, reschedule, .ics.
- [x] My interviews: brief, scorecard, blind panel view, no-show.
- [x] Round decisions with suggested outcome; notifications.

**Phase 7 — Decisions and offers**

- [x] Final decisions; offer templates; issue, reissue and withdraw; PDF; candidate accept and decline; expiry job.

**Phase 8 — Reports and pilot**

- [x] Reports §12 (funnel, college, distributions, question analysis, proctoring, calibration, time to offer).
- [x] Retention job and DPDP checks.
- [ ] Hand-check on real lab PCs (§18); a dry-run drive with staff as candidates.
- [ ] Pilot drive with one college.

---

## 20. Open questions for the owner

| # | Question | Proposed default |
| --- | --- | --- |
| Q1 | How long is the test? Does a late starter get the full time or only until the window closes? | 90 minutes; full time |
| Q2 | How many warnings before auto-submit? | 2 warnings, auto-submit on the 3rd violation |
| Q3 | In `CCCDDNNNN`, is `DD` the department, the passing year or something else? Is `NNNN` per college and department, or per college? | Department; per college and department |
| Q4 | Do candidates sit in invigilated college labs, or remotely at home? Remote needs webcam proctoring, which v1 doesn't have. | Labs only in v1 |
| Q5 | Is this for Scored's own hiring, or a platform where Scored runs drives for client companies? | Scored only, one tenant; the model allows a tenant per client later |
| Q6 | Test-day sign-in by Candidate ID + date of birth + session code (no phone needed), or by OTP? | ID + DOB + code |
| Q7 | Do candidates ever see their test score (for example after the shortlist)? | Never; pass or fail only |
| Q8 | Which interview rounds per track? Any group discussion? | Technical or Domain, then HR; no GD |
| Q9 | Allow an on-screen calculator, or reword Technical Q15-style questions? | No calculator; reword |
| Q10 | How long to keep data of candidates who aren't selected? | 12 months after the drive closes |
| Q11 | SMS sender ID and DLT templates, WhatsApp templates: who registers them, and by when? | Email and in-app for the pilot; SMS and WhatsApp once registered |
| Q12 | Tie-break for the merit list, or shared ranks as LS-97 does? | Shared ranks; ties at the cut-off are all in |
| Q13 | Can a candidate change Python or Java after registration closes? | No |
| Q14 | Largest session size? | 500 |
| Q15 | Offer contents: CTC breakup, bond or service agreement, e-sign needed beyond a typed name? | Typed name and tick; no bond |
