# Go-live runbook

What to set up once, and what to check before each drive. The settings themselves are in the README under Production.

## Once

1. **Database.** Use a hosted Postgres (`DATABASE_URL`) for any session of 200 or more seats; see the load results below. Connect as a role that owns the schema: on first start the server runs the migrations and creates `lumen_app`, the role every request runs as under row-level security. It refuses to start if `lumen_app` can bypass row-level security.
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

`npm run loadtest`: candidates sign in, start, save an answer every 4 to 12 s and send guard events, then submit. Times are milliseconds, measured on the build container.

| Setup | Sign-in p95 | Start p95 | Save p95 | Submit p95 | Errors |
| --- | --- | --- | --- | --- | --- |
| Embedded, 200 candidates arriving over 20 s | 20 | 28 | 12 | 22 | 0 |
| Embedded, 500 candidates over 20 s | 63 | 69 | 23 | 89 | 0 |
| Embedded, 200 pressing Start in the same instant | 3,516 | 2,243 | 12 | 39 | 0 |
| Postgres 16, 200 pressing Start in the same instant | 491 | 600 | 7 | 13 | 0 |

The embedded database runs one statement at a time, so a whole lab pressing Start at once queues for a few seconds; nothing is lost. Postgres runs them side by side. Two problems found by the load test were fixed before these numbers: starting a test wrote its 70 question rows one at a time (now one statement), and the embedded database never refreshed its planner statistics, which made starting a test 100 times slower (now refreshed at start and every 10 minutes).
