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
| `DATABASE_URL` | none | A Postgres server to use instead of the embedded database. **Use it for any session of 200 or more seats, and for more than one process.** A direct or session-mode connection: a transaction-mode pooler (PgBouncer, Supabase's port 6543) breaks the live monitor's LISTEN. |
| `WEB_CONCURRENCY` | `1` | Server processes on this machine (`auto` = one per CPU). Needs `DATABASE_URL`. |
| `APP_SECRET` | required in production | Signs tokens; at least 32 characters (`openssl rand -hex 32`). Changing it signs everyone out. |
| `PUBLIC_URL` | required in production | The address candidates use, `https://…`. Links in messages and admit-card QR codes start with it. |
| `MSG91_AUTH_KEY` | none | SMS through MSG91's Flow API |
| `MSG91_TEMPLATES` | `{}` | JSON from our template name to the DLT-approved MSG91 template id, e.g. `{"otp":"65f…","test_reminder":"65e…"}`. A template with no id fails at once instead of retrying. |
| `SMTP_URL` | none | Email, e.g. `smtps://user:pass@smtp.example.com:465` |
| `EMAIL_FROM` | `Scored <no-reply@scored.co.in>` | Sender of every email |
| `DB_POOL_MAX` | `10` | Postgres connections per process. Keep `WEB_CONCURRENCY × (DB_POOL_MAX + 1)` across all servers under the database's connection limit. |
| `SHUTDOWN_DELAY_MS` | `5000` in production | On SIGTERM, how long a process keeps serving while `/api/ready` says 503, so the load balancer moves traffic first |
| `DB_STATEMENT_TIMEOUT` | `20s` | Longest a single statement may run; the request then answers 503 "busy" |
| `JOBS` | on | `off` stops the scheduled jobs on this server |
| `DEMO_SEED` | off in production | `on` creates the demo organisation in an empty database |
| `BACKUP_DAYS` | `14` | Embedded database only: nightly copies kept; `0` turns backups off |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where those copies go |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | none (off) | Metrics, traces and logs over OTLP, e.g. Grafana Cloud's OTLP gateway. Off and free until set. |
| `OTEL_EXPORTER_OTLP_HEADERS` | none | The endpoint's token, e.g. `Authorization=Basic …`. A secret: set it in the host's environment, never in a file in git. |
| `OTEL_TRACES_SAMPLER_ARG` | `0.1` | Share of requests traced (0 to 1) |
| `APP_VERSION`, `DEPLOY_ENV` | none, `production` | The release and environment the dashboards show beside the numbers |

How it behaves in production:

- **Messages** are queued in `notifications` and sent every few seconds; one-time codes are sent at once. A failed send is retried 5 times with growing gaps (1, 2, 4, 8 minutes), then marked failed with the provider's error in `last_error`. A sent code is wiped from the table. Without a provider for a channel, its messages are marked `skipped`.
- **Probes:** `GET /api/health` answers without touching the database; `GET /api/ready` checks the database and that row-level security still applies, and answers 503 with the reason if not, or while the process is shutting down.
- **Security headers** on every response: a Content-Security-Policy allowing only our own scripts, HSTS on https, no framing, and no camera, microphone or location.
- **Logs:** one JSON line per API request with a request id, which the client also gets in `X-Request-Id` and in any error. `Server-Timing` on every API answer gives the server's own time, so a slow screen can be told apart from a slow network.
- **Compression:** JSON and the apps are gzipped (a test's start payload goes from ~60 KB to a fifth of that); the live event stream is not.
- **Shutdown:** on `SIGTERM` the server stops taking requests, lets running ones and jobs finish (up to 10 s) and closes the database, so the embedded one is flushed to disk.
- **Several processes or servers.** With `DATABASE_URL`, run `WEB_CONCURRENCY` processes per machine and as many machines as needed behind a load balancer. Live monitor events cross between them through Postgres NOTIFY. Each scheduled job runs in one process at a time (a Postgres advisory lock); the message sender runs everywhere. A process that crashes is replaced by the primary. Two things stay per machine: uploads (`DATA_DIR/uploads`, so give every machine the same shared volume) and the sign-in rate limits (each process counts its own).
- **Crashes:** an uncaught exception is logged and the process exits to be restarted clean, rather than serving in an unknown state.
- **Observability:** with `OTEL_EXPORTER_OTLP_ENDPOINT` set, each process pushes request durations by declared route (never a URL, id or query), database statement timings, memory, CPU and event-loop delay, traces with each statement as a child span, and its JSON log lines carrying their trace (without the IP). The browsers send their Core Web Vitals to `POST /api/vitals`, counted by app and phone or desktop. The `campus-api` alerts, SLOs and dashboard are in the school management repository (`ops/observability`). Code: `server/src/telemetry.ts`, `server/src/otel.ts`.
- **Container:** `docker build -t scored-campus .` builds the production image (the `Dockerfile` header shows how to run it); CI builds it, starts it as its unprivileged user and checks it serves and stops cleanly.

In production OTPs are never shown on screen or written to the log.

## Checks

```sh
npm run typecheck
npm test                      # unit and API tests, embedded database
DATABASE_URL=postgres://… npm test   # the same against Postgres (an empty database)
npm run e2e                   # builds, then the whole journey in Chromium
npm run hooks:install         # once per clone: typecheck, tests and a secret scan before each commit
npm run loadtest              # 200 candidates on one session, through the real server
CANDIDATES=1000 WEB_CONCURRENCY=4 DATABASE_URL=postgres://… npm run loadtest   # a thousand at once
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
