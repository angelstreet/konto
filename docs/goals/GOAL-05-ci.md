# GOAL-05 — CI runs Vitest and tells the truth about lint

**Status:** active
**Arbitrator:** the owner

Pull requests can merge without the test suite running. The only GitHub Actions
job is named Lint & Build and does not lint. This goal makes CI run `npm test`
and makes the job name match the steps.

## End state (success criteria)

- `.github/workflows/ci.yml` runs `npm test` (`vitest run`) on pull requests and
  on pushes to `main` and `dev`. A failing test fails the workflow.
- Either the job is renamed so the name matches what it does, or a real lint
  step is added and the name stays honest.
- The frontend production build and backend `tsc --noEmit` still run.

## Exists today / Gap

- **Exists:** `.github/workflows/ci.yml` runs on push and pull request to `main`
  and `dev`. Job `lint-and-build` ("Lint & Build") runs
  `npm run build -w frontend` and `npx -w backend tsc --noEmit` only.
- **Exists:** The root `package.json` script `test` is `vitest run`, with
  `test:api` and `test:e2e` beside it. There is no `lint` script.
- **Gap:** CI never runs Vitest and never lints. The job name claims a lint
  that is not there.

## Guardrails

- Never push to `main`. The workflow change itself goes through a branch and a
  pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`). CI must not print them.
- Do not delete, skip, or weaken a test to make the workflow green. If a test
  is wrong, the fix is a separate change with evidence.
- No destructive database change, and no migration on production Turso, without
  an approved task that names the database and the change.
- Adding a linter is allowed only if it actually runs. Renaming the job without
  a linter is the other option in [#1](https://github.com/angelstreet/konto/issues/1);
  do not do both halfway.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change, including secrets added to GitHub
  Actions.
- Any migration or other write against production Turso.

## Active tasks

- [#1](https://github.com/angelstreet/konto/issues/1) — Run Vitest in GitHub Actions and fix the Lint job name.

## Log

- 2026-12-03 — Goal created.
