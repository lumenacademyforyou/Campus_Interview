# Go-live runbook

What to set up once, and what to check before each drive. The settings themselves are in the README under Production.

## Once

1. **Database and servers.** Use a hosted Postgres (`DATABASE_URL`) for any session of 200 or more seats; see the load results below. For a drive of about a thousand candidates at once: an app server with 4 or more CPUs running `WEB_CONCURRENCY=auto` (or two smaller servers behind a load balancer, sharing one uploads volume), and a Postgres with at least 2 CPUs and room for `WEB_CONCURRENCY × (DB_POOL_MAX + 1)` connections per server. Connect directly or through a session-mode pooler, not a transaction-mode one (the live monitor uses LISTEN). Connect as a role that owns the schema: on first start the server runs the migrations and creates `lumen_app`, the role every request runs as under row-level security. It refuses to start if `lumen_app` can bypass row-level security.
2. **Secrets.** `APP_SECRET` from `openssl rand -hex 32`, kept in the host's secret store. `PUBLIC_URL` is the `https://` address candidates use.
3. **SMS.** A MSG91 account with DLT registration. Register one template per message we send by SMS (at least `otp`; the text is in `server/src/notify.ts`, with `{otp}` as the variable) and map the names to template ids in `MSG91_TEMPLATES`. Without this no candidate can register or sign in.
4. **Email.** An SMTP account (`SMTP_URL`, `EMAIL_FROM`) with SPF and DKIM set up for the sending domain, or TPO digests and offer emails land in spam.
5. **Backups.** Hosted Postgres: turn on the provider's daily backups and point-in-time recovery. Embedded database: the server writes a copy to `BACKUP_DIR` each night; copy that folder off the machine. Either way, resumes, photos and logos are files in `DATA_DIR/uploads`: back that folder up too, and put `DATA_DIR` on a disk that survives a redeploy.
6. **Probes.** Point the load balancer's health check at `GET /api/ready`.
7. **Organisation and first admin.** Leave `DEMO_SEED` unset, so the demo data never reaches production. Create the organisation and its admin with `npm run setup-org -- --slug scored --name "Scored" --admin-email you@company.com --admin-name "Your Name"`. It prints a password once; sign in and change it under Staff. Run it again with the same email to reset a lost admin password. If the slug isn't `scored`, set `TENANT_SLUG` to it.

## Before each drive

- [ ] `npm run e2e` passes on the release being deployed.
- [ ] `GET /api/ready` answers `{"ok":true}` on the live server.
- [ ] Register yourself on the live drive page with a real phone: the SMS code arrives within a minute.
- [ ] `notifications` has no rows with `status = 'failed'` from the last day (`last_error` says why).
- [ ] A TPO digest reached a test address, with its PDF attached.
- [ ] **On one PC in each lab:** sign in to the practice test, leave fullscreen, switch window and press Esc. Each is recorded and the warning overlay appears. This can't be checked by a script.
- [ ] The lab network allows the server's address over https, and nothing on the PCs blocks fullscreen.
- [ ] Papers are locked and assigned to every session; the session codes are with the proctors.

## On the day

- Watch the Live monitor. A candidate whose screen shows "offline" keeps working; answers are kept on the PC and sent when the network returns.
- If the server restarts, candidates press Resume: their answers and time are kept on the server, and the clock never stops.
- The server log has one JSON line per request. A candidate who reports an error can read out the request id shown with it.

## Load test results (10 Dec 2026)

`npm run loadtest` starts the real server (`server/src/index.ts`) on a fresh database. Candidates sign in, start, save an answer every 4 to 12 s and send guard events, then submit, while three proctors keep the live monitor open. Times are milliseconds at the 95th percentile, measured by the client; everything (Postgres, the server processes and the load generator) ran on one 4-CPU container, so a real deployment, with the database on its own machine, has more headroom.

| Setup | Sign-in | Start | Save | Submit | Monitor | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| Postgres 16, 4 processes, **1,000 candidates** arriving over 20 s | 10 | 22 | 7 | 19 | 49 | 0 |
| Postgres 16, 4 processes, 1,000 pressing Start in the same instant | 2,212 | 2,656 | 7 | 16 | 1,871 | 0 |
| Embedded, 1 process, 500 candidates over 20 s | 63 | 69 | 23 | 89 | – | 0 |
| Embedded, 1 process, 200 pressing Start in the same instant | 3,516 | 2,243 | 12 | 39 | – | 0 |

In the 1,000-at-once case the server's own share (`Server-Timing`) of sign-in and start was 1.0 and 1.3 s; the rest was this container's CPUs being shared with the load generator. Nothing is lost while a burst queues, and a real session spreads arrivals over the minute or two the proctor takes to read out the code. Every proctor's monitor received the live events across all four processes.

Problems the load tests found and fixed before these numbers:

- Starting a test wrote its 70 question rows one at a time; now one statement.
- The embedded database never refreshed its planner statistics, which made starting a test 100 times slower; now refreshed at start and every 10 minutes.
- Test-day sign-in allowed 60 per address in 10 minutes, which would have locked out most of a lab behind one address; now only failures count.
- Each start re-read the paper's full text; a locked paper is now read once per process.
- The live event stream was being gzipped and so held back; it is now sent as it happens.
- Every candidate's action made every open monitor reload; events are now sent at most once a second per session, and the console reloads at most every 2 s.
- Printing a session's admit cards stalled its process for 3.4 s at 1,000 cards, with all photos in memory and a connection held; now drawn a few pages at a time (longest stall 27 ms), photos read per page, after the transaction.
- Staff password checks ran synchronously (~50 ms of blocked CPU each); now asynchronous.
