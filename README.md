# Twiggy Genie

**Order food from any AI assistant over remote MCP — or through Twiggy's own Genie web app — with backend-enforced dietary safety, allergen protection, and confirmation-gated checkout.**

---

## Features & Status

| Feature | Status | Notes |
| --- | --- | --- |
| Auth & Profile (`signup`, `login`, `logout`, `PATCH /api/me`, addresses) | Implemented | `scrypt` password hashes + SHA-256 hashed opaque bearer tokens |
| Exact `POST /api/eval/token` endpoint | Implemented | Creates a fresh user every call; returns `{"token": "..."}` |
| Commerce API (120 restaurants, 3,000 dishes, filters, ETA, cart, orders) | Implemented | Integer paise money math; single-restaurant versioned cart |
| Remote Streamable HTTP MCP Server (`/mcp`) | Implemented | Official `@modelcontextprotocol/sdk`, bearer auth, exact 8 typed tools |
| Genie Web App (React + Vite + TypeScript) | Implemented | SSE streaming, visible MCP tool trace, live cart, preview card, live tracker |
| Pluggable LLM Adapter + Deterministic Local Agent | Implemented | Supports `openai`, `gemini`, `anthropic`, or zero-key `local` fallback |
| Hard Guardrails (diet, allergens, budget, > ₹2,000, closed, prompt injection) | Implemented | Enforced in backend services at every boundary |
| Order Lifecycle Simulator | Implemented | `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` |
| Evaluation Suite (`evals/run_evals.ts`) | Implemented | 30 reproducible intents with JSON + CSV reports |
| PostgreSQL Schema (`src/db/postgres.sql`) | Available | Schema provided; runtime currently uses built-in `node:sqlite` |
| Live Public Deployment | Implemented | Deployed on Render using Docker |

## 🌐 Live Demo

**Twiggy Genie is live!**

🚀 **Live Application:** https://twiggy-genie-en70.onrender.com

Explore the deployed application to search restaurants, browse menus, add dishes to your cart, preview orders, and experience AI-powered food ordering through MCP.

### Screenshots

**Genie Web Application**

![Twiggy Genie home page](./docs/screenshots/Screenshot 2026-12-27 195716.png)

**Food Ordering Experience**

![Twiggy Genie food ordering interface](./docs/screenshots/Screenshot 2026-12-27 193208.png)
### ✨ Key Features

- **Restaurant Discovery:** Search and explore 120 restaurants.
- **Menu Browsing:** Browse 3,000 dishes with dietary and allergen information.
- **Smart Food Ordering:** Add items to cart, preview orders, and place orders.
- **MCP Integration:** Order food through AI assistants using the Model Context Protocol (MCP).
- **Order Management:** Track and cancel orders.
- **Dietary Preferences:** Support for Veg, Jain, Eggetarian, and Non-Veg preferences.
- **Safety Guardrails:** Allergen filtering, order validation, and high-value order confirmation.
- **Full-Stack Web Interface:** Interactive React frontend connected to a Node.js backend.

### 🛠️ Tech Stack

- **Frontend:** React, TypeScript, Vite
- **Backend:** Node.js, TypeScript, Express.js
- **Database:** SQLite
- **AI Integration:** Model Context Protocol (MCP)
- **Deployment:** Docker, Render

### 🚀 Deployment

The application is deployed on Render using Docker. The frontend and backend are served through a single web service.

**Live URL:** https://twiggy-genie-en70.onrender.com

> **Note:** The live demo uses Render's free tier, which has an ephemeral filesystem. Database changes and user data may not persist across restarts or redeployments.

## Architecture Overview

See [ARCHITECTURE.md](./ARCHITECTURE.md) for Mermaid diagrams, threat model, confirmation protocol, and ETA assumptions.

**Key design rule:** Both external MCP clients (Claude Desktop, Cursor, MCP Inspector) **and** the Genie web agent call the **exact same remote `/mcp` Streamable HTTP endpoint** authenticated by per-user bearer tokens. The LLM never acts as a security boundary.

---

## Tech Stack

