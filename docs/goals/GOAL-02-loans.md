# GOAL-02 — Loans phase 2 — schedule, capacity, learn content

**Status:** active
**Arbitrator:** the owner

Loans already list, open, add, edit, and delete. Phase 2 in `loan.md` and
[#5](https://github.com/angelstreet/konto/issues/5) is what is left: a real
amortization schedule on the detail page, a computed borrowing capacity on the
overview, and learn content past three static French tips.

## End state (success criteria)

- Loan detail shows an amortization schedule taken from provider data when it
  is present, otherwise computed from rate, duration, and remaining principal.
- `GET /api/loans` returns a computed `capacity_available`. The overview still
  shows the empty state when the inputs are missing.
- The Learn tab has real educational content, in French and English, not only
  the three hardcoded tips.
- Partial provider data does not crash overview or detail, including demo mode.

## Exists today / Gap

- **Exists:** `/loans` and `/loans/:loanId` render `LoansDashboard` and
  `LoanDetail`. `GET`, `POST`, `PATCH`, and `DELETE /api/loans` exist, and
  `GET /api/loans/:loanId` returns the detail, monthly split, totals, yearly
  timeline, and linked assets. The dashboard has an add/edit form and a delete
  confirmation. Overview figures (outstanding, weighted rate, average duration,
  monthly split, distribution) are computed. `capacity_available` is the
  literal `null` in `backend/src/routes/loans.ts`.
- **Exists:** When the connector sends no schedule, payments are inferred from
  transactions or from `loan_details`. `POST /api/loans/:loanId/enrich` parses
  an uploaded PDF. That response is not a schedule on the detail page.
  `POST /api/borrowing-capacity` (33% of net monthly income) and the credit
  simulator at `/simulators` are separate from the loans overview.
- **Exists:** Learn content is three static French strings, from
  `GET /api/loans/learn` and from `LEARN_ITEMS` in `LoanDetail.tsx`. They are
  not i18n keys.
- **Gap:** No period-by-period schedule on the detail API or page. Capacity on
  the loans overview is never computed. Learn copy is short and French-only.
  `loan.md` still says the dashboard is an unwired placeholder; that does not
  match `main`. Add, edit, and delete are already on `main` — do not rebuild them.

## Guardrails

- Never push to `main`. Code changes go through a branch and a pull request.
- Deploys happen only when Vercel builds `main` after the owner merges. Do not
  deploy from a branch or run a production deploy by hand.
- Never commit secrets, and never edit production env vars (Clerk, Turso,
  Powens, Coinbase, `DB_ENCRYPTION_KEY`).
- No destructive database change, and no migration on production Turso, without
  an approved task that names the database and the change.
- Follow [MONEY.md](../MONEY.md) for remaining principal and totals. Do not put
  a real balance in the repo.
- If capacity inputs are missing, keep the empty state (`loan_no_data` /
  "Pas de données"). Do not invent a number.
- Every new user-facing string lands in both `frontend/src/i18n/fr.json` and
  `en.json`, including learn content.

## Arbitration gates (always require human approval)

- Merging any pull request.
- Any production env var or secret change.
- Any migration or other write against production Turso.

## Active tasks

- [#5](https://github.com/angelstreet/konto/issues/5) — Loans phase 2. Open pull request [#14](https://github.com/angelstreet/konto/pull/14); do not start a second implementation. Treat add/edit/delete as already met unless that pull request shows a hole.

## Log

- 2026-12-03 — Goal created.
