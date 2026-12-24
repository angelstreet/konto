# Konto — Product Requirements Document

Konto is a personal and business finance cockpit for freelancers and small businesses, built around the questions in the README: how much money is actually there, where it goes each month, whether net worth is rising or falling, and how crypto and investments are performing.

This document replaces the one-line placeholder. It describes the product that is in the repository today. It does not set targets, conversion goals, or other numbers the repo does not contain.

## How to read this document

Sources, in the order used when they disagree:

1. Frontend routes in `frontend/src/App.tsx`, and the backend routers mounted from `backend/src/index.ts`.
2. [MONEY.md](MONEY.md), [INTEGRATIONS.md](INTEGRATIONS.md), [estimation.md](estimation.md), [TODO_SANDBOX.md](TODO_SANDBOX.md), [CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md), and [loan.md](../loan.md).
3. The README and [CONTRIBUTING.md](../CONTRIBUTING.md).

`loan.md` still says the loans screen is a placeholder and is not routed. `App.tsx` routes `/loans` and `/loans/:loanId`, and `backend/src/routes/loans.ts` implements the loans API. Where that happens, this PRD follows the routes and says the older doc is stale.

Anything inferred rather than stated is marked **Assumption**. There is no success-metric section because the repo does not define one.

Status words:

| Status | Meaning in this PRD |
|---|---|
| Shipped | A real screen is routed, or an API the app calls is mounted, and the docs do not call it unfinished. |
| Partial | The screen or API exists, and a doc or the code shows a gap: mock copy, a null field, credentials still required, or a spec the code has not caught up with. |
| Coming soon | The route renders `ComingSoon`, or the nav item is disabled and the page has no product behavior. |

## Target users

The README names freelancers and small business owners in France, and says the app is adaptable to other contexts.

What the product actually supports on top of that:

- One user sees personal and professional money separately or together. Accounts carry a personal/professional usage, and companies group the professional side.
- French companies are looked up by name or SIREN (`GET /api/companies/search`, `GET /api/companies/info/:siren`).
- Money is multi-currency. A balance is stored in the account's own unit (EUR, CHF, or a token quantity) and converted only at read time. See [MONEY.md](MONEY.md).
- Tax and income screens accept France and Switzerland (fiscal residency fields, a Swiss payslip parse route, and a tax estimate for `FR` and `CH`).
- Ranking benchmarks are bundled for France, Germany, Switzerland, the United States, and China.
- The interface is French and English (`frontend/src/i18n`).

**Assumption:** the primary user is a French freelancer or owner of a small company who also tracks personal assets (cash, property, loans, investments, crypto), sometimes in CHF as well as EUR. A second audience is someone trying the product through demo mode without connecting a bank. The repo does not define segments beyond the README sentence and these capabilities.

The app is read-only toward banks. The README states that Konto can read balances, transactions, and investment positions, and cannot make transfers, payments, or other transactions, and never receives bank passwords.

## Problems it is for

The README is the problem statement:

- Know the current money position, personal and professional, in one place.
- See where money goes each month.
- See whether net worth is going up or down.
- See how crypto and investments are performing.
- Export a report for the user's own follow-up.

The routes add concrete jobs around that:

- Connect an EU bank through Powens, or record a balance by hand when the provider has no usable API.
- Keep a loan portfolio (outstanding principal, payment split, linked property) next to assets.
- Compare a property's own valuation with a DVF market estimate, and look at rental yield and sell-or-hold.
- Match supplier invoices from Google Drive to bank transactions.
- Estimate French or Swiss income tax, and store a fiscal-year declaration.
- Answer a few finance questions from ClawBox or OpenClaw without exposing every endpoint to the agent ([CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md)).

**Assumption:** "accounting automation for micro-entreprises", the old placeholder line, is the direction of the coming-soon ledger, VAT, and FEC screens. It is not what the shipped app is. The shipped app is the money cockpit above.

## Product rules that are already decided

These are requirements, not implementation notes. Changing them changes the numbers users see.

**One net worth.** `netWorthEur()` in `backend/src/money.ts` is the definition used by `/api/dashboard`, `/api/v1/summary`, and the ClawBox summary:

```
netWorthEur = accountsEur + assetsGross + loansEur
```