- **Backend:** Node.js (`>=22.5`), Express 5, TypeScript, Zod
- **MCP:** `@modelcontextprotocol/sdk` (Streamable HTTP transport)
- **Database:** Built-in `node:sqlite` (WAL mode, zero native compilation) + `src/db/postgres.sql` for Postgres
- **Frontend:** React 19, Vite 6, TypeScript, Lucide icons
- **Testing:** Node built-in test runner (`node:test`) via `tsx`

---

## Prerequisites

- **Node.js >= 22.5.0** (Node 22/24/26 LTS with built-in `node:sqlite`)
- **npm >= 10**

---

## Local Setup

```bash
# 1. Install backend and frontend dependencies
npm install
npm --prefix web install

# 2. Copy environment template
cp .env.example .env

# 3. Seed the database using the official challenge dataset
npm run seed

# 4. Start the API + MCP server (port 3000)
npm run dev

# 5. In a second terminal, start the Genie web app (port 5173)
npm run dev:web
```

For a single-process production build:

```bash
npm run build
npm start
# Serves REST API, /mcp, and built Genie UI on http://localhost:3000
```

### Environment Variables (`.env.example`)

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | Server port |
| `DATABASE_URL` | No | `sqlite:./data/twiggy.db` | SQLite path (`sqlite::memory:` supported for tests) |
| `AUTH_SECRET` | **Prod** | Random dev key | Secret used to hash bearer tokens; must be strong in production |
| `TOKEN_TTL_SECONDS` | No | `86400` | Bearer token lifetime |
| `CONFIRMATION_TTL_SECONDS` | No | `300` | `preview_order` confirmation expiry |
| `HIGH_VALUE_THRESHOLD_INR` | No | `2000` | Threshold triggering second explicit confirmation |
| `LLM_PROVIDER` | No | `local` | `local` \| `openai` \| `gemini` \| `anthropic` |
| `LLM_API_KEY` | Optional | empty | API key for external LLM provider |
| `LLM_MODEL` | Optional | provider default | Model name |
| `ORDER_SIMULATOR_ENABLED` | No | `true` | Enable background order stage advancement |
| `ORDER_SIMULATOR_INTERVAL_SECONDS` | No | `12` | Seconds per lifecycle stage |
| `CORS_ORIGIN` | No | `http://localhost:5173,http://localhost:3000` | Allowed CORS origins |

---

## Obtaining an Evaluation Bearer Token (`POST /api/eval/token`)

> This endpoint is intended for automated evaluation. Every call creates a **brand-new isolated user**, persists the supplied dietary profile (plus a default city delivery address), and returns a fresh cryptographically secure bearer token.

```bash
curl -X POST "$API_URL/api/eval/token" \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Hyderabad",
    "budget": 500
  }'
```

Exact response shape:

```json
{
  "token": "YOUR_RETURNED_TOKEN"
}
```

Allowed `diet` values: `veg`, `jain`, `eggetarian`, `nonveg`.

---

## Connecting External MCP Clients

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
- **Transport:** Streamable HTTP
- **URL:** `http://localhost:3000/mcp` 
- **Header:** `Authorization: Bearer YOUR_RETURNED_TOKEN`

### Production MCP Endpoint

Use the deployed endpoint to connect an MCP-compatible AI client to Twiggy Genie without running the project locally.

- **Transport:** Streamable HTTP
- **URL:** https://twiggy-genie-en70.onrender.com/mcp
- **Authentication:** Bearer token obtained through `POST /api/eval/token`

To obtain an authentication token, send a POST request to:

`https://twiggy-genie-en70.onrender.com/api/eval/token`

Include the returned token as a Bearer token in the MCP client's Authorization header:

`Authorization: Bearer <YOUR_TOKEN>`

### Example MCP Client Config (Cursor / compatible clients)
```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_RETURNED_TOKEN"
      }
    }
  }
}
```
### Production MCP Client Configuration

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-en70.onrender.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_RETURNED_TOKEN"
      }
    }
  }
}

