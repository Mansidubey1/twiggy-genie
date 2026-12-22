import { config } from '../config/env.js';
import { appDb } from '../db/client.js';
import type { OrderStatus } from '../shared/types.js';
import { transitionOrderStatus } from './orderService.js';

const NEXT_STAGE: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

let simulatorTimer: NodeJS.Timeout | null = null;

/**
 * Advances eligible orders by one lifecycle stage if they have been in their
 * current stage for at least `minAgeMs`. Uses backend transitionOrderStatus
 * so invalid/backward transitions are structurally impossible.
 */
export function advanceSimulatedOrders(minAgeMs?: number): number {
  const thresholdMs = minAgeMs ?? config.orderSimulatorIntervalSeconds * 1000;
  const cutoffIso = new Date(Date.now() - thresholdMs).toISOString();

  const rows = appDb.connection
    .prepare(
      `SELECT id, status
       FROM orders
       WHERE status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')
         AND updated_at <= ?
       ORDER BY updated_at ASC
       LIMIT 50`
    )
    .all(cutoffIso) as Array<{ id: string; status: OrderStatus }>;

  let advanced = 0;
  for (const row of rows) {
    const next = NEXT_STAGE[row.status];
    if (!next) continue;
    try {
      transitionOrderStatus(row.id, next);
      advanced++;
    } catch {
      // Ignore concurrent cancellation/transition
    }
  }
  return advanced;
}

export function startOrderSimulator(): void {
  if (!config.orderSimulatorEnabled || simulatorTimer) return;
  const pollMs = Math.max(2000, Math.min(config.orderSimulatorIntervalSeconds * 1000, 10000));
  simulatorTimer = setInterval(() => {
    try {
      advanceSimulatedOrders();
    } catch {
      // Prevent simulator errors from crashing server
    }
  }, pollMs);
  simulatorTimer.unref?.();
}

export function stopOrderSimulator(): void {
  if (simulatorTimer) {
    clearInterval(simulatorTimer);
    simulatorTimer = null;
  }
}
