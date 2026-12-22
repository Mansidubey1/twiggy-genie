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
| PostgreSQL DDL (`src/db/postgres.sql`) | Ready | Default runtime uses built-in `node:sqlite` (WAL mode) |
| Live Public Deployment & Screenshots | Pending | Configure host, set `AUTH_SECRET`, deploy, and update URLs below |

### Live URLs
- **Live Genie Web App:** _Deploy pending (configure `APP_BASE_URL`)_
- **Remote MCP Endpoint:** _Deploy pending (`<APP_BASE_URL>/mcp`)_
- **Health Check:** `<APP_BASE_URL>/health`

---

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

# 3. Generate reproducible 120-restaurant, 3,000-dish dataset (if regenerating)
npm run dataset:generate

# 4. Seed the SQLite database
npm run seed

# 5. Start the API + MCP server (port 3000)
npm run dev

# 6. In a second terminal, start the Genie web app (port 5173)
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
- **URL:** `http://localhost:3000/mcp` (or `<DEPLOYED_URL>/mcp`)
- **Header:** `Authorization: Bearer YOUR_RETURNED_TOKEN`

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

# Run 30-intent reproducible evaluation suite
npm run eval
```

Evaluation results are written to `evals/results/latest.json` and `evals/results/latest.csv`.
See **Evaluation Results** below (populated from actual execution output).

---

## Known Limitations

- The bundled dataset (`data/restaurants.json`, `data/dishes.json`) is synthetically generated by `scripts/generate-dataset.mjs` because the official challenge dataset files were not included in the workspace. Replace the JSON files and run `npm run seed` to load official data.
- Default database adapter uses built-in `node:sqlite`; `src/db/postgres.sql` is supplied for PostgreSQL deployment, and connecting directly via `pg` requires adding a Postgres pool driver if deploying across multiple replicas.
- Default Genie agent runs deterministically (`LLM_PROVIDER=local`) so it works reliably without paid API keys; set `LLM_PROVIDER` and `LLM_API_KEY` for OpenAI, Gemini, or Anthropic reasoning.

---

## AI Usage Log

Built with Antigravity (Gemini) for architecture scaffolding, TypeScript backend/MCP/frontend implementation, synthetic dataset generation, unit/integration test authoring, and documentation drafting. All test and evaluation metrics are produced by running the repository scripts directly.

## Security Note

No secrets, passwords, API keys, or bearer tokens are committed to this repository. Copy `.env.example` to `.env` locally and configure secrets securely in your hosting provider.
