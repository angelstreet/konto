# Konto — Architecture

## Overview

Konto is a monorepo with two workspaces: `frontend` (React SPA) and `backend` (Hono API). The frontend communicates with the backend via REST API. Data is stored in Turso (libSQL/SQLite).

**Before touching any code that sums, converts or displays an amount, read
[MONEY.md](MONEY.md).** Account balances are stored in each account's own unit
(euros, CHF, or a raw token quantity), there is one shared net-worth definition,
and the responses are cached for 60 seconds — all three have caused wrong
numbers in production.

## Frontend

### Pages & Routes

All routes are under the `/konto` base path.

| Route | Component | Description |
|-------|-----------|-------------|
| `/` | `Dashboard` | Net worth overview, account breakdown, patrimoine chart |
| `/accounts` | `Accounts` | Bank accounts list, add manual/blockchain/Powens accounts |
| `/transactions` | `Transactions` | Transaction list with search/filter |
| `/companies` | `Company` | Manage companies (SIREN lookup, link accounts) |
| `/assets` | `Assets` | Real estate, vehicles, valuables — with costs/revenues |
| `/budget` | `Budget` | Cashflow analysis by category/month |
| `/income` | `Income` | Income history by year/employer |
| `/retirement` | `Retirement` | Pension documents (Info Retraite career statement, AXA pension certificate), read from the PDF in the browser |
| `/reports` | `Report` | Patrimoine report generator |
| `/simulators` | `CreditSimulator` | Credit simulation + borrowing capacity |
| `/settings` | `Settings` | App settings |
| `/analytics` | `Analytics` | Revenue & expense analytics with cached metrics |
| `/outils` | `Outils` | Tools hub page (2×2 grid) — quick access to simulators and utilities |
| `/bilan` | `Bilan` | Annual balance sheet (bilan annuel) |
| `/invoices` | `Invoices` | Invoice management with Google Drive scanning & transaction matching |
| `/assistant` | `OpenAssistant` | Opens the chat panel (floating button on every page): chat over the user's own data, with their own AI provider key |
| `/analyses-ia` | `Insights` | A few lines about one month, generated on request with the Assistant's provider |
| `/onboarding` | `Onboarding` | New user onboarding wizard |
| `/analysis` | ComingSoon | Placeholder |
| `/cashflow` | ComingSoon | Placeholder |
| `/ledger` | ComingSoon | Placeholder |
| `/vat` | ComingSoon | Placeholder |
| `/fec-export` | ComingSoon | Placeholder |
| `/import` | ComingSoon | Placeholder |
| `/reconciliation` | ComingSoon | Placeholder |

### Key Components

- **Layout** — Sidebar navigation + bottom nav (mobile) + logout
- **FilterContext** — Global scope filter (all / personal / professional / per company)
- **ScopeSelect** — Dropdown to switch scope
- **PatrimoineChart** — Recharts line chart for patrimoine history
- **DistributionDonut** — Personal vs professional split donut
- **PatrimoineCard** — Every holding on one line, assets and accounts in separate sections

### Auth (Current)

Simple localStorage flag (`konto_auth`). Login page with hardcoded access. Will be replaced by Clerk.

## Backend

### API Endpoints

All endpoints are prefixed with `/api/`.

#### Health
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Health check |

#### Users
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/users` | The caller's own user row |

#### Companies
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/companies` | List user's companies |
| POST | `/api/companies` | Create company |
| PATCH | `/api/companies/:id` | Update company |
| DELETE | `/api/companies/:id` | Delete company (unlinks accounts) |
| POST | `/api/companies/:id/unlink-all` | Unlink all accounts from company |
| GET | `/api/companies/search?q=` | Search companies via API Gouv |
| GET | `/api/companies/info/:siren` | Detailed company info (Gouv + Pappers + societe.com) |

#### Bank Accounts
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/bank/accounts` | List accounts (filter: `usage`, `company_id`) |
| PATCH | `/api/bank/accounts/:id` | Update account (name, type, usage, company) |
| DELETE | `/api/bank/accounts/:id` | Delete account + transactions |
| POST | `/api/accounts/manual` | Create manual account |
| POST | `/api/accounts/:id/update-balance` | Update manual account balance |
| POST | `/api/accounts/blockchain` | Add blockchain wallet (BTC/ETH/SOL) |
| POST | `/api/accounts/:id/sync-blockchain` | Refresh blockchain balance |

#### Bank Connections (Powens)
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/bank/connect-url` | Get Powens webview URL |
| GET | `/api/bank-callback` | Powens OAuth callback |
| GET | `/api/bank/connections` | List active connections |
| POST | `/api/bank/sync` | Sync all connected accounts |
| POST | `/api/bank/accounts/:id/sync` | Sync transactions for one account |

