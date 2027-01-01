# Konto: guide for AI coding agents

Konto is a personal and business finance app (bank accounts, crypto, loans, property, net worth), built for France, in
French and English. npm workspaces monorepo: React 18 + Vite frontend, Hono + TypeScript backend, SQLite or Turso.

## Install and run it for a user

Follow [Quick Start in README.md](README.md#quick-start). It is the only copy of the install steps: fix it there if a
step is wrong. When you run it for someone:

- Check `node -v` (22.12 or newer) and that ports 3004 and 5004 are free. If not, use the "Port already in use" row of
  the README; do not stop a process you did not start.
- Never overwrite an existing `backend/.env` or `backend/db/`: the key in the first is needed to read the second.
- `npm run dev` does not exit. Run it in the background, then run both `curl` checks from the README.
- No API key is needed. Do not ask for Powens, Clerk or Coinbase keys unless the user wants that integration.
- Finish by giving the user http://localhost:3004/konto/ (their own data, empty at first) and
  http://localhost:3004/konto/?demo=1 (demo data; the browser stays in demo mode until they log out).
- Without Clerk the API has no authentication, so both servers only accept this machine. Do not set `HOST` or
  `VITE_HOST` unless the user asks for access from another device, and tell them the risk.

## Commands

| Task | Command |
|---|---|
| Frontend + backend, with reload | `npm run dev` |
| Build and type-check (what CI runs) | `npm run build` |
| Unit tests, no server needed | `npx vitest run tests/unit/` |
| API tests, backend running | `TEST_API_BASE=http://localhost:5004 npm run test:api` |
| Browser tests, both running | `npm run test:e2e` |

API tests create and delete rows in the backend they target. Only point them at a throwaway database.

## Where things are

- `backend/src/index.ts`: server start, CORS, origin check, rate limits, auth. Routes are in `backend/src/routes/`.
- `backend/src/db.ts`: schema and migrations, applied at startup.
- `backend/src/money.ts`: currency arithmetic.
- `frontend/src/App.tsx`: routes. Pages are in `frontend/src/pages/`, translations in `frontend/src/i18n/`.
- `frontend/src/sandbox.ts`: demo mode, which answers API calls in the browser.
- `backend/src/tax/`: French tax rules for the assistant and `npm run -s tax`. See `docs/TAX-CODE.md`.
- `backend/src/law/`: labour, housing and accounting law for the assistant. Copied in, not edited here. See `docs/LAW.md`.
- `api/index.ts`: entry point on Vercel.
- `docs/ARCHITECTURE.md`: endpoints, schema, security. `docs/api.md`: public API.

## Rules

- Read `docs/MONEY.md` before changing anything that sums or converts an amount.
- Never commit secrets, real balances, IBANs or other personal data, including in tests and screenshots.
- New interface text goes in both `fr.json` and `en.json`.
- Icons are Lucide outlines, picked in `frontend/src/lib/icons.ts`. No emoji in the interface: a unit test checks it.
- If an API response changes shape, update `frontend/src/sandbox.ts` too, or demo mode breaks.
- `npm run build` and the unit tests must pass before a pull request. One pull request per change.
- A push to `main` deploys the hosted app. Work on a branch.

## Pitfalls

- The frontend lives under `/konto/`, and its API calls go to `/konto/api/*`, which Vite forwards to the backend.
- Writes from a browser address not in `ALLOWED_ORIGINS` get a 403.
- The API allows 100 requests a minute per IP. The hosted app also blocks an IP for an hour after 20 404s in 5 minutes.