Account balances are converted with `accountBalanceEur()`. Investment positions are a breakdown of an account that is already counted, so they are not added again. Assets enter gross; loan balances are already negative, so subtracting linked loans a second time is wrong. [MONEY.md](MONEY.md).

**Read-time conversion.** `balance` is what the provider or the user reported, in the account's unit. Prices and FX rates are applied when a total is computed. A migration must not rewrite `balance` from a price. [MONEY.md](MONEY.md).

**Loan schedule.** Remaining balance, interest rate, and monthly payment (insurance included) are the fields that agree with each other. Instalment counts from Powens and from PDF parsing disagree and are not a source for a future balance. [MONEY.md](MONEY.md). The sell-or-hold projection in `frontend/src/lib/propertyArbitrage.ts` follows the three consistent fields.

**Two property values.** `current_value` is the user's figure and is never overwritten. `estimated_value` is the DVF market figure and is refreshed on a daily job at 03:00 (`refresh-property-estimations`) and by `POST /api/estimation/refresh-all`. [estimation.md](estimation.md).

**Bank credentials stay at Powens.** Reconnect links that a person will open must land in the signed-in app (`/konto/accounts?reconnect=...`), because an `/api/bank/...` link from a notification has no Authorization header. [INTEGRATIONS.md](INTEGRATIONS.md).

**Agent UX.** For ClawBox, the order is: answer in text, then an artifact when it helps, then "Open in Konto". No iframe-first integration. [CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md).

**Demo data is not production data.** The public repo must not contain a real balance, account number, or net worth. [MONEY.md](MONEY.md).

## Current feature set

Routes below are the React routes in `App.tsx`. The app is served under `/konto/` (README). Unknown paths redirect to `/`.

### Shipped