#### Coinbase
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/coinbase/connect-url` | Get Coinbase OAuth URL |
| GET | `/api/coinbase-callback` | Coinbase OAuth callback |
| POST | `/api/coinbase/sync` | Sync all Coinbase wallets |

#### Transactions
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/transactions` | List transactions (filter: `account_id`, `search`, `usage`, `company_id`, `year`, `month`, `category`, `asset_id`, `direction`, `limit`, `offset`) |
| GET | `/api/transactions/categories` | EUR totals per category, same filters except `category` and `direction`. Transfers between own accounts are left out and returned as `own_transfers`; without `account_id`, only visible current and savings accounts count, as in insights. `direction` (`debit`/`credit`) on the list keeps only the rows counted here |
| GET | `/api/transactions/tags` | EUR in, out and net per tag, counted like the categories above. A payment with two tags counts in both, so tag totals are never added up. `tag` (an id, or `none`) filters the list and the categories. `direction=all` keeps the list to the rows counted here |
| PATCH | `/api/transactions/:id/tags` | `{ tags: [names], scope }`: the full tag list of a payment; missing tags are created. `scope` is `one`, `similar` (same payee and direction, past and future) or `same_amount`, and carries only the tags added or removed (all of them when none changed) |
| GET, PATCH, DELETE | `/api/tags`, `/api/tags/:id` | List, rename, delete tags |

#### Assets
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/assets` | List assets (filter: `type`) with costs/revenues |
| GET | `/api/assets/:id` | Get single asset |
| POST | `/api/assets` | Create asset (with costs/revenues) |
| PATCH | `/api/assets/:id` | Update asset |
| DELETE | `/api/assets/:id` | Delete asset + costs + revenues |

#### Dashboard & History
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/dashboard` | Aggregated dashboard (balances, patrimoine, distribution) |
| POST | `/api/dashboard/snapshot` | Save daily patrimoine snapshot |
| GET | `/api/dashboard/history` | Patrimoine history (filter: `range`, `category`, `net`, `usage`, `company_id`, `exclude_crypto`, `asset_class` = `crypto` or `funds`) |

#### Budget & Cashflow
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/budget/cashflow` | Cashflow breakdown by category/month |

#### Reports
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/report/patrimoine` | Patrimoine report data (sections: bank, immobilier, crypto, stocks) |

#### Credit & Rates
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/rates/current` | Current mortgage rates by duration |
| POST | `/api/borrowing-capacity` | Calculate max borrowing capacity |

#### Income & Tax
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/income` | List income entries |
| POST | `/api/income` | Add income entry |
| PUT | `/api/income/:id` | Update income entry |
| DELETE | `/api/income/:id` | Delete income entry |
| POST | `/api/tax/estimate` | Estimate income tax (FR progressive / CH cantonal) |

#### Analytics
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/analytics` | Get cached analytics (query: `period`) |
| POST | `/api/analytics/recompute` | Force recompute analytics |

#### Bilan
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/bilan/:year` | Annual balance sheet (actif/passif) |

#### Invoices
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/invoices` | List invoices |
| POST | `/api/invoices/scan` | Scan invoices from Google Drive |
| DELETE | `/api/invoices/:id` | Delete invoice |
| POST | `/api/invoices/:id/match` | Match invoice to transaction |
| POST | `/api/invoices/:id/unmatch` | Unmatch invoice from transaction |
| GET | `/api/invoices/stats` | Invoice matching statistics |

#### Google Drive
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/drive/status` | Check Drive connection status |
| POST | `/api/drive/connect` | Connect Google Drive (OAuth) |
| DELETE | `/api/drive/disconnect` | Disconnect Google Drive |

#### Kozy Integration
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/kozy/properties` | Fetch properties from Kozy |

#### Crypto Prices
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/crypto/prices?ids=` | Crypto prices from CoinGecko (EUR/USD + 24h change) |

