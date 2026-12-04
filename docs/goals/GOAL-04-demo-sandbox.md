# GOAL-04 — Demo mode on an isolated dataset

**Status:** active
**Arbitrator:** the owner

Demo mode is a fetch interceptor in the browser. It should become a
Clerk-authenticated session on a dataset that is not production, with the same
API, reset on a schedule, and a frontend that only shows the badge.

## End state (success criteria)

- Demo sessions authenticate with Clerk. The frontend has no hardcoded demo password.
- Demo reads and writes an isolated dataset (a dedicated demo database unless
  an approved task chooses another isolation boundary), and that dataset resets
  daily from a seed snapshot.
- API paths and response shapes match production. Frontend demo logic is the badge.
- `tests/e2e/sandbox.test.ts` still covers activation, the badge, and the pages
  that must not crash.

## Exists today / Gap

- **Exists:** Login renders "Essayer en mode démo" (`Login.tsx` and `App.tsx`).
  `?demo=1` and `mode=demo` call `enableSandbox()` in `frontend/src/main.tsx`.
  The flag is `localStorage.konto_sandbox = "true"`. `frontend/src/sandbox.ts`
  intercepts `fetch` and keeps edits in `konto_sandbox_data`. The sidebar badge
  text is `Demo`. `tests/e2e/sandbox.test.ts` checks activation, that badge,
  and that the mocked analytics and dashboard payloads do not crash the pages.
- **Exists:** [TODO_SANDBOX.md](../TODO_SANDBOX.md) records the target above and
  two schema-drift crashes already seen (dashboard scoped request shape,
  analytics `totalIncome` vs `total_income`).
- **Gap:** Nothing routes a demo session to a separate database. There is no
  daily reset. Demo writes never reach the API, so they die with the browser.

## Guardrails

- Never push to `main`. Code changes go through a branch and a pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`). Demo credentials, if any, are not
  production credentials and are still not committed.
- Demo data never shares the production Turso database. No destructive change,
  and no migration on production Turso, without an approved task that names the
  database and the change.
- Do not put a hardcoded password back in the frontend.
- New UI strings go in both `frontend/src/i18n/fr.json` and `en.json`. The
  existing demo button is still a hardcoded French string; a task that touches
  it brings the pair along.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change, including creating the demo database
  and storing its URL and token.
- Any migration or other write against production Turso.
- Scheduling the daily demo reset, and any restore of that dataset.

## Active tasks

- [#2](https://github.com/angelstreet/konto/issues/2) — Move the demo sandbox onto an isolated backend dataset.

## Log

- 2026-12-03 — Goal created.
