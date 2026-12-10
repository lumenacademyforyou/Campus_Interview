# Scored Campus Recruitment

Campus hiring from registration to offer: drives and colleges, candidate registration with a `CCCDDNNNN` Candidate ID, a practice test, a proctored NTA-style test, a live monitor, marking and merit lists, shortlists, interviews with rubrics and panels, decisions, offer letters and reports.

The full specification is [docs/campus-recruitment-spec.md](docs/campus-recruitment-spec.md). Build progress is in [docs/project-log.md](docs/project-log.md).

## Run it

Needs Node 22 or later. No database server: the API runs Postgres in-process (PGlite) and keeps its data in `data/`.

```sh
npm install
npm run dev
```

- Landing page: http://localhost:3005
- Candidate app: http://localhost:3005/campus/d/campus-2027
- Test day: http://localhost:3005/campus/test
- Console: http://localhost:3005/console
- API: http://localhost:4000/api (the web dev server proxies `/api`)

On first start the API creates a demo organisation and prints its accounts and today's session code. To start again from scratch, stop the server and run `npm run seed -- --reset`.

### Demo accounts

Every staff account uses the password `Campus@2027`.

| Account | Role |
| --- | --- |
| admin@scored.test | Campus admin |
| coordinator@scored.test | Campus coordinator |
| proctor@scored.test | Proctor |
| interviewer1@scored.test, interviewer2@scored.test | Interviewers |
| reviewer@scored.test | Examiner with `campus-key:read` (can see answer keys) |

Candidates sign in to the portal with their mobile number and an OTP. In development the OTP is shown on screen. For test day they use their Candidate ID, date of birth and the session code that the seed prints, for example `SRM010001` with date of birth `2004-05-02`. A proctor or admin can also reveal the code on the Sessions screen.

## Production

```sh
npm run build
npm start
```

`npm start` serves the API and the built apps together on one port. The go-live runbook, with the checks to do before each drive, is [docs/go-live.md](docs/go-live.md).

The server refuses to start in production without a strong `APP_SECRET` and an `https://` `PUBLIC_URL`. It warns at start when no SMS or email provider is set, because candidates sign in with SMS codes.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port |
| `DATA_DIR` | `data` | Embedded database, uploads, backups and (outside production) the generated secret |
| `DATABASE_URL` | none | A Postgres server to use instead of the embedded database. **Use it for any session of 200 or more seats.** |
| `APP_SECRET` | required in production | Signs tokens; at least 32 characters (`openssl rand -hex 32`). Changing it signs everyone out. |
| `PUBLIC_URL` | required in production | The address candidates use, `https://…`. Links in messages and admit-card QR codes start with it. |
| `MSG91_AUTH_KEY` | none | SMS through MSG91's Flow API |
| `MSG91_TEMPLATES` | `{}` | JSON from our template name to the DLT-approved MSG91 template id, e.g. `{"otp":"65f…","test_reminder":"65e…"}`. A template with no id fails at once instead of retrying. |
| `SMTP_URL` | none | Email, e.g. `smtps://user:pass@smtp.example.com:465` |
| `EMAIL_FROM` | `Scored <no-reply@scored.co.in>` | Sender of every email |
| `DB_POOL_MAX` | `20` | Postgres connections per server |
| `DB_STATEMENT_TIMEOUT` | `20s` | Longest a single statement may run; the request then answers 503 "busy" |
| `JOBS` | on | `off` stops the scheduled jobs on this server |
| `DEMO_SEED` | off in production | `on` creates the demo organisation in an empty database |
| `BACKUP_DAYS` | `14` | Embedded database only: nightly copies kept; `0` turns backups off |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where those copies go |

How it behaves in production:

- **Messages** are queued in `notifications` and sent every few seconds; one-time codes are sent at once. A failed send is retried 5 times with growing gaps (1, 2, 4, 8 minutes), then marked failed with the provider's error in `last_error`. A sent code is wiped from the table. Without a provider for a channel, its messages are marked `skipped`.
- **Probes:** `GET /api/health` answers without touching the database; `GET /api/ready` checks the database and that row-level security still applies, and answers 503 with the reason if not.
- **Security headers** on every response: a Content-Security-Policy allowing only our own scripts, HSTS on https, no framing, and no camera, microphone or location.
- **Logs:** one JSON line per API request with a request id, which the client also gets in `X-Request-Id` and in any error.
- **Shutdown:** on `SIGTERM` the server stops taking requests, lets running ones and jobs finish (up to 10 s) and closes the database, so the embedded one is flushed to disk.
- **One server.** The live monitor's events are held in memory, so run a single instance. The scheduled jobs are safe to run on more than one.

In production OTPs are never shown on screen or written to the log.

## Checks

```sh
npm run typecheck
npm test                      # 58 tests, embedded database
DATABASE_URL=postgres://… npm test   # the same against Postgres (an empty database)
npm run e2e                   # builds, then the whole journey in Chromium
npm run loadtest              # 200 candidates on one session; CANDIDATES, SECONDS, RAMP_S, DATABASE_URL
```

The tests cover marking, ranking, shortlist rules, eligibility, shuffling, violations, the test engine, and the API's security rules (tenant isolation, append-only tables, sign-in lockout, no answer key in the test payload, autosave ordering, auto-submit, key permissions and proctor and interviewer scoping). They also cover the go-live behaviour: probes and headers, SMS codes sent and wiped, retries, the TPO digest PDF, backups, OTP clean-up, the production start-up guard and the Excel export.

## Layout

| Path | What it holds |
| --- | --- |
| `server/migrations` | SQL schema with row-level security per tenant |
| `server/src/routes` | API: public, candidate, test delivery, console, reports |
| `server/src/services` | Attempts and marking, paper generation, PDFs, interviews |
| `server/src/jobs.ts` | Auto-submit, reminders, offer expiry, TPO digests, retention |
| `shared` | Domain rules used by both server and web |
| `web/campus` | Candidate app, including the test screen in `src/test` |
| `web/console` | Staff console |
| `web/src` | Shared styles, UI kit and API client |

## Answer keys

Answer keys are confidential. They are never committed: `.gitignore` blocks `answer-key*` and `*key*.pdf` files. They reach the system only through Question bank → Import, and only staff with `campus-key:read` can see them. The demo bank in `server/seed/demoBank.ts` is synthetic.