#### Property Estimation
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/estimation/geocode?q=` | Geocode address (api-adresse.data.gouv.fr) |
| GET | `/api/estimation/price` | Estimate property price from DVF sales data |

#### AI Assistant
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/assistant/settings` | Provider, model, effort and last 4 characters of the key (never the key) |
| PUT | `/api/assistant/settings` | Check and save a key, or change the model or the effort level |
| DELETE | `/api/assistant/settings` | Delete the key |
| GET | `/api/assistant/models` | Models the key can use |
| POST | `/api/assistant/chat` | One answer, streamed as one JSON object per line |
| POST | `/api/assistant/actions` | Save a change the user confirmed in the form |

#### AI Insights

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/insights?scope=&month=` | Stored generations (`scope`: `personal`, `holding`, `all`); never generates |
| POST | `/api/insights` | Compute the month's figures and word them; returns time, tokens and model |
| POST | `/api/insights/dismissals` | Mark an unusual expense as normal |

Konto computes every figure (`backend/src/insights/`). The provider gets topics, directions and placeholders only; an answer holding a number of its own is replaced by fixed templates. Holding means the professional side (companies and SCIs).

#### Retirement documents
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/retirement/documents` | The user's pension documents, decrypted, newest first |
| POST | `/api/retirement/documents` | Save one document from its recognised text and page images. Same country, date and contract replaces |
| GET | `/api/retirement/documents/:id/pages` | Page images of one document |
| DELETE | `/api/retirement/documents/:id` | Delete a document and its pages |

The PDF never leaves the browser as a file: `frontend/src/lib/documentReader.ts` takes the text layer, or recognises
scanned pages with the bundled Tesseract files, and sends text and page images. `backend/src/services/pensionDocuments.ts`
turns the text into figures. A figure that fails its arithmetic check is left out and listed in `unread`; one that nothing confirms is listed in
`unchecked`, and the page asks to compare it with the PDF. Amounts stay in
the document's currency and are not part of net worth.

