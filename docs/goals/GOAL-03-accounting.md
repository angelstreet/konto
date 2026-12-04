# GOAL-03 — Real cashflow, ledger, VAT, and FEC pages

**Status:** active
**Arbitrator:** the owner

Four accounting routes still render ComingSoon. This goal is the near-term
slice of [TAX-SPEC.md](../TAX-SPEC.md): a cashflow page, a general ledger, a
VAT view grounded in invoice VAT, and an FEC file. It is not a liasse, and it
does not file anything with the tax office.

## End state (success criteria)

- `/cashflow`, `/ledger`, `/vat`, and `/fec-export` each render a real page
  wired to an API, with French and English strings, and they do not crash on
  empty, partial, or demo data.
- FEC export produces a usable FEC file.
- Tests cover routing and the main happy path for each page and for the export.
- The VAT page does not present the bilan 20% transaction estimate as a VAT return.

## Exists today / Gap

- **Exists:** In `frontend/src/App.tsx` those four routes render `ComingSoon`.
  `nav_cashflow`, `nav_ledger`, `nav_vat`, and `nav_fec_export` exist in
  `fr.json` and `en.json`. The sidebar marks ledger and VAT `disabled: true`.
  `AnalysisSynthesis` links its cashflow card to `/cashflow`.
- **Exists:** `GET /api/budget/cashflow` and `GET /api/analysis/cashflow`
  already return cashflow data. The `/budget` route renders `Analytics`.
  `frontend/src/pages/Budget.tsx` calls the budget cashflow API and is not
  imported anywhere. `/fiscal` stores a personal tax breakdown.
  `POST /api/tax/estimate` estimates French or Swiss income tax.
  `GET /api/bilan/:year` builds an annual statement and estimates TVA as 20%
  of signed transaction totals. Invoice scan stores `tva_amount` and `tva_rate`.
- **Gap:** No ledger page, no VAT declaration page, no FEC writer. The only
  `fec-export` references in the app are the ComingSoon route and a BottomNav
  path. [TAX-SPEC.md](../TAX-SPEC.md) (CA3/CA12, liasse, IS, IR cases) is a
  specification, not implemented behavior, and those declarations are outside
  this goal. `docs/ARCHITECTURE.md` still describes `/analysis` as ComingSoon
  and `/budget` as its own cashflow page; trust `App.tsx`.

## Guardrails

- Never push to `main`. Code changes go through a branch and a pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`).
- No destructive database change, and no migration on production Turso, without
  an approved task that names the database and the change.
- Follow [MONEY.md](../MONEY.md). Do not commit a real balance, invoice, or FEC
  fixture from production data.
- Do not file a declaration, and do not treat TAX-SPEC items marked for an
  accountant (liasse judgment, irreversible SCI elections) as automatable here.
- New UI strings go in both `frontend/src/i18n/fr.json` and `en.json`.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change.
- Any migration or other write against production Turso.

## Active tasks

- [#6](https://github.com/angelstreet/konto/issues/6) — Replace the ComingSoon stubs for cashflow, ledger, VAT, and FEC export.

## Log

- 2026-12-03 — Goal created.