| Surface | Route | What exists |
|---|---|---|
| Dashboard | `/` | Net worth, accounts, patrimoine history. Uses the net-worth definition above. |
| Bank accounts | `/accounts` | Powens sync, manual accounts, blockchain wallets. Consent expiry and re-auth are part of the bank API (`backend/src/routes/accounts.ts`). |
| Transactions | `/transactions` | Transaction list. Categorised amounts feed analytics. |
| Companies | `/companies` | Create, edit, delete, unlink accounts. Search uses `recherche-entreprises.api.gouv.fr`. Pappers is an optional enrichment when `PAPPERS_API_TOKEN` is set. |
| Assets | `/assets` | Real estate and other assets, costs, revenues, user value vs DVF estimate. |
| Loans | `/loans`, `/loans/:loanId` | Overview, detail, add/edit/delete, CSV export (`GET /api/loans/export.csv`), and a short learn list (`GET /api/loans/learn`). The overview renders milestone notices included on `GET /api/loans`. `GET /api/loans/notifications` is mounted as well; the page does not call it (the sandbox mock does). Desktop and mobile navigation both include Emprunts. |
| Crypto | `/crypto` | Portfolio. Hidden when the preference `hide_crypto` is set. The route stays mounted so it is not remounted on every visit. |
| Stocks and funds | `/actions-fonds` | Positions inside investment accounts (PEA, life insurance, and the other types the README lists). Same keep-alive behavior as crypto. |
| Budget and revenue/expenses | `/budget`, `/analysis` | Both render `Analytics`. Backed by `/api/analytics` and the `/api/analysis/*` routes. |
| Income | `/income` | Income entries (`/api/income`). Salary comparison uses `GET /api/salary-benchmarks`. Swiss salary-certificate parsing is `POST /api/income/parse-swiss`. |
| Annual report | `/bilan` | Personal bilan for a year (`GET /api/bilan/:year`). |
| Trends | `/trends`, `/trends-pro` | Both render `Trends`, backed by `GET /api/trends`. |
| Tax file | `/fiscal` | Stored fiscal years, file upload, eligibilities (`backend/src/routes/fiscal.ts`). This is the user's declaration record, not the estimator below. |
| Tax estimator | inside `/outils`, `POST /api/tax/estimate` | French path is commented in code as the 2024 income-tax barème. Swiss path is commented as a simplified federal plus cantonal estimate. |
| Credit simulator | `/simulators` | Borrowing capacity. `POST /api/borrowing-capacity` caps the payment at 33% of net monthly income, minus payments the caller already passes in. `GET /api/rates/current` reads `market_rates` and inserts a built-in table when that table is empty. |
| Patrimoine projection | `/simulators/patrimoine` | Projects the dashboard net worth from a monthly contribution and an annual rate. The projection math is in the page. |
| Property simulator | `/simulateur-immo` | Client-side rental cash flow and yield. |
| Sell or hold | `/property-arbitrage` | One property: value, acquisition, linked loan. Loan projection follows [MONEY.md](MONEY.md). |
| Patrimoine report | `/rapport-patrimoine` | Report page. `/reports` redirects here. APIs: `/api/report/patrimoine` and the HTML/PDF export routes on the patrimoine router. |
| Invoice reconciliation | `/reconciliation`, `/invoices` | Same `Invoices` page. Google Drive scan, OCR, and matching, as specified in [INTEGRATIONS.md](INTEGRATIONS.md). |
| Banking score | `/banking-score` | A rating computed in the page from accounts and transactions. The README calls it a financial health rating. |
| Ranking | `/ranking` | `GET /api/ranking`. Country and world scopes use `backend/data/benchmarks.json` (vintage 2022; sources are in that file's `_meta`). The `konto` scope compares with other users of this instance and returns `available: false` until 10 users have a personal account. World figures are an unweighted average of the country tables in that file. |
| Tools | `/outils` | Hub: tax estimate, borrowing capacity, links to the report, simulators, reconciliation, and settings. |
| Settings, profile, privacy | `/settings`, `/profile`, `/privacy` | Preferences, API keys (`/api/settings/api-keys`), integration keys, profile, account export and deletion. |
| More | `/more` | Mobile menu. |
| Onboarding gate | before the shell | If preferences say the user is not onboarded, `Onboarding` is shown instead of the app. Skip marks `onboarded`. |
| Auth | — | Clerk when `VITE_CLERK_PUBLISHABLE_KEY` is set. Otherwise the local login in the README. Production auth is documented as Clerk. |
| Public API | — | `backend/src/routes/api_v1.ts`: accounts, transactions, investments, assets, loans, summary, and aggregate analytics. `/api/v1/*` is not in the 60-second response cache; many other GETs are ([MONEY.md](MONEY.md)). |
| API keys and OAuth | — | Users can mint API keys. `backend/src/routes/oauth-authorize.ts` and `oauth-token.ts` are mounted. **Assumption:** this is programmatic access for integrations such as ClawBox, not a separate product screen. No frontend route is dedicated to the OAuth consent pages. |

### Partial

| Surface | What is missing |
|---|---|
| Loans, data quality | The screen is shipped. `capacity_available` is hard-coded `null` in `GET /api/loans`. The learn endpoint returns three static tips. Instalment counts must not be treated as true ([MONEY.md](MONEY.md)). `loan.md` phase 2 and phase 3 still describe work the routes have since done (navigation, add/edit, CSV export, milestone storage) and work they have not (a real capacity figure, richer learn content). |
| Loans, public API | `GET /api/v1/loans` is a flat list (name, remaining amount, rate, dates, payment). The rich portfolio payload is `GET /api/loans` and `GET /api/loans/:loanId`. ClawBox loan actions read the v1 list ([CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md)). |
| Personal and pro synthesis | `/analyse/perso` and `/analyse/pro` render `AnalysisSynthesis`. The ranking card calls `/api/ranking`. The other cards use a `mockData` constant in the page. The cash-flow card links to `/cashflow`, which is coming soon. |
| Subscriptions | `/subscriptions` renders a `MOCK_DATA` constant. `GET /api/analysis/subscriptions` exists and is not what the page displays. |
| Pro P&L | `/bilan-pro` is a real page (`GET /api/bilan-pro/:year`). That handler also returns a VAT block computed as 20% of inflow and 20% of outflow, plus invoice TVA when `tva_amount` is stored. The VAT screen is still coming soon, so this figure is not a VAT return. |
| Property ROI | `/property-roi` calls `GET /api/properties/roi`. Revenue comes from Smoobu when the user has stored a key. With no key, Smoobu is skipped. Cost matching still consults `PROPERTY_COST_PATTERNS` in `backend/src/routes/patrimoine.ts`, a fixed list of listing ids and label fragments. **Assumption:** that list is specific to one deployment and is not a rule for every user. |
| CSV import | `/import` renders `Import`, which parses a CSV and posts it. The More menu entry for `/import` is `disabled`. The desktop sidebar does not list it. The label key is "Import CSV / FEC"; the page handles CSV, and FEC export is a separate coming-soon route. |
| Demo mode | Shipped as a client-side mode: "Essayer en mode démo" or `?demo=1`, flag `localStorage.konto_sandbox`, responses intercepted by `frontend/src/sandbox.ts`. [TODO_SANDBOX.md](TODO_SANDBOX.md) (as of 2026-02-27) still describes this, including schema-drift bugs, and recommends moving demo data to an isolated backend dataset. That move is not done. `tests/e2e/sandbox.test.ts` covers activation, the badge, and that dashboard and analytics do not crash. |
| Onboarding bank button | `Onboarding` requests `GET /api/bank/connect`. The mounted connect route is `GET /api/bank/connect-url`. **Assumption:** the onboarding button does not start Powens until those paths match. Skip still works. |
| ClawBox / OpenClaw | `GET /api/integration/status`, `GET /api/integration/actions`, and `POST /api/integration/execute/:actionId` are mounted. The action catalog implements `konto.get_summary`, `konto.list_loans`, and `konto.get_loan_detail`. The doc's initial set also names `konto.get_loan_timeline` and `konto.list_assets`; those ids are not in `backend/src/integration/actions.ts`. `backend/src/integration/normalize.ts` is not in the tree. `actions.ts`, `manifest.ts`, and `deeplinks.ts` are. |
| Ranking as a market statistic | The screen works. The world number is an unweighted mean of five country tables from 2022. **Assumption:** that is good enough for an in-app comparison and is not a published wealth statistic. |
| Salary benchmarks | `GET /api/salary-benchmarks` returns tables written in `backend/src/routes/analytics.ts` for FR, CH, US, UK, and DE, for 2021–2023. The file does not cite a source next to those arrays. They are separate from `benchmarks.json`. |
| Budget page file | `frontend/src/pages/Budget.tsx` calls `/api/budget/cashflow` and is not referenced by `App.tsx`. `/budget` renders `Analytics`. **Assumption:** `Budget.tsx` is unused by the product shell. |
| Kozy | `GET /api/kozy/properties` proxies `KOZY_API_URL` (default `http://127.0.0.1:5174`) and returns an empty list on failure. No frontend route and no section in [INTEGRATIONS.md](INTEGRATIONS.md). **Assumption:** this is a local companion hook, not a shipped Konto screen. |

### Coming soon

These four routes render `ComingSoon` (`frontend/src/pages/ComingSoon.tsx`):

| Route | Nav label (en) | Where it appears |
|---|---|---|
| `/cashflow` | Cash flow | Not in the sidebar. Linked from the synthesis card. Listed in the mobile "more" path set so the More tab stays active. |
| `/ledger` | General ledger | Sidebar and More, both `disabled`. |
| `/vat` | VAT | Sidebar and More, both `disabled`. |
| `/fec-export` | FEC export | No sidebar or More entry. Reachable by URL. Listed in the mobile "more" path set. |

Related APIs that are already mounted, and are not these pages:

- `GET /api/budget/cashflow` and `GET /api/analysis/cashflow` (the second is used by the calendar heatmap).
- The 20% VAT block inside `GET /api/bilan-pro/:year`.

No ledger or FEC endpoint showed up in the route modules. **Assumption:** ledger and FEC export have no backend yet.

### Docs that no longer match the routes

Worth knowing so the next change does not "restore" a placeholder:

- [loan.md](../loan.md) says `LoansDashboard` is placeholder-only and unwired. The page, `LoanDetail`, the nav entries, and `/api/loans` are implemented.
- [TODO_SANDBOX.md](TODO_SANDBOX.md) still matches the client-side demo.
- [CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md) describes a target layout. Part of it is in the tree; the timeline action, the assets action, and `normalize.ts` are not. The execute route, which the doc lists as later, is already mounted.

## Integrations

Status labels below are the ones [INTEGRATIONS.md](INTEGRATIONS.md) uses, except where a route exists and that doc is silent.

| Provider | Role | Status |
|---|---|---|
| Powens | EU bank balances and transactions (BNP, Crédit Mutuel/CIC, Société Générale, LCL, Caisse d'Épargne, La Banque Postale, and the rest of the connector catalogue). Not Revolut, Yuh, eToro, Coinbase, or raw crypto wallets. | Live. PSD2 consent is renewed by the account holder, roughly every 90–180 days. The app stores `consent_expires_at` and shows a re-auth state on `SCARequired`. There is no Powens webhook; stale sync is the `refresh-stale-connections` job (older than 7 days) plus manual sync. Which Powens domain production uses has to be read from a minted reconnect URL, not assumed from the sealed env var. |
| Manual accounts | Revolut, Yuh, eToro, and anything Powens does not cover. | Live. The user types the balance. |
| Public chains | BTC (address or xpub), ETH, Base, Polygon, BNB Chain, Avalanche, Arbitrum, Optimism, XRP, Solana. | Live. No API key. MetaMask is one-click for EVM addresses. |
| CoinGecko | EUR and USD prices and 24h change for tokens in `CG_MAP`. | Live. No key. Cached 5 minutes. POL must be `polygon-ecosystem-token`. Fiat rates are ECB via Frankfurter, cached 12 hours, with a static fallback. XOF is pegged and not quoted. |
| Coinbase OAuth | Wallet balances and Coinbase's own EUR valuation (`balance_native`). | Backend routes exist (`/api/coinbase/connect-url`, callback, `POST /api/coinbase/sync`, plus an API-key connect). [INTEGRATIONS.md](INTEGRATIONS.md) says this still needs an OAuth app registration before it is live. |
| Binance | API-key connect, status, sync, disconnect (`backend/src/routes/crypto.ts`). | The README lists Binance under the crypto portfolio. [INTEGRATIONS.md](INTEGRATIONS.md) has no Binance section. **Assumption:** treat it as implemented in code, not as a documented live provider, until that doc says otherwise. |
| Google Drive | Read-only invoice scan and rapprochement. One Drive connection per user, folder chosen per company. | Live. Match threshold and the three-tier OCR pipeline are specified in [INTEGRATIONS.md](INTEGRATIONS.md). |
| Smoobu | Apartment revenue for property ROI. | README lists `SMOOBU_API_KEY`. The ROI route reads an encrypted key from user preferences and calls Smoobu when it is set. |
| Pappers | Extra company fields (capital, VAT number, RCS) on `GET /api/companies/info/:siren`. | Optional. Company search works from the public French registry without it. |
| Clerk | Production sign-in. Local `users` row keyed by `clerk_user_id` for ClawBox. | Optional. Local dev runs without it. |
| DVF / api-adresse | Geocode and market estimate for real estate. | Live. Years 2024, 2023, 2022. Algorithm in [estimation.md](estimation.md). |
| ClawBox / OpenClaw | Curated actions, not the full API. | Partial. See the feature table. |
| Kozy | Proxy to a local properties API. | Undocumented. Fails open to `{ properties: [] }`. |

Revolut personal, eToro, and Yuh have no practical API. The product workaround is a manual account ([INTEGRATIONS.md](INTEGRATIONS.md)).

Background jobs present in `backend/src/jobs/`: stale-connection refresh, daily patrimoine snapshots, property-estimate refresh, audit-log cleanup, Turso token rotation, and a cron monitor exposed at `GET /api/health/cron`.

## Non-goals

[CONTRIBUTING.md](../CONTRIBUTING.md) is current policy for what the project will not take as a pull request:

- Major architecture changes.
- New integrations (bank providers and the like).
- Translations, for now.

The French and English catalogs are already shipped. New languages, and copy changes framed as translation work, are outside contribution scope until that line changes.

Also out of product scope, from the README and the integration doc:

- Initiating payments, transfers, or any write against a bank.
- Storing or seeing bank passwords.
- Putting Konto in an iframe as the v1 ClawBox experience.
- Handing the agent every Konto endpoint. The agent gets the curated action list.
- Konto owning agent orchestration, artifact rendering, or cross-app UX. That stays with ClawBox / OpenClaw.
- Summing raw `balance` columns, adding investment rows on top of account balances, or subtracting linked loans twice.

**Assumption:** "no new integrations" covers new bank aggregators and new third-party products. Finishing credentials for Coinbase, which already has routes and a setup section, is activation of an existing integration, not a new one. A Powens webhook is suggested in [INTEGRATIONS.md](INTEGRATIONS.md) and is also new surface area; it is an open question under the contribution freeze, not a committed item.

[TODO_SANDBOX.md](TODO_SANDBOX.md) recommends replacing client-side demo interception with a dedicated demo database. That is an architecture change. It stays a documented recommendation, not an accepted contribution, while the freeze above stands.

## How work is tracked

From [CONTRIBUTING.md](../CONTRIBUTING.md):

- Open an issue before a pull request, and discuss the change there. Unsolicited pull requests may be closed without review.
- One pull request per feature or fix.
- The pull request body contains a line `Closes #` followed by the issue number.
- `tsc --noEmit` passes. In this repo that is `npx -w backend tsc --noEmit` and `npx -w frontend tsc --noEmit` (frontend `noEmit` is already set in its tsconfig; CI runs the backend check via `npx -w backend tsc --noEmit`).
- No hardcoded secrets or personal data. [MONEY.md](MONEY.md) also forbids committing a real balance, account number, or net worth.
- Commit messages use Conventional Commits (`feat:`, `fix:`, `docs:`, and the other types already used on `main`).

Issue forms live in `.github/ISSUE_TEMPLATE/`. The labels that exist on the repository are `ci`, `integration`, `feature`, `docs`, and `chore`. The feature form applies `feature`. A bug has no label of its own; the form asks which of those five fits, and a maintainer applies it.

**Assumption:** issue #9 says Konto work is also tracked on a GitHub Projects board. The repository does not name that board or its columns, so this PRD does not invent them.

## Open questions

The repo argues both sides of these. None of them are resolved here.

1. **Powens domain.** On 1 Nov 2026 the minted reconnect URL used a sandbox domain belonging to another app. Production may still be on a sandbox catalogue, which only has a fraction of the connectors. Confirm from a live reconnect URL.
2. **SCA timing.** Without a webhook, a lapsed consent is noticed on sync or by the 7-day job. Is that delay acceptable?
3. **Coinbase.** The integration doc stops at "register the OAuth app". Is that still blocked, and is the API-key connect route the supported alternative?
4. **Binance and Kozy.** Code exists; the integrations guide does not classify them. Are they supported product integrations?
5. **Demo architecture vs the contribution freeze.** Client-side mocks have already drifted (`totalIncome` vs `total_income`, dashboard scope shape). The recommended fix is a backend demo dataset. CONTRIBUTING currently refuses major architecture changes.
6. **SECURITY.md demo vs TODO_SANDBOX.** The sandbox doc describes a browser interceptor. SECURITY.md also mentions a `demo@konto.app` user and the Powens sandbox. **Assumption:** those are two different "demo" ideas, and only the client interceptor is what the login button does.
7. **Loans.** Should `capacity_available` stay null until borrowing capacity is wired to the portfolio, or should the loans screen call the existing borrowing-capacity endpoint? Should the UI stop showing instalment counts that [MONEY.md](MONEY.md) says are wrong? `loan.md` is not a safe backlog; it describes a screen that has since been built.
8. **Cash flow.** Two cash-flow APIs exist, `Budget.tsx` is unrouted, and `/cashflow` is a coming-soon page that the synthesis card still links to, with placeholder copy. Which of those is the cash-flow feature?
9. **VAT.** Is the 20% block on the pro P&L a temporary stand-in, and is `/vat` meant to replace it? The repo does not say.
10. **FEC.** The import label says "CSV / FEC" and `/fec-export` is an empty route. Is FEC in scope at all before the contribution rules change?
11. **Synthesis and subscriptions.** Should those pages be wired to `/api/analysis/summary` and `/api/analysis/subscriptions`, or are the constants intentional samples? **Assumption:** they are unfinished, because the APIs exist beside the constants.
12. **Ranking.** Is an unweighted average of five 2022 country tables the comparison the ranking page should keep showing?
13. **Salary tables.** The arrays in the analytics route and `benchmarks.json` are different datasets. Which one should the income page use, and what is the source of the route arrays?
14. **Tax estimator vs the fiscal file.** The estimator's French table is labeled 2024 in a comment, and the Swiss path is labeled simplified. The repo does not say these match the current official barème, or how they relate to a stored `/fiscal` declaration.
15. **ClawBox actions.** Ship `konto.get_loan_timeline` and `konto.list_assets`, and add `normalize.ts`, or is the three-action catalog the v1 cut? The doc's test filenames (`integration-status.test.ts`, `integration-actions.test.ts`) are not the file that exists (`tests/api/integration.test.ts`). This PRD does not claim what that test covers.
16. **Onboarding URL.** Should the first-run bank button call `/api/bank/connect-url`?
17. **Translations.** The product is bilingual and CONTRIBUTING refuses translation PRs. Copy fixes in the existing catalogs need an explicit exception or a policy change.

## Roadmap

Only items the repo already asks for. No dates and no numeric targets.

### 1. Stop showing numbers the docs already distrust

- Keep totals on `accountBalanceEur()` / `netWorthEur()`. Do not reintroduce a second net-worth formula.
- On loans, project from balance, rate, and monthly payment. Do not treat `installments_paid`, `installments_left`, or `duration_months` as the remaining term ([MONEY.md](MONEY.md)).
- Keep `current_value` and `estimated_value` separate ([estimation.md](estimation.md)).

### 2. Finish screens that are routed but not real

- Replace the synthesis `mockData` cards and the subscriptions `MOCK_DATA` with the analysis APIs that already exist, or remove the cards until then.
- Decide the cash-flow page: either build `/cashflow` on `GET /api/analysis/cashflow` and `GET /api/budget/cashflow`, or stop linking to it.
- Point onboarding at `GET /api/bank/connect-url`, if question 16 is answered that way.
- Put CSV import in the navigation, or drop the disabled More entry. FEC stays coming soon until there is a spec.

### 3. Loans, the gaps that are still in the code

From the live handlers, not from the stale parts of [loan.md](../loan.md):

- `capacity_available` is null.
- Learn content is three fixed paragraphs.
- The v1 loan payload is thinner than `/api/loans/:loanId`, which is what the detail page and a future `konto.get_loan_detail` source would want. The integration doc already allows a dedicated detail endpoint later.

Milestone storage and CSV export are already implemented; they are not roadmap items.

### 4. ClawBox, the remainder of the written plan

[CLAWBOX-INTEGRATION.md](CLAWBOX-INTEGRATION.md) still asks for:

- `konto.get_loan_timeline` and `konto.list_assets`.
- `backend/src/integration/normalize.ts`.
- Tests for status, the curated actions, normalized shapes, and deep links.
- A check against a real signed-in account: status, loan end dates, artifacts, and "Open in Konto" landing on `/dashboard`, `/loans`, `/loans/:id`, or `/assets`.

Do not expand past that set until the doc does. The UX order (text, artifact, open in app) stays.

### 5. Demo mode, only if the architecture freeze is lifted

[TODO_SANDBOX.md](TODO_SANDBOX.md) is the spec: Clerk demo sessions, an isolated dataset, the same API as production, a daily reset from a seed, and a frontend that only shows the badge. Until CONTRIBUTING allows that change, the work is to keep `frontend/src/sandbox.ts` in sync with the responses the pages actually read, which is the failure the doc already recorded.

### 6. Coming soon, with no design in the repo yet

`/ledger`, `/vat`, and `/fec-export` are named in navigation and have no behavior. A feature issue has to define them before an implementation PR. The pro P&L's 20% VAT block should be reconciled with `/vat` in that issue, not copied forward as the rule.

### Noted in docs, not scheduled

- DVF upgrades listed at the end of [estimation.md](estimation.md): data.gouv enrichment, a confidence score, weighting. The current median-of-nearest-comparables algorithm stays until one of those is specified.
- Powens webhook, Coinbase app registration, and any new provider. See non-goals and questions 2, 3, and 4.
- New languages.

## Assumptions index

Collected so a reader can grep them:

- Primary user is a French freelancer or small-company owner with personal assets; demo visitors are a second audience.
- The old "accounting automation" line describes the coming-soon ledger, VAT, and FEC routes, not the shipped cockpit.
- OAuth authorize/token routes are for programmatic clients, not a user-facing product area.
- Binance is code-complete and undocumented. Kozy is an optional local proxy, not a Konto screen.
- `PROPERTY_COST_PATTERNS` is deployment-specific.
- `Budget.tsx` is unrouted and unused by the shell.
- Synthesis constants and subscription constants are unfinished, not sample content we intend to keep.
- The ranking world average is an in-app comparison, not an official statistic.
- The onboarding bank button calls a path that is not mounted.
- SECURITY.md's demo user and the client sandbox are different mechanisms.
- "No new integrations" does not by itself forbid turning on Coinbase credentials that the integrations doc already describes. It does block new providers. The Powens webhook is undecided.
