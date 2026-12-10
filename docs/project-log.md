# Project log

## 2026-12-10: First full build

Built from [campus-recruitment-spec.md](campus-recruitment-spec.md) into an empty repository. The spec assumes an existing platform (`paperSets.ts`, `features.ts`, `WEB_APPS` and so on). None of it was in the repository, so this is a standalone app that follows the spec's design with its own equivalents. The §19 checklist notes each place where that matters.

### Built

- **Server.** Express 5 and zod, with Postgres 17 run in-process by PGlite. Every tenant table has row-level security, and stage history and attempt events are append-only. Four migrations cover the foundation, campus core, content and delivery, and interviews and offers.
- **Roles.** Campus admin, coordinator, proctor, interviewer, examiner and candidate, with the §3 permissions. Proctors only see the sessions they are assigned to, and interviewers only see their own bookings. Answer keys need `campus-key:read`.
- **Registration.** Public drive page, a five-step wizard with OTP, live eligibility, uploads and consent, and Candidate ID allocation (`CCCDDNNNN`). Admit cards are PDFs with a QR code that opens a verification page.
- **Test delivery.** Sign-in with session code and lockout. Per-attempt question and option shuffle that keeps passages together. Autosave ordered by `seq` and `clientId`, with a local outbox for bad Wi-Fi. Server-side timer and auto-submit job. Violation counting with auto-submit on the third. Idempotent submit with marking inside the transaction.
- **Test screen.** NTA-style layout, palette, section tabs, mark for review, fullscreen gate, violation overlay, watermark, timer banners and keyboard shortcuts. Practice mode reuses it and adds a review page.
- **Console.** Drives, colleges and departments (CSV import), candidates with bulk actions and a 360 drawer, question bank with coverage and import, papers, sessions, live monitor (server-sent events), results and re-marking, shortlist rules, interview rounds and rubrics, slots and bookings board, scorecards and panels, round and final decisions, offer templates and letters, reports, staff and audit log.
- **Jobs.** Auto-submit, reminders, offer expiry, TPO daily digests and retention.

### Checks

- `npm run typecheck`: clean.
- `npm test`: 48 tests pass (domain rules, test engine, API security rules).
- `npm run build`: builds. `npm start` served all three apps and the API from one port.
- Clicked through in a browser: drive page, test-day sign-in, instructions, answering, mark for review, palette states, autosave, a window-blur warning recorded by the server, the live monitor reacting to it, results, and every console page.

### Not done

- **§20 decisions.** The owner's answers are still needed. The spec's defaults are used meanwhile.
- **Real papers and keys.** They are confidential and stay out of git. A Super Admin imports them through Question bank → Import. The demo bank is synthetic.
- **Message providers.** Email, SMS and WhatsApp messages are queued in the `notifications` table but not sent. In production, OTPs therefore can't reach candidates until an SMS provider is connected.
- **Playwright journey and load test.** Not written. Fullscreen enforcement can't be checked under browser automation, so it needs a hand-check on lab PCs.
- **Exports.** CSV only, no XLSX.
- **TPO digest.** Queued as a message, without a PDF attachment.

## 2026-12-10: Go-live hardening

The backend and database brought up to what a live drive needs, and the open items above closed except the owner's §20 decisions and the real papers.

### Done

- **Postgres as well as the embedded database.** `DATABASE_URL` switches to a pooled Postgres connection; without it the embedded PGlite runs as before. Both pass the same 58 tests. Migrations run in one transaction under an advisory lock, so two servers starting together can't both migrate. Every statement has a time limit (`DB_STATEMENT_TIMEOUT`), answered as 503 "busy". The start-up guard now also refuses a `lumen_app` that is a superuser or can bypass row-level security.
- **Migration 0005.** Indexes on the 25 foreign keys that had none, and the columns a real message queue needs: attempts, next attempt, last error, provider reference.
- **Messages actually sent.** SMS through MSG91's Flow API with DLT template ids, email through SMTP. Sign-in codes go by SMS straight away and are wiped from the table once sent. Failed sends retry with growing gaps and stop after 5; a provider's 4xx is not retried. Rows are claimed with `SKIP LOCKED` and a lease, so two servers never send one message twice.
- **TPO digest PDF.** Each TPO's daily email carries a one-page PDF: the college's funnel for the drive, then the same by department.
- **Excel exports.** Candidates, merit lists and reports export as `.xlsx` (numbers stay numbers, codes and phone numbers stay text, header frozen and filterable), with CSV beside it. CSV exports now guard against formula injection and open correctly in Excel with Indian-language names.
- **Production guard rails.** The server refuses to start in production without a 32-character `APP_SECRET` and an https `PUBLIC_URL`, warns when no SMS or email provider is set, and no longer creates demo data in production. `npm run setup-org` creates the real organisation and first admin.
- **HTTP.** `/api/health` and `/api/ready` probes; a Content-Security-Policy (the theme script moved out of the pages to allow it), HSTS, no framing, a Permissions-Policy; a request id on every response and error; JSON access logs; long cache on hashed assets and none on pages; graceful shutdown that lets requests and jobs finish and flushes the embedded database.
- **Sign-in and rate limits.** A college lab signs in from one address, so test-day sign-in now counts only *failed* attempts per address (the per-candidate lockout still stops guessing), and the registration and OTP limits per address allow a lab's worth. Staff login is also limited per address and takes as long for an unknown email as for a wrong password. The limiter's memory is pruned.
- **Jobs.** Nightly backup of the embedded database, kept for `BACKUP_DAYS`; expired one-time codes deleted; planner statistics refreshed.
- **Load test** (`npm run loadtest`). Found and fixed two problems: starting a test inserted its 70 question rows one by one, and the embedded database never refreshed its statistics, so starting a test took 170 ms on one query instead of 2 ms. Results are in [go-live.md](go-live.md): 500 candidates over 20 s with every p95 under 0.1 s; 200 pressing Start in the same instant takes up to 3.5 s on the embedded database and 0.6 s on Postgres.
- **Browser journey** (`npm run e2e`). In Chromium against the built apps: register with an SMS code, sign in to the portal, sit and submit a test, find the candidate in the console and export Excel. Also checked by hand that every app loads under the production Content-Security-Policy with no errors.

### Checks

- `npm run typecheck`: clean.
- `npm test`: 58 pass on PGlite, and 58 on Postgres 16.
- `npm run e2e`: passes. `npm run loadtest`: passes at 200 and 500 candidates.

### Not done

- **§20 decisions.** Still the owner's.
- **Real papers and keys.** Imported by a Super Admin through Question bank → Import, never through git.
- **Provider accounts.** MSG91 (with DLT templates) and an SMTP account have to be opened and their keys set; see [go-live.md](go-live.md).
- **Fullscreen on lab PCs.** Has to be checked by hand on one PC per lab before each drive; the runbook lists the steps.
- **More than one server.** The live monitor's events are in memory, so run a single instance.

