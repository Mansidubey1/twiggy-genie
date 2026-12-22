import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { authenticateBearerToken } from '../services/authService.js';
import { AppError } from '../services/errors.js';
import { createTwiggyMcpServer } from './tools.js';

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

/**
 * Stateless Streamable HTTP MCP handler at `/mcp`.
 * Every request is authenticated with `Authorization: Bearer <token>`, resolves
 * to exactly one user, and spins up a per-request McpServer + StreamableHTTPServerTransport.
 * This prevents cross-user session leakage and works seamlessly behind load balancers.
 */
export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const rawToken = extractBearerToken(req);
  if (!rawToken) {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized: Missing Authorization: Bearer <token> header.' },
      id: null,
    });
    return;
  }

  let authContext;
  try {
    authContext = authenticateBearerToken(rawToken);
  } catch (err) {
    const status = err instanceof AppError ? err.statusCode : 401;
    const message = err instanceof AppError ? err.message : 'Unauthorized';
    res.status(status).json({
      jsonrpc: '2.0',
      error: { code: -32001, message },
      id: null,
    });
    return;
  }

  if (req.method === 'GET' || req.method === 'DELETE') {
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Stateless Streamable HTTP mode: send MCP JSON-RPC requests via POST /mcp.',
      },
      id: null,
    });
    return;
  }

  const server = createTwiggyMcpServer(authContext);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP transport error.' },
        id: null,
      });
    }
  }
}