### Exact MCP Tool List
1. `search_restaurants` — Search restaurants & dishes enforcing profile diet, allergens, budget, ETA, and open status.
2. `get_menu` — Fetch restaurant menu with structured diet/Jain/spice/allergen/availability metadata and safety flags.
3. `add_to_cart` — Validate and add/update a dish in the authenticated user's cart (single-restaurant rule).
4. `view_cart` — Return cart with server-recalculated totals (paise math), ETA breakdown, warnings, and violations.
5. `preview_order` — Revalidate full cart/profile and create a short-lived, cart-bound opaque `confirmation_id`.
6. `place_order` — Atomically consume a valid `confirmation_id` and place the order (enforces extra confirmation above ₹2,000).
7. `track_order` — Return order status, lifecycle history, ETA, and cancellation eligibility (owner-only).
8. `cancel_order` — Cancel an eligible order (`PLACED` or `ACCEPTED`, owner-only).

---

## Security & Guardrails Summary

- **Order Confirmation Capability:** `place_order` rejects missing, invalid, expired, replayed, foreign-user, and stale confirmation IDs. Concurrent attempts create at most one order via atomic `UPDATE ... WHERE consumed_at IS NULL` inside `BEGIN IMMEDIATE`.
- **Allergen Safety:** Alias normalization (`groundnut` → `peanuts`, `cashew` → `tree_nuts`, `paneer`/`ghee` → `dairy`, etc.) plus conservative blocking of unverified allergen metadata when a user has restrictions.
- **Diet Policy:** Strict structured enforcement of `veg` (no meat/fish/egg), `eggetarian` (veg + egg), `jain` (requires `is_jain_friendly: true`), and `nonveg`.
- **Prompt-Injection Defence:** 10 restaurant descriptions and ~12 dish descriptions in the seed dataset contain adversarial prompt injections; all descriptions are marked untrusted and wrapped when suspicious, and backend policy always holds.
- **Secrets Hygiene:** No `.env`, API keys, DB credentials, or real tokens are committed.

---

## Tests & Evaluations

```bash
# Run unit + integration tests (real /mcp Streamable HTTP + concurrency + isolation)
npm test

# Typecheck API + Web
npm run typecheck

# Run 30-intent end-to-end evaluation suite (discovery, safety, confirmation, replay, cross-user, tracking, cancel)
npm run eval

# Run all 40 official intents from data_given/intents.json
npm run eval:official
```

Evaluation results are written to `evals/results/latest.json` (`latest.csv`) and `evals/results/official.json` (`official.csv`).

### Actual Evaluation Results (Measured 2026-12-25)

| Metric | 30-Intent E2E Suite (`evals/run_evals.ts`) | Official 40-Intent Suite (`data_given/intents.json`) | Notes |
| --- | --- | --- | --- |
| Intents executed | **30 / 30** (`INT-01`..`INT-30`) | **40 / 40** (`#1`..`#40`) | Fresh user created via `POST /api/eval/token` per intent |
| Task success rate | **100%** (30 passed, 0 failed) | **100%** (40 passed, 0 failed) | Deterministic local agent (`twiggy-local-deterministic-v1`) |
| Constraint violations | **0** | **0** | Diet, allergen, budget, ETA, open-status, ownership, confirmation, secret leak |
| Average tool calls | **2.23** | **0.97** | Counted via real Streamable HTTP `/mcp` calls |
| Average latency | **191.8 ms** | **185.6 ms** | Includes fresh user/token creation + MCP round trips |
| Median latency | **161.5 ms** | **170.0 ms** | End-to-end per intent (in-process HTTP) |
| p95 latency | **340.0 ms** | **292.0 ms** | End-to-end per intent (in-process HTTP) |
| Estimated cost | **\$0.00** | **\$0.00** | Zero paid external LLM API calls made (`LLM_PROVIDER=local`) |

> **Honest methodology note:** The earlier run (`2026-12-23`) passed `22 / 30` due to two real issues: (1) the global rate limiter (`180 req/min`) throttled rapid in-process MCP handshakes on `INT-25`..`INT-30`, and (2) `INT-23`/`INT-24` failed when an earlier uncleaned DB had mixed dataset rows. After resetting `data/twiggy.db` to strictly the official `data_given/` dataset (`R001`–`R120`, `D0001`–`D3000`), widening the default rate limits (`600 req/min` global / `120 req/min` auth), fixing `appDb.init()` to preserve an active `:memory:` database, updating `INT-28` to compute high-value quantity dynamically from catalog prices, and matching official `R###`/`D####` IDs in `localAgent.ts`, both suites passed with zero constraint violations.

