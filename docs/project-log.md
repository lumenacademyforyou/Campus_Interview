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
