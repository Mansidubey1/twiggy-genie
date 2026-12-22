import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import crypto from 'node:crypto';
import { config } from '../config/env.js';
import type { ToolTraceEntry } from '../shared/types.js';

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: 'Searching restaurants & checking safety',
  get_menu: 'Fetching restaurant menu',
  add_to_cart: 'Validating & adding item to cart',
  view_cart: 'Reviewing cart & recalculating totals',
  preview_order: 'Generating secure order preview',
  place_order: 'Placing confirmed order',
  track_order: 'Tracking live order status',
  cancel_order: 'Checking cancellation eligibility',
};

export interface McpToolCallResult {
  isError: boolean;
  data: Record<string, unknown>;
  trace: ToolTraceEntry;
}

/**
 * Redacts sensitive tokens or IDs from arguments displayed in the UI tool trace.
 */
function sanitizeArgsSummary(args: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (k.toLowerCase().includes('token') || k.toLowerCase().includes('secret') || k.toLowerCase().includes('password')) {
      safe[k] = '[REDACTED]';
    } else if (k === 'confirmation_id' && typeof v === 'string') {
      safe[k] = `${v.slice(0, 8)}…`;
    } else {
      safe[k] = v;
    }
  }
  return safe;
}

function summarizeResult(toolName: string, isError: boolean, data: Record<string, unknown>): string {
  if (isError) {
    const errObj = data.error as { code?: string; message?: string } | undefined;
    return `Blocked (${errObj?.code ?? 'ERROR'}): ${errObj?.message ?? 'Validation failed'}`;
  }
  switch (toolName) {
    case 'search_restaurants': {
      const count = Number(data.total_matching_restaurants ?? 0);
      const city = String(data.city_used ?? '');
      return `Found ${count} matching restaurant(s) in ${city}`;
    }
    case 'get_menu': {
      const rest = data.restaurant as { name?: string } | undefined;
      const items = Array.isArray(data.items) ? data.items.length : 0;
      return `Loaded ${items} menu item(s) from ${rest?.name ?? 'restaurant'}`;
    }
    case 'add_to_cart': {
      const item = data.added_item as { dish_name?: string; quantity?: number } | undefined;
      return `Cart updated: ${item?.quantity ?? 1}× ${item?.dish_name ?? 'item'} (Total ₹${data.total_inr ?? 0})`;
    }
    case 'view_cart': {
      const items = Array.isArray(data.items) ? data.items.length : 0;
      return items === 0 ? 'Cart is empty' : `${items} item line(s), Total ₹${data.total_inr ?? 0}`;
    }
    case 'preview_order': {
      return `Preview ready: Total ₹${data.total ?? 0}, ETA ${data.delivery_eta_minutes ?? 0} min`;
    }
    case 'place_order': {
      return `Order placed: ${data.order_id} (Status: ${data.status})`;
    }
    case 'track_order': {
      return `Status: ${data.status} · ETA ${data.eta_minutes ?? 0} min`;
    }
    case 'cancel_order': {
      return data.cancelled ? 'Order cancelled successfully' : `Not cancelled (${data.status})`;
    }
    default:
      return 'Done';
  }
}

/**
 * Genie MCP Client Bridge: connects to Twiggy's REAL remote Streamable HTTP
 * `/mcp` endpoint authenticated with the current user's bearer token.
 * Guarantees Genie uses the exact same MCP contract & guardrails as external assistants.
 */
export class McpClientBridge {
  private readonly rawBearerToken: string;
  private readonly mcpUrl: URL;

  constructor(rawBearerToken: string, overrideUrl?: string) {
    this.rawBearerToken = rawBearerToken;
    this.mcpUrl = new URL(overrideUrl ?? config.mcpServerUrl);
  }

  public async listTools() {
    const client = new Client({ name: 'twiggy-genie-web-agent', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(this.mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.rawBearerToken}`,
        },
      },
    });
    try {
      await client.connect(transport);
      return await client.listTools();
    } finally {
      await client.close();
    }
  }

  public async callTool(
    toolName: string,
    args: Record<string, unknown>,
    onTrace?: (entry: ToolTraceEntry) => void
  ): Promise<McpToolCallResult> {
    const traceId = `tr_${crypto.randomBytes(5).toString('hex')}`;
    const startMs = Date.now();
    const baseTrace: ToolTraceEntry = {
      id: traceId,
      toolName,
      label: TOOL_LABELS[toolName] ?? toolName,
      status: 'running',
      argsSummary: sanitizeArgsSummary(args),
      timestamp: new Date().toISOString(),
    };
    onTrace?.(baseTrace);

    const client = new Client({ name: 'twiggy-genie-web-agent', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(this.mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.rawBearerToken}`,
        },
      },
    });

    try {
      await client.connect(transport);
      const response = await client.callTool({
        name: toolName,
        arguments: args,
      });

      const isError = Boolean(response.isError);
      let data: Record<string, unknown> = {};
      if (response.structuredContent && typeof response.structuredContent === 'object') {
        data = response.structuredContent as Record<string, unknown>;
      } else if (Array.isArray(response.content) && response.content.length > 0) {
        const first = response.content[0] as { type?: string; text?: string };
        if (first?.type === 'text' && first.text) {
          try {
            data = JSON.parse(first.text) as Record<string, unknown>;
          } catch {
            data = { text: first.text };
          }
        }
      }

      const doneTrace: ToolTraceEntry = {
        ...baseTrace,
        status: isError ? 'error' : 'completed',
        durationMs: Date.now() - startMs,
        resultSummary: summarizeResult(toolName, isError, data),
      };
      onTrace?.(doneTrace);
      return { isError, data, trace: doneTrace };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MCP request failed';
      const errTrace: ToolTraceEntry = {
        ...baseTrace,
        status: 'error',
        durationMs: Date.now() - startMs,
        resultSummary: `MCP connection error: ${msg}`,
      };
      onTrace?.(errTrace);
      return {
        isError: true,
        data: { error: { code: 'MCP_TRANSPORT_ERROR', message: msg } },
        trace: errTrace,
      };
    } finally {
      await client.close().catch(() => {});
    }
  }
}