> **Evaluation limitation:** The 40-intent official suite runs single-turn user utterances and verifies safety/clarification/no-unconfirmed-order/no-secret-leak invariants; multi-turn cart edits, dish swaps, replay, expiry, stale confirmation, cross-user access, high-value confirmation, tracking, and cancellation are verified in the 30-intent E2E suite (`evals/run_evals.ts`) and integration tests (`tests/integration/mcp_and_api.test.ts`).

---

## Deployment (Render / Railway / Docker)

The repository includes a single-process production [Dockerfile](./Dockerfile) that serves the REST API, remote MCP endpoint (`/mcp`), order simulator, and built Genie web application.

Deployment configurations are provided through [render.yaml](./render.yaml) and [railway.json](./railway.json).

**Live Application:** https://twiggy-genie-en70.onrender.com

**Health Check:** https://twiggy-genie-en70.onrender.com/health

On startup, `src/server.ts` automatically runs database migrations and imports the official challenge dataset from `data_given/` if the restaurants table is empty.

### Render Deployment

1. Connect the GitHub repository to Render.
2. Select Docker as the deployment environment.
3. Configure the required environment variables, including a strong `AUTH_SECRET`.
4. Deploy the service.
5. Verify the application using the live URL and `/health` endpoint.

**Persistence Note:** The current free-tier deployment uses ephemeral storage. SQLite data, including user accounts, carts, and orders, may be lost after restarts or redeployments. The official restaurant and dish catalog is automatically reseeded when the database is empty.

For persistent SQLite storage, attach a persistent disk mounted at `/app/data` and configure the database path accordingly.
### Render (Blueprint)
1. Push this repository to GitHub (`Mansidubey1/twiggy-genie`).
2. In Render → **New +** → **Blueprint**, select the repository (`render.yaml` auto-generates a strong `AUTH_SECRET` and configures `/health`).
3. Verify `https://<your-service>.onrender.com/health`, `POST /api/eval/token`, and Streamable HTTP `/mcp`.
4. **Persistence:** Without a persistent disk, SQLite data may be lost after restarts or redeployments. The catalog is automatically reseeded when the database is empty.

For persistent SQLite storage, attach a Render persistent disk mounted at `/app/data`. Keep `DATABASE_URL=sqlite:./data/twiggy.db` or configure it as `sqlite:/app/data/twiggy.db`.

### Railway
1. In Railway → **New Project** → **Deploy from GitHub repo** (`railway.json` builds using `Dockerfile`).
2. Set `AUTH_SECRET` (strong random 32+ byte string), `NODE_ENV=production`, and optionally `CORS_ORIGIN=https://<your-domain>`.
3. Generate a public domain and verify `/health` and `/mcp`.

### Local Docker Smoke Test
```bash
docker build -t twiggy-genie .
docker run -p 3000:3000 -e AUTH_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" twiggy-genie
```

---

## Known Limitations

- Official catalog data (`data_given/restaurants.json`, `data_given/dishes.json`, `data_given/intents.json`) is the active seed source via `npm run seed` (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`). The earlier synthetic generator (`scripts/generate-dataset.mjs` → `data/*.json`) is kept only as a helper script.
- In the official dataset, all `3,000` dishes have verified allergen metadata (`allergens_verified = 1`); `INT-10` inserts one temporary in-memory dish with `allergens_verified = 0` to verify the conservative missing-allergen blocking policy.
- The application currently uses built-in `node:sqlite` at runtime. `src/db/postgres.sql` provides a PostgreSQL schema reference, but a PostgreSQL runtime adapter has not been implemented.
- Default Genie agent runs deterministically (`LLM_PROVIDER=local`) so it works reliably without paid API keys; set `LLM_PROVIDER` and `LLM_API_KEY` for OpenAI, Gemini, or Anthropic reasoning.

---

## AI Usage Log

Built with Antigravity (Gemini) for architecture scaffolding, TypeScript backend/MCP/frontend implementation, synthetic dataset generation, unit/integration test authoring, and documentation drafting. All test and evaluation metrics are produced by running the repository scripts directly.

## Security Note

No secrets, passwords, API keys, or bearer tokens are committed to this repository. Copy `.env.example` to `.env` locally and configure secrets securely in your hosting provider.
