# GOAL-01 — Reliable Powens and Coinbase aggregation

**Status:** active
**Arbitrator:** the owner

French bank connections and Coinbase wallets stay current, and the production
Powens app is the real connector catalogue. Consent and SCA changes apply when
Powens sends them, instead of on the next sync. Coinbase connect works once the
OAuth app and production secrets exist.

## End state (success criteria)

- A backend webhook accepts Powens consent and SCA events (at least `SCARequired`
  and connection-state changes), rejects payloads that do not verify as Powens,
  and updates `bank_accounts.sca_required` and the related connection fields.
- `docs/INTEGRATIONS.md` records the production Powens domain, read from a minted
  reconnect URL's `domain` parameter, and states that it is a production domain
  for this app (not a sandbox, not another app's sandbox), with the date checked.
- Production Coinbase connect → callback → token refresh → `POST /api/coinbase/sync`
  works. Secrets stay in the production environment. Sync writes the token
  quantity to `balance` and Coinbase's EUR valuation to `balance_native`.

## Exists today / Gap

- **Exists:** Powens connect, callback, sync, and reconnect are implemented.
  Sync stores `sca_required`, `consent_expires_at`, and `provider_state`.
  `backend/src/index.ts` imports `backend/src/jobs/refreshStaleConnections.ts`,
  which schedules itself with node-cron (`0 */6 * * *`) and treats a Powens
  account as stale after 7 days. SCA is detected by pulling connection state, not by a webhook.
  `docs/INTEGRATIONS.md` says there is no Powens webhook endpoint, and none
  exists under `backend/src`.
- **Exists:** Coinbase OAuth lives in `backend/src/routes/crypto.ts`
  (`GET /api/coinbase/connect-url`, `GET /api/coinbase-callback`,
  `POST /api/coinbase/sync`, plus refresh). Connect returns 400 when
  `COINBASE_CLIENT_ID` is empty. Sync writes `balance` and `balance_native`.
- **Gap:** No webhook, so consent expiry waits for a sync or the cron. On
  1 Nov 2026 the production reconnect URL used a sandbox domain belonging to
  another app (`docs/INTEGRATIONS.md`). That domain was not re-checked for
  this goal. Whether a Coinbase OAuth app or production client id and secret
  exist was not checked — Vercel env values were not read. The Coinbase steps
  in `docs/INTEGRATIONS.md` still say `~/.openclaw/.env` and
  `pm2 restart konto-backend`; production deploys from Vercel
  (`docs/DEPLOYMENT.md`). Whether the node-cron process stays alive on Vercel
  serverless is unverified.

## Guardrails

- Never push to `main`. Code changes go through a branch and a pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`). Do not copy those values into the
  repo, a log, or a doc.
- No destructive database change, and no migration on production Turso, without
  an approved task that names the database and the change.
- Do not complete a bank SCA or enter bank credentials for a user. PSD2 renewal
  is the account holder's.
- Follow [MONEY.md](../MONEY.md): never `SUM(balance)`. Coinbase token quantity
  stays in `balance`; euros stay in `balance_native`. This repo is public — no
  real balance, IBAN, or token in a commit.
- New or changed UI strings go in both `frontend/src/i18n/fr.json` and `en.json`.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change.
- Any migration or other write against production Turso.
- Creating or editing the Powens app or the Coinbase OAuth app (domain, redirect
  URI, scopes, client id).

## Active tasks

- [#3](https://github.com/angelstreet/konto/issues/3) — Powens webhook for consent and SCA events. Open pull request [#13](https://github.com/angelstreet/konto/pull/13); do not start a second implementation.
- [#4](https://github.com/angelstreet/konto/issues/4) — Confirm the production Powens domain is not a sandbox.
- [#8](https://github.com/angelstreet/konto/issues/8) — Activate Coinbase OAuth. Open pull request [#12](https://github.com/angelstreet/konto/pull/12); do not start a second implementation.

## Log

- 2026-12-03 — Goal created.