#### Export / Import
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/export` | Export all data as JSON |
| POST | `/api/import` | Import data from JSON export |

### Financial calendar (`routes/calendar.ts`, engine in `backend/src/calendar/`)

| Method | Path | Description |
|---|---|---|
| GET | `/api/calendar?from&to` | Events built from loans, recurring debits, property rents and costs, Smoobu stays and payouts, dividends, deadlines and custom events |
| PUT | `/api/calendar/marks` | Done-mark; date and amount of a tax deadline |
| POST / PUT / DELETE | `/api/calendar/events[/:id]` | Custom events |
| GET / PUT | `/api/calendar/templates` | Deadline templates |

The engine is pure and also runs in the browser for demo mode. Each source claims the bank movements it explains, in the order of `aggregate.ts`, so nothing is counted twice.

## Database Schema

### `users`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| email | TEXT UNIQUE | User email |
| name | TEXT | Display name |
| role | TEXT | `user` or `admin` |
| created_at | TEXT | ISO datetime |

### `companies`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| user_id | INTEGER FK→users | Owner |
| siren | TEXT | French SIREN number |
| name | TEXT | Company name |
| address | TEXT | Address |
| naf_code | TEXT | NAF/APE activity code |
| capital | REAL | Share capital |
| legal_form | TEXT | Legal form (SARL, SAS, etc.) |
| ceased_at | TEXT | Cessation date (YYYY-MM-DD), NULL while active |

### `bank_accounts`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| company_id | INTEGER FK→companies | Linked company (nullable) |
| provider | TEXT | `powens`, `manual`, `blockchain`, `coinbase` |
| provider_account_id | TEXT | External ID |
| name | TEXT | Account name |
| custom_name | TEXT | User override name |
| bank_name | TEXT | Bank/provider name |
| account_number | TEXT | Account number |
| iban | TEXT | IBAN |
| balance | REAL | Balance **in the account's own unit** — euros, CHF, or a token quantity. Never sum this column; see [MONEY.md](MONEY.md) |
| balance_native | REAL | EUR value the provider reported, used for tokens with no live price |
| hidden | INTEGER | Hidden from dashboard |
| last_sync | TEXT | Last sync timestamp |
| sca_required | INTEGER | Bank consent needs re-authentication |
| type | TEXT | `checking`, `savings`, `investment`, `loan` |
| usage | TEXT | `personal` or `professional` |
| blockchain_address | TEXT | Wallet address |
| blockchain_network | TEXT | `bitcoin`, `ethereum`, `solana` |
| currency | TEXT | Currency or token code (default: EUR) |
| provider_bank_id / provider_bank_name | TEXT | Powens institution metadata |

### `excluded_provider_accounts`
Accounts the user deleted on purpose. Without it a delete does not stick: the
provider keeps returning the account and the next sync re-creates it.

| Column | Type | Description |
|--------|------|-------------|
| user_id | INTEGER FK→users | Owner |
| provider | TEXT | `powens`, `coinbase`, … |
| provider_account_id | TEXT | Provider's id for the account |
| iban | TEXT | Fallback key when the provider re-keys an account |
| name | TEXT | What it was called, so the exclusion list is readable |

`GET /api/bank/excluded` lists them; `DELETE /api/bank/excluded/:id` removes a
tombstone and the account returns on the next sync.

**Deleting an account** must clear `transactions` and `investments` first —
neither has `ON DELETE CASCADE` — and unlink any asset referencing it through
`linked_loan_account_id`.

### `transactions`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| bank_account_id | INTEGER FK→bank_accounts | Parent account |
| date | TEXT | Transaction date |
| amount | REAL | Amount (negative = expense) |
| label | TEXT | Description |
| category | TEXT | Category |
| is_pro | INTEGER | Professional flag |
| invoice_id | INTEGER FK→invoices | Matched invoice |

### `bank_connections`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| user_id | INTEGER FK→users | Owner |
| powens_connection_id | TEXT | Powens connection ID |
| powens_token | TEXT | Powens access token |
| status | TEXT | `active`, `pending` |

### `coinbase_connections`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| user_id | INTEGER FK→users | Owner |
| access_token | TEXT | OAuth access token |
| refresh_token | TEXT | OAuth refresh token |
| expires_at | TEXT | Token expiry |
| status | TEXT | `active` |

### `invoices`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| company_id | INTEGER FK→companies | Company |
| number | TEXT | Invoice number |
| date | TEXT | Invoice date |
| amount | REAL | Amount |
| vendor | TEXT | Vendor name |
| file_path | TEXT | File location |
| matched_transaction_id | INTEGER | Matched transaction |

### `assets`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| user_id | INTEGER | Owner |
| type | TEXT | `real_estate`, `vehicle`, `valuable`, `other` |
| name | TEXT | Asset name |
| purchase_price | REAL | Purchase price |
| purchase_date | TEXT | Purchase date |
| current_value | REAL | Current value |
| linked_loan_account_id | INTEGER FK→bank_accounts | Linked loan |
| address, citycode, latitude, longitude | TEXT/REAL | Location (real estate) |
| surface | REAL | Surface m² |
| property_type | TEXT | `Appartement`, `Maison` |
| estimated_value | REAL | DVF estimation |
| estimated_price_m2 | REAL | Price per m² |
| property_usage | TEXT | `principal`, `rental`, `secondary` |
| monthly_rent | REAL | Rental income |
| kozy_property_id | TEXT | Linked Kozy property |

### `asset_costs` / `asset_revenues`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| asset_id | INTEGER FK→assets | Parent asset |
| label | TEXT | Description |
| amount | REAL | Amount |
| frequency | TEXT | `monthly`, `yearly`, `one_time` |
| category | TEXT | Category (costs only) |

### Resync duplicates and pending transactions

A bank resync can send a charge again under a new id, so a transaction is counted as many times as the sync run that
carried the most copies of it (`backend/src/dedupe.ts`). `sync_batch` records the run that inserted a row and is never
rewritten; older rows are grouped by insertion order (`backend/src/transactions/insertPasses.ts`). `extra_copy` marks a
second real charge the bank sent beside the first. `duplicate_of` marks a row set
aside by `backend/scripts/mark-duplicate-transactions.ts`, and `coming` or a date after today makes it pending: listed,
but left out of totals. SQL that sums transactions must add `countableClause()` from
`backend/src/transactions/countable.ts`.

### `patrimoine_snapshots`
| Column | Type | Description |
|--------|------|-------------|
| date | TEXT | Snapshot date |
| user_id | INTEGER | Owner |
| category | TEXT | Category or `total` |
| total_value | REAL | Value |
| UNIQUE | (date, user_id, category) | One per day per category |

### `income_entries`
| Column | Type | Description |
|--------|------|-------------|
| id | INTEGER PK | Auto-increment |
| user_id | INTEGER FK→users | Owner |
| year | INTEGER | Year |
| employer | TEXT | Employer name |
| job_title | TEXT | Job title |
| country | TEXT | Country code (FR, CH) |
| gross_annual | REAL | Gross annual salary |

### `analytics_cache`
| Column | Type | Description |
|--------|------|-------------|
| user_id | INTEGER | Owner |
| metric_key | TEXT | Metric identifier (e.g. `full`) |
| period | TEXT | Period (e.g. `2026`) |
| value | TEXT | JSON-serialized analytics data |
| computed_at | TEXT | ISO datetime of last computation |

### `ai_settings`
| Column | Type | Description |
|--------|------|-------------|
| user_id | INTEGER PK | Owner |
| provider | TEXT | `anthropic`, `openai`, `mistral` or `openrouter` |
| model | TEXT | Model id |
| effort | TEXT | `low`, `medium`, `high`, `xhigh` or `max`; NULL = default. Reset when the model changes |
| api_key | TEXT | Key, encrypted with `DB_ENCRYPTION_KEY` |
| key_hint | TEXT | Last 4 characters |
| updated_at | TEXT | ISO datetime |

### `pension_documents` / `pension_document_pages`
| Column | Type | Description |
|--------|------|-------------|
| user_id, country, effective_on, identity | UNIQUE | One document per country, date and contract (`identity` is a keyed hash) |
| extracted | TEXT | Figures and personal details as JSON, encrypted with `DB_ENCRYPTION_KEY` |
| document_id, page | PK | Page of a document, deleted with it |
| image | TEXT | Page image, encrypted with `DB_ENCRYPTION_KEY` |

### `market_rates`
| Column | Type | Description |
|--------|------|-------------|
| duration | INTEGER UNIQUE | Loan duration in years |
| best_rate | REAL | Best market rate |
| avg_rate | REAL | Average market rate |

### `calendar_templates` / `calendar_events` / `calendar_marks`
Per user: edits of the built-in deadline templates (`company_id` 0 = personal), custom events, and done-marks or date / amount overrides keyed by event.

## Security Middleware

The backend applies several security layers in order, registered before route handlers:

### CSRF Protection (feat: #763)

Origin header validation on all state-changing requests (POST, PUT, PATCH, DELETE).

- **Allowed origins:** `ALLOWED_ORIGINS` env array (or `CORS_ORIGINS`), exact addresses only; defaults to the local dev ports. A preview deployment has to be listed
- **Skipped paths:** `/api/health`, `/api/bank-callback`, `/api/coinbase-callback` (third-party webhooks that send no Origin)
- **Requests with no Origin:** allowed (same-origin, server-to-server)
- **Rejected:** returns `403 Forbidden: invalid Origin header`

### Rate Limiting (feat: #762)

In-memory sliding-window rate limiter (resets on cold start — fine for serverless):

| Limiter | Limit | Window | Applied to |
|---------|-------|--------|------------|
| General | 100 req/min | 60 s | All `/api/*` routes |
| Auth | 10 req/min | 60 s | `/api/auth/*`, `/api/login`, `/api/register`, `/api/logout` |

On limit exceeded: `429 Too Many Requests` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset` headers.

Memory leak prevention: a 60-second cleanup interval purges expired entries when running outside Vercel.

### AI Assistant limits

- The model only has `get_*`, `list_*`, `search_*` and `suggest_*` tools (`backend/src/assistant/tools.ts`). None writes. A suggestion fills a form, and `POST /api/assistant/actions` saves it after the user confirms.
- Only the asset fields in `assetFields.ts` can change. There is no delete, no payment and no bank sync. An update is refused if the asset changed since the form was prepared.
- Keys go only to the fixed provider addresses in `providers.ts`. Personal API keys cannot call these routes; a signed-in browser session is required.
- Documents that came from Google Drive are never sent to a provider: `frontend/public/privacy.html` promises it. Keep that filter when adding a tool.
- Account numbers and saved tenant names are hidden from every tool result (`backend/src/assistant/privacy.ts`). The rest of a label or note is sent as written, and an attached PDF is sent whole.
- Tax questions use a copy of the French tax code kept in the repo (`docs/TAX-CODE.md`). `search_tax_guidance` and `get_tax_guidance` call the finance ministry's open data API; the model is told to send general tax terms only.
- Conversations are not stored on the server. Answers are shown without links or images, so a hostile document cannot make the browser send data out.

### Middleware Order

```
CORS → CSRF check → Geo-block → IP blacklist → Security headers → Audit log → Rate limiter (general) → Routes → Rate limiter (auth on auth paths)
```

## Auth Flow (Clerk)

1. Frontend uses `@clerk/clerk-react` — wraps app in `ClerkProvider`
2. Unauthenticated users see Clerk sign-in page
3. Backend uses `@hono/clerk-auth` middleware — validates Clerk JWT on every request
4. User isolation: all queries filter by Clerk `userId` (no more hardcoded user)
5. Agent access via API token is preserved alongside Clerk auth

## External Integrations

| Service | Purpose | API |
|---------|---------|-----|
| **Powens** | French bank aggregation (PSD2) | OAuth2 + REST |
| **CoinGecko** | Crypto prices (EUR/USD) | Free REST API |
| **Blockstream** | Bitcoin balance | Free REST API |
| **Etherscan** | Ethereum balance | Free REST API |
| **Solana RPC** | Solana balance | Free JSON-RPC |
| **Coinbase** | Crypto exchange accounts | OAuth2 + REST |
| **API Gouv** | Company search (recherche-entreprises) | Free REST API |
| **Pappers** | Company enrichment (capital, TVA) | API key REST |
| **societe.com** | Company data scraping | HTML scraping |
| **DVF (data.gouv.fr)** | Property sales data for estimation | CSV download |
| **api-adresse.data.gouv.fr** | Address geocoding | Free REST API |
| **Google Drive** | Invoice PDF scanning & matching | OAuth2 + REST |
| **Kozy** | Property management sync | REST API |

See `docs/INTEGRATIONS.md` for detailed integration status.

## Cron Jobs

| Schedule | Job | Description |
|----------|-----|-------------|
| Set up by the host | `scripts/backup-konto.cjs` | Dump the database to SQL. Not scheduled by this repository: see `docs/BACKUP.md` |
| Daily 3 AM | `rotate-turso-token.sh` | Rotate Turso DB token, update `turso.env`, restart PM2 (#810) |
| Daily | `audit_log` cleanup | Purge audit log entries older than 90 days (#807) |
| Planned | `POST /api/dashboard/snapshot` | Daily patrimoine snapshot for history charts |
| Planned | Rate scraping | Scrape mortgage rates from Empruntis/MeilleurTaux |

### Audit Logging (#807)

All `/api/*` requests are logged to the `audit_log` table:

| Field | Description |
|-------|-------------|
| user_id | Clerk user ID (or null for unauthenticated) |
| ip | Client IP |
| country | CF-IPCountry header value |
| method | HTTP method |
| path | Request path |
| status | Response status code |
| duration_ms | Request duration |

- Admin endpoint: `GET /api/admin/audit-log` (filterable by date, user, country, status)
- Auto-cleanup cron: entries older than 90 days are purged daily

### Geo-Blocking (#808)

Middleware using `CF-IPCountry` header (Cloudflare). Allowed countries:
CH, FR, DE, AT, IT, ES, PT, NL, BE, LU, GB, IE, US, CA, SE, NO, DK, FI, PL, CZ

- Localhost/LAN IPs bypass the check (trusted proxy)
- Blocked attempts logged to `audit_log`

### IP Blacklist (#809)

Auto-detection + manual management:

| Trigger | Threshold | Block Duration |
|---------|-----------|---------------|
| Too many requests | >100 req/min | 1 hour |
| Failed auth | >10/hour | 24 hours |
| 404 flood | >20 in 5 min | 1 hour |

- Admin endpoints: `GET /api/admin/blacklist`, `POST /api/admin/blacklist`
- `ip_blacklist` table with `auto`/`manual` entries and expiry
- `isBlacklisted()` queries the table on every request and nothing is cached in
  memory, so deleting a row unblocks the IP immediately. The 5-minute 404
  counter *is* in memory, so a freshly unblocked IP that keeps 404ing is
  re-blocked.

**This fires on your own tooling.** Polling an endpoint that 404s — a health
check against a route that does not exist, a loop waiting for a deploy to
appear — trips `scanning_detected` after 20 hits in 5 minutes and blocks that IP
for an hour from everything except `/api/health`. The block is a row in
`ip_blacklist`, and `GET /api/admin/blacklist` is itself blocked from the
blocked IP, so clear it from the database:

```sql
DELETE FROM ip_blacklist WHERE ip = '<ip>' AND auto = 1;
```

Poll a route that returns 200, or check the deployment from the Vercel side
instead.
