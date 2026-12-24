# GOAL-06 — ClawBox actions normalized and complete

**Status:** active
**Arbitrator:** the owner

ClawBox should call a small Konto action set and get a stable shape plus an
Open in Konto link, not a raw API payload. Status, three actions, and execute
exist. The shared normalizer, two actions, and the tests named in
[CLAWBOX-INTEGRATION.md](../CLAWBOX-INTEGRATION.md) do not.

## End state (success criteria)

- `backend/src/integration/normalize.ts` exists and is what turns loan, summary,
  and asset payloads into the stable shape: `text_summary`, `data`,
  `artifact_hint`, `preferred_visualization`, `open_in_app`.
- The curated set includes `konto.get_loan_timeline` and `konto.list_assets`
  as well as the three actions already implemented.
- Tests cover status discovery, the curated actions, normalized shapes, artifact
  hints, and deep links. The spec names `tests/api/integration-status.test.ts`
  and `tests/api/integration-actions.test.ts`.

## Exists today / Gap

- **Exists:** `backend/src/routes/integration.ts` exposes
  `GET /api/integration/status`, `GET /api/integration/actions`, and
  `POST /api/integration/execute/:actionId`. `actions.ts` implements
  `konto.get_summary`, `konto.list_loans`, and `konto.get_loan_detail`, and
  those handlers already return `text_summary`, `artifact_hint`, and
  `open_in_app` inline. `manifest.ts` and `deeplinks.ts` exist.
- **Exists:** `tests/api/integration.test.ts` checks unauthenticated
  `GET /api/integration/status` (200, `app_id: konto`, summary counts). It does
  not call execute or a normalizer.
- **Gap:** There is no `normalize.ts`. The action id union has no
  `konto.get_loan_timeline` and no `konto.list_assets`. The two test files
  named in the spec are absent. The inline shape in `actions.ts` is not the
  shared normalizer the spec asks for.

## Guardrails

- Never push to `main`. Code changes go through a branch and a pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`).
- No destructive database change, and no migration on production Turso, without
  an approved task that names the database and the change.
- Do not expose the rest of the Konto API as actions. The curated set in the
  spec is the list. No iframe-first UI; the order is text, then an artifact,
  then Open in Konto ([CLAWBOX-INTEGRATION.md](../CLAWBOX-INTEGRATION.md)).
- Money figures go through `accountBalanceEur` / `netWorthEur`
  ([MONEY.md](../MONEY.md)). No real balances in tests.
- New UI strings go in both `frontend/src/i18n/fr.json` and `en.json`.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change.
- Any migration or other write against production Turso.
- Widening the action set past the five ids in the spec.

## Active tasks

- [#7](https://github.com/angelstreet/konto/issues/7) — Finish ClawBox integration (normalize, actions, tests).

## Log

- 2026-12-03 — Goal created.
