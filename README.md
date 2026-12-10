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

`npm start` serves the API and the built apps together on port 4000. Settings come from environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port |
| `DATA_DIR` | `data` | Database, uploads and the generated secret |
| `APP_SECRET` | generated into `DATA_DIR/secret` | Signs tokens. Set it explicitly in production. |
| `PUBLIC_URL` | `http://localhost:<PORT>` | Base for links in messages and admit-card QR codes |
| `DEMO_SEED` | on | Set to `off` so an empty database stays empty |

In production OTPs are never shown on screen or written to the log.

## Checks

```sh
npm run typecheck
npm test
```

The tests cover marking, ranking, shortlist rules, eligibility, shuffling, violations, the test engine, and the API's security rules (tenant isolation, append-only tables, sign-in lockout, no answer key in the test payload, autosave ordering, auto-submit, key permissions and proctor and interviewer scoping).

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
