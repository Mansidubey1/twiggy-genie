import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from './config/env.js';
import { appDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedDatabase } from '../scripts/seed.js';
import { createRateLimiter, safeErrorHandler, securityHeaders } from './api/middleware.js';
import { buildApiRouter } from './api/routes.js';
import { handleMcpRequest } from './mcp/server.js';
import { startOrderSimulator } from './services/orderSimulator.js';

export function createApp() {
  appDb.init();
  runMigrations();

  // Ensure fresh deployments (e.g. Docker / Render / Railway) start with the official catalog seeded
  const countRow = appDb.connection
    .prepare('SELECT COUNT(*) AS cnt FROM restaurants')
    .get() as { cnt: number };
  if (Number(countRow.cnt) === 0) {
    const officialDir = path.resolve(process.cwd(), 'data_given');
    if (fs.existsSync(path.join(officialDir, 'restaurants.json'))) {
      seedDatabase(officialDir);
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Session-Id'],
    })
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(createRateLimiter(config.rateLimitMaxRequests, config.rateLimitWindowMs));

  // Remote Streamable HTTP MCP Endpoint (exact required path: /mcp)
  app.all('/mcp', (req, res) => {
    void handleMcpRequest(req, res);
  });

  // REST API + exact /api/eval/token + /health
  app.use(buildApiRouter());

  // Serve built Genie web frontend in production if present
  const webDist = path.resolve(process.cwd(), 'web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api\/|mcp|health).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(safeErrorHandler);
  return app;
}

const isEntrypoint =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  const app = createApp();
  startOrderSimulator();
  app.listen(config.port, config.host, () => {
    console.log(`Twiggy Genie server running on http://localhost:${config.port}`);
    console.log(`  - Health:     http://localhost:${config.port}/health`);
    console.log(`  - Eval Token: POST http://localhost:${config.port}/api/eval/token`);
    console.log(`  - MCP Server: POST http://localhost:${config.port}/mcp`);
  });
}
