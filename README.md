# Konto

Konto is a finance app to help you see your real money situation in one place.

It combines your personal and business finances so you can answer simple questions fast:
- How much money do I actually have right now?
- Where is my money going every month?
- Is my net worth going up or down?
- What is the performance of my crypto and investments?

Built for freelancers and small business owners in France, but adaptable to other contexts.

## What This App Is For

Use Konto if you want to:
- connect your bank accounts and wallets
- follow budget, cash flow, and net worth over time
- track investments (stocks, funds, crypto, real estate)
- view personal and professional finances separately or together
- export clear reports for your own follow-up

In short: Konto is a practical money cockpit, not just a technical dashboard.

![AGPL-3.0 License](https://img.shields.io/badge/license-AGPL--3.0-blue)

## Features

- **Bank sync** via Powens (EU open banking)
- **Crypto portfolio** — MetaMask, Coinbase, Binance, manual wallets (BTC, ETH, SOL, XRP, multi-chain EVM)
- **Investment tracking** — stocks, funds, life insurance, PEA, PER with P&L
- **Budget** — personal & professional, monthly breakdown, category analysis
- **Patrimoine** — net worth dashboard, asset allocation, evolution charts
- **Tax estimation** — French income tax simulator
- **Credit simulator** — borrowing capacity calculator
- **Property ROI** — rental yield analysis
- **Banking score** — financial health rating
- **PDF reports** — exportable patrimoine reports
- **Multi-language** — French & English (i18next)
- **Dark mode** — multiple themes (gold, blue, green, purple)
- **Sandbox mode** — demo data, no bank connection required

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18 + TypeScript + Vite + Tailwind CSS + Recharts |
| Backend | Hono + TypeScript + Node.js |
| Database | SQLite (local) or Turso (cloud) |
| Auth | Clerk (optional — local dev works without it) |

## Quick Start

> Installing with an AI coding agent? Ask it to "install Konto locally". It should follow this section; [AGENTS.md](AGENTS.md) has the project rules and commands.

### Prerequisites

- **Node.js 22.12 or newer** (CI uses 22) and the npm that ships with it
- git and openssl
- Ports **3004** (frontend) and **5004** (backend) free
- No account, API key or database server is needed

### Install and run

```bash
git clone https://github.com/angelstreet/konto.git
cd konto
npm ci

# Create backend/.env with a fresh encryption key.
# Run once: replacing the key later makes already encrypted data unreadable.
[ -f backend/.env ] || sed "s/^DB_ENCRYPTION_KEY=.*/DB_ENCRYPTION_KEY=$(openssl rand -hex 32)/" .env.example > backend/.env

# Start frontend and backend (keeps running, Ctrl+C to stop)
npm run dev
```

The SQLite database is created on first start in `backend/db/konto.db`. One `no such table: audit_log` error on that very first start is harmless.

> **Only this computer can open the app.** The local setup has no real login, so both servers refuse other devices. To open it from your phone on a network you trust, see the table below.

### Check that it works

```bash
curl http://localhost:5004/api/health              # {"status":"ok",...}
curl http://localhost:3004/konto/api/preferences   # JSON, through the frontend
```

Then open **http://localhost:3004/konto/** (the `/konto/` part is required).

- **Your own data:** on `localhost` you are signed in automatically, with an empty database, and start at the onboarding. If you log out, sign in with `user` / `user`.
- **Demo data:** open **http://localhost:3004/konto/?demo=1**. It is sample data kept in your browser only; nothing is written to the database. The browser stays in demo mode until you log out, which erases the demo changes; then sign in with `user` / `user` to see your own data.

### Common problems

| Problem | Fix |
|---|---|
| Port already in use | `PORT=5104 APP_URL=http://localhost:5104 VITE_API_TARGET=http://localhost:5104 VITE_DEV_PORT=3104 ALLOWED_ORIGINS=http://localhost:3104 npm run dev` |
| `Forbidden: invalid Origin header` or `unknown Host` | Add the address in your browser bar (without the path) to `ALLOWED_ORIGINS` in `backend/.env`, then restart |
| `DB_ENCRYPTION_KEY is not set` | `backend/.env` is missing or has no key: redo the `.env` step |
| Blank page or 404 at `http://localhost:3004/` | Use `http://localhost:3004/konto/` |
| Open it from another device | `VITE_HOST=0.0.0.0 ALLOWED_ORIGINS=http://localhost:3004,http://<this computer's IP>:3004 npm run dev`. **Anyone on that network can then read and change your data** |
| Start again from zero | Stop the app and delete `backend/db/` (**this erases all your Konto data**) |

### Update

```bash
git pull && npm ci && npm run dev
```

Database changes are applied at startup. Copy `backend/db/` and `backend/.env` first: a backup is useless without its key.

## Configuration

All configuration is via environment variables. The backend reads `backend/.env`; [`.env.example`](.env.example) is the commented template. Restart after a change.

### Minimal (works out of the box)

```env
DB_ENCRYPTION_KEY=<generate with openssl rand -hex 32>
```

### Optional integrations

| Integration | Env vars needed | Purpose |
|-------------|----------------|---------|
| Powens | `POWENS_CLIENT_ID`, `POWENS_CLIENT_SECRET`, `POWENS_DOMAIN` | Bank account sync |
| Clerk | `CLERK_SECRET_KEY` in `backend/.env`, `VITE_CLERK_PUBLISHABLE_KEY` in `frontend/.env.local` | Production auth |
| Coinbase | `COINBASE_CLIENT_ID`, `COINBASE_CLIENT_SECRET` | Coinbase portfolio |
| Google Drive | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Invoice import |
| Smoobu | `SMOOBU_API_KEY` | Property management sync |
| Pappers | `PAPPERS_API_TOKEN` | French company lookup |

## Project Structure

```
konto/
├── frontend/           # React SPA (Vite)
│   └── src/
│       ├── pages/      # Route components
│       ├── components/ # Shared UI
│       └── i18n/       # FR/EN translations
├── backend/            # Hono API server
│   └── src/
│       ├── index.ts    # Routes & business logic
│       ├── db.ts       # Database schema & migrations
│       └── jobs/       # Background jobs (sync, rotation)
├── docs/               # API & architecture docs (read MONEY.md before touching totals)
├── tests/              # Unit, API and browser tests (Vitest + Puppeteer)
├── AGENTS.md           # Guide for AI coding agents (CLAUDE.md points to it)
└── .env.example        # Environment template
```

## Documentation

| Doc | What it covers |
|---|---|
| [AGENTS.md](AGENTS.md) | Commands, rules and pitfalls for AI coding agents |
| [docs/MONEY.md](docs/MONEY.md) | **Currencies, balances and totals.** Read first before changing anything that sums or converts an amount |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Routes, endpoints, database schema, security |
| [docs/api.md](docs/api.md) | Public API reference (`/api/v1/*`) and response caching |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | Powens, Coinbase, blockchain, Drive — and what has no API |
| [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md) | Clerk in production, local fallback |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | How the hosted app deploys: push to `main` → Vercel |

## Deployment

**Set up Clerk before putting Konto on a network.** Without `CLERK_SECRET_KEY` the API has no authentication: anyone who can reach it can read and change all the data. The `user` / `user` login is only a screen in the browser, not protection.

### Vercel

Deploy from the repository root: [`vercel.json`](vercel.json) covers the frontend and the API together. Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` (local SQLite does not persist there), `DB_ENCRYPTION_KEY`, `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `APP_URL`, `ALLOWED_ORIGINS`, `CRON_SECRET` (without it the daily jobs are refused) and `VITE_BASE_PATH=/`, then:

```bash
npx vercel --prod
```

### Self-hosted

```bash
npm ci
npm run build                 # frontend goes to frontend/dist
npm start -w backend          # API on port 5004, runs the TypeScript directly
```

Serve `frontend/dist` under `/konto/` (unknown paths fall back to `index.html`) and proxy `/konto/api/` to `http://localhost:5004/api/`. For a site at `https://example.com/konto/`, set `APP_URL=https://example.com/konto` and `ALLOWED_ORIGINS=https://example.com`. The API only accepts connections from its own machine; set `HOST=0.0.0.0` if the proxy runs elsewhere, such as in another container, and `TRUSTED_PROXIES` to the address of that proxy (several: separate them with commas). The proxy must add the visitor's address to `X-Forwarded-For` (nginx: `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`): without it all visitors share one request limit.

## Security & Privacy

Konto takes your financial data seriously. Here's how it works:

### Your bank credentials are safe

Konto **never sees or stores your bank passwords**. Bank connections go through [Powens](https://www.powens.com/) (formerly Budget Insight), a regulated financial data aggregator:

- **ACPR-licensed** (French banking authority) and **PSD2-compliant** (EU regulation)
- Your credentials are entered directly on Powens' secure page — they never pass through Konto
- Konto only receives **read-only** OAuth tokens — it is technically impossible to make transactions, transfers, or modify your accounts
- Tokens are encrypted (AES-256-GCM) before storage

### What Konto can and cannot do

| | |
|---|---|
| ✅ **Can** | Read your account balances and transaction history |
| ✅ **Can** | Read your investment positions and valuations |
| ❌ **Cannot** | Make transfers, payments, or any transactions |
| ❌ **Cannot** | Access your bank login credentials |
| ❌ **Cannot** | Modify anything in your bank accounts |

### Data protection

- **Encryption at rest** — all sensitive data (tokens, connection info) encrypted with AES-256-GCM
- **Encryption in transit** — all connections use TLS/HTTPS
- **Open source** — the full codebase is public, anyone can audit it
- **Self-hostable** — you can run your own instance and keep data on your own machine
- **No tracking** — no analytics, no ads, no data selling

### Try without connecting your bank

Not ready to connect? Use **Sandbox mode** to explore Konto with realistic demo data — no bank account required.

For the full security policy and vulnerability reporting, see [SECURITY.md](SECURITY.md).

## Contributing

PRs welcome. Please:
1. No hardcoded secrets or personal data
2. Test locally before submitting
3. Follow existing code patterns

## License

Copyright (C) 2026 angelstreet

Konto is licensed under the [GNU Affero General Public License v3.0 only](LICENSE) (AGPL-3.0-only).

You may use, modify, and self-host it, including commercially. If you distribute Konto, or let users interact with a modified version over a network, you must offer those users the complete corresponding source code under the same license.
