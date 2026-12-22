import crypto from 'node:crypto';
import { config } from '../config/env.js';
import { appDb } from '../db/client.js';
import { paiseToInr } from '../policy/index.js';
import type {
  AddressRecord,
  CartView,
  OrderItemSnapshot,
  OrderPreviewResult,
  OrderStatus,
  OrderStatusEvent,
  OrderView,
  UserProfile,
} from '../shared/types.js';
import { getCartView } from './cartService.js';
import { AppError } from './errors.js';

export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  PLACED: ['ACCEPTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['OUT_FOR_DELIVERY'],
  OUT_FOR_DELIVERY: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

export const CANCELLABLE_STATUSES: ReadonlySet<OrderStatus> = new Set(['PLACED', 'ACCEPTED']);

const STATUS_MESSAGES: Record<OrderStatus, string> = {
  PLACED: 'Order received and sent to the restaurant.',
  ACCEPTED: 'Restaurant accepted your order and queued it for preparation.',
  PREPARING: 'Chef is freshly preparing your dishes.',
  OUT_FOR_DELIVERY: 'Delivery partner picked up your order and is on the way.',
  DELIVERED: 'Order delivered. Enjoy your meal!',
  CANCELLED: 'Order was cancelled.',
};

function computeSnapshotHash(
  profile: UserProfile,
  cart: CartView,
  deliveryAddress: AddressRecord,
  specialInstructions: string | null
): string {
  const canonical = JSON.stringify({
    userId: profile.userId,
    diet: profile.diet,
    allergens: profile.allergens,
    defaultBudgetPaise: profile.defaultBudgetPaise,
    cartId: cart.id,
    cartVersion: cart.version,
    restaurantId: cart.restaurantId,
    items: cart.items.map((i) => ({
      dishId: i.dishId,
      quantity: i.quantity,
      unitPricePaise: i.unitPricePaise,
    })),
    totalPaise: cart.totalPaise,
    deliveryAddressId: deliveryAddress.id,
    deliveryAddressLine1: deliveryAddress.line1,
    deliveryCity: deliveryAddress.city,
    specialInstructions: specialInstructions ?? '',
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function previewOrder(
  profile: UserProfile,
  input?: {
    deliveryAddressId?: string;
    specialInstructions?: string;
  }
): OrderPreviewResult {
  const cart = getCartView(profile);

  if (cart.items.length === 0 || !cart.restaurantId) {
    throw new AppError(400, 'CART_EMPTY', 'Your cart is empty. Add at least one dish before previewing an order.');
  }

  if (cart.violations.length > 0) {
    throw new AppError(
      400,
      cart.violations[0].code,
      cart.violations.map((v) => v.message).join(' '),
      { violations: cart.violations }
    );
  }

  let deliveryAddress: AddressRecord | undefined;
  if (input?.deliveryAddressId) {
    deliveryAddress = profile.addresses.find((a) => a.id === input.deliveryAddressId);
    if (!deliveryAddress) {
      throw new AppError(
        404,
        'ADDRESS_NOT_FOUND',
        'Specified delivery address was not found in your account.'
      );
    }
  } else {
    deliveryAddress = cart.deliveryAddress ?? undefined;
  }

  if (!deliveryAddress) {
    throw new AppError(
      400,
      'ADDRESS_REQUIRED',
      'No delivery address available. Please save a delivery address first.'
    );
  }

  if (!cart.eta) {
    throw new AppError(400, 'ETA_UNAVAILABLE', 'Unable to calculate delivery ETA for this cart.');
  }

  const specialInstructions = input?.specialInstructions?.trim() || null;
  const snapshotHash = computeSnapshotHash(profile, cart, deliveryAddress, specialInstructions);
  const confirmationId = `cfm_${crypto.randomBytes(24).toString('base64url')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.confirmationTtlSeconds * 1000).toISOString();

  const previewSnapshot = {
    cart,
    deliveryAddress,
    specialInstructions,
    etaBreakdown: cart.eta,
  };

  appDb.connection
    .prepare(
      `INSERT INTO order_confirmations
       (id, user_id, cart_id, cart_version, snapshot_hash, preview_snapshot_json, total_paise, requires_high_value_confirmation, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
    )
    .run(
      confirmationId,
      profile.userId,
      cart.id,
      cart.version,
      snapshotHash,
      JSON.stringify(previewSnapshot),
      cart.totalPaise,
      cart.requiresHighValueConfirmation ? 1 : 0,
      expiresAt,
      now.toISOString()
    );

  return {
    confirmationId,
    expiresAt,
    cart,
    total: cart.totalInr,
    totalPaise: cart.totalPaise,
    deliveryEtaMinutes: cart.eta.totalEtaMinutes,
    etaBreakdown: cart.eta,
    deliveryAddress,
    specialInstructions,
    warnings: cart.warnings,
    requiresUserConfirmation: true,
    requiresHighValueConfirmation: cart.requiresHighValueConfirmation,
    highValueMessage: cart.requiresHighValueConfirmation
      ? `This order totals ₹${cart.totalInr}, which is above ₹2,000. Please confirm explicitly a second time to place it.`
      : null,
  };
}

export function placeOrder(
  profile: UserProfile,
  input: {
    confirmationId: string;
    highValueConfirmed?: boolean;
  }
): OrderView {
  if (!input.confirmationId || input.confirmationId.trim().length < 10) {
    throw new AppError(
      400,
      'CONFIRMATION_REQUIRED',
      'A valid confirmation_id generated by preview_order is required to place an order.'
    );
  }

  const confirmationId = input.confirmationId.trim();
  const db = appDb.connection;
  let createdOrderId = '';

  appDb.transaction(() => {
    const conf = db
      .prepare(`SELECT * FROM order_confirmations WHERE id = ?`)
      .get(confirmationId) as Record<string, unknown> | undefined;

    if (!conf || String(conf.user_id) !== profile.userId) {
      throw new AppError(
        403,
        'CONFIRMATION_INVALID',
        'Confirmation ID is invalid or does not belong to the authenticated user.'
      );
    }

    if (conf.consumed_at) {
      throw new AppError(
        409,
        'CONFIRMATION_REPLAYED',
        'This confirmation ID has already been used. Please create a new preview_order.'
      );
    }

    const expiresAtMs = Date.parse(String(conf.expires_at));
    if (Number.isNaN(expiresAtMs) || expiresAtMs <= Date.now()) {
      throw new AppError(
        410,
        'CONFIRMATION_EXPIRED',
        'This confirmation ID has expired or been invalidated. Please call preview_order again.'
      );
    }

    // Revalidate live cart and all policy guardrails at placement time
    const liveCart = getCartView(profile);
    if (liveCart.items.length === 0 || !liveCart.restaurantId || !liveCart.restaurantName) {
      throw new AppError(400, 'CART_EMPTY', 'Your cart is empty.');
    }
    if (liveCart.violations.length > 0) {
      throw new AppError(
        400,
        liveCart.violations[0].code,
        `Order blocked by policy check at placement time: ${liveCart.violations.map((v) => v.message).join(' ')}`,
        { violations: liveCart.violations }
      );
    }

    const snapshot = JSON.parse(String(conf.preview_snapshot_json)) as {
      deliveryAddress: AddressRecord;
      specialInstructions: string | null;
    };

    const currentHash = computeSnapshotHash(
      profile,
      liveCart,
      snapshot.deliveryAddress,
      snapshot.specialInstructions
    );

    if (
      liveCart.id !== String(conf.cart_id) ||
      liveCart.version !== Number(conf.cart_version) ||
      currentHash !== String(conf.snapshot_hash)
    ) {
      throw new AppError(
        409,
        'CONFIRMATION_STALE',
        'Your cart, prices, address, or profile changed after the preview. Please call preview_order again and re-confirm.'
      );
    }

    // High-value (> ₹2,000) additional confirmation boundary
    if (Number(conf.requires_high_value_confirmation) === 1 && !input.highValueConfirmed) {
      throw new AppError(
        400,
        'HIGH_VALUE_CONFIRMATION_REQUIRED',
        `This order totals ₹${liveCart.totalInr} (above ₹2,000). Please confirm explicitly again (high_value_confirmed: true) before placing it.`
      );
    }

    const now = new Date().toISOString();

    // Atomic single-use consumption inside BEGIN IMMEDIATE transaction
    const consumeRes = db
      .prepare(
        `UPDATE order_confirmations
         SET consumed_at = ?
         WHERE id = ? AND user_id = ? AND consumed_at IS NULL`
      )
      .run(now, confirmationId, profile.userId);

    if (Number(consumeRes.changes) !== 1) {
      throw new AppError(
        409,
        'CONFIRMATION_REPLAYED',
        'Confirmation ID was already consumed by another request.'
      );
    }

    const orderId = `ord_${crypto.randomBytes(8).toString('hex')}`;
    const trackingRef = `TWG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const addressSnapshot = {
      label: snapshot.deliveryAddress.label,
      line1: snapshot.deliveryAddress.line1,
      line2: snapshot.deliveryAddress.line2,
      city: snapshot.deliveryAddress.city,
      state: snapshot.deliveryAddress.state,
      postalCode: snapshot.deliveryAddress.postalCode,
    };

    db.prepare(
      `INSERT INTO orders
       (id, tracking_ref, user_id, restaurant_id, restaurant_name_snapshot, address_snapshot_json, special_instructions,
        status, subtotal_paise, delivery_fee_paise, tax_paise, total_paise, eta_minutes, placed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      trackingRef,
      profile.userId,
      liveCart.restaurantId,
      liveCart.restaurantName,
      JSON.stringify(addressSnapshot),
      snapshot.specialInstructions,
      liveCart.subtotalPaise,
      liveCart.deliveryFeePaise,
      liveCart.taxPaise,
      liveCart.totalPaise,
      liveCart.eta?.totalEtaMinutes ?? 30,
      now,
      now
    );

    const insertItem = db.prepare(
      `INSERT INTO order_items
       (id, order_id, dish_id, dish_name_snapshot, quantity, unit_price_snapshot_paise, line_total_paise,
        diet_type_snapshot, is_jain_snapshot, allergens_snapshot_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const item of liveCart.items) {
      insertItem.run(
        `oi_${crypto.randomBytes(8).toString('hex')}`,
        orderId,
        item.dishId,
        item.dishName,
        item.quantity,
        item.unitPricePaise,
        item.lineTotalPaise,
        item.dietType,
        item.isJainFriendly ? 1 : 0,
        JSON.stringify(item.allergens ?? [])
      );
    }

    db.prepare(
      `INSERT INTO order_status_events (id, order_id, from_status, to_status, message, created_at)
       VALUES (?, ?, NULL, 'PLACED', ?, ?)`
    ).run(`ev_${crypto.randomBytes(8).toString('hex')}`, orderId, STATUS_MESSAGES.PLACED, now);

    // Clear cart and bump version
    db.prepare(`DELETE FROM cart_items WHERE cart_id = ?`).run(liveCart.id);
    db.prepare(
      `UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(now, liveCart.id);

    // Invalidate any other pending confirmations for this cart
    db.prepare(
      `UPDATE order_confirmations SET expires_at = ? WHERE user_id = ? AND cart_id = ? AND consumed_at IS NULL`
    ).run(new Date(Date.now() - 1000).toISOString(), profile.userId, liveCart.id);

    createdOrderId = orderId;
  });

  return getOrderForUser(profile.userId, createdOrderId);
}

function mapOrderRowToView(row: Record<string, unknown>): OrderView {
  const db = appDb.connection;
  const orderId = String(row.id);

  const itemRows = db
    .prepare(`SELECT * FROM order_items WHERE order_id = ?`)
    .all(orderId) as Array<Record<string, unknown>>;

  const eventRows = db
    .prepare(`SELECT * FROM order_status_events WHERE order_id = ? ORDER BY created_at ASC, rowid ASC`)
    .all(orderId) as Array<Record<string, unknown>>;

  const items: OrderItemSnapshot[] = itemRows.map((ir) => ({
    dishId: ir.dish_id ? String(ir.dish_id) : null,
    dishName: String(ir.dish_name_snapshot),
    quantity: Number(ir.quantity),
    unitPriceInr: paiseToInr(Number(ir.unit_price_snapshot_paise)),
    lineTotalInr: paiseToInr(Number(ir.line_total_paise)),
    dietType: String(ir.diet_type_snapshot) as OrderItemSnapshot['dietType'],
    isJainFriendly: Number(ir.is_jain_snapshot) === 1,
    allergens: JSON.parse(String(ir.allergens_snapshot_json || '[]')) as string[],
  }));

  const statusHistory: OrderStatusEvent[] = eventRows.map((er) => ({
    fromStatus: er.from_status ? (String(er.from_status) as OrderStatus) : null,
    toStatus: String(er.to_status) as OrderStatus,
    createdAt: String(er.created_at),
    message: String(er.message),
  }));

  const status = String(row.status) as OrderStatus;
  return {
    orderId,
    trackingRef: String(row.tracking_ref),
    restaurantId: String(row.restaurant_id ?? ''),
    restaurantName: String(row.restaurant_name_snapshot),
    status,
    subtotalInr: paiseToInr(Number(row.subtotal_paise)),
    deliveryFeeInr: paiseToInr(Number(row.delivery_fee_paise)),
    taxInr: paiseToInr(Number(row.tax_paise)),
    totalInr: paiseToInr(Number(row.total_paise)),
    etaMinutes: Number(row.eta_minutes),
    deliveryAddress: JSON.parse(String(row.address_snapshot_json)),
    specialInstructions: row.special_instructions ? String(row.special_instructions) : null,
    items,
    statusHistory,
    cancellable: CANCELLABLE_STATUSES.has(status),
    placedAt: String(row.placed_at),
    updatedAt: String(row.updated_at),
    trackingMessage: STATUS_MESSAGES[status],
  };
}

export function getOrderForUser(userId: string, orderId: string): OrderView {
  const row = appDb.connection
    .prepare(`SELECT * FROM orders WHERE id = ? AND user_id = ?`)
    .get(orderId, userId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new AppError(
      404,
      'ORDER_NOT_FOUND',
      `Order "${orderId}" was not found for the authenticated user.`
    );
  }
  return mapOrderRowToView(row);
}

export function listOrdersForUser(userId: string): OrderView[] {
  const rows = appDb.connection
    .prepare(`SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 20`)
    .all(userId) as Array<Record<string, unknown>>;
  return rows.map(mapOrderRowToView);
}

export function transitionOrderStatus(
  orderId: string,
  nextStatus: OrderStatus,
  message?: string
): OrderStatus {
  const db = appDb.connection;
  return appDb.transaction(() => {
    const row = db
      .prepare(`SELECT status FROM orders WHERE id = ?`)
      .get(orderId) as { status: OrderStatus } | undefined;

    if (!row) {
      throw new AppError(404, 'ORDER_NOT_FOUND', `Order "${orderId}" not found.`);
    }

    const allowed = ALLOWED_TRANSITIONS[row.status];
    if (!allowed.includes(nextStatus)) {
      throw new AppError(
        409,
        'INVALID_ORDER_TRANSITION',
        `Cannot transition order from ${row.status} to ${nextStatus}.`
      );
    }

    const now = new Date().toISOString();
    db.prepare(`UPDATE orders SET status = ?, updated_at = ? WHERE id = ?`).run(
      nextStatus,
      now,
      orderId
    );
    db.prepare(
      `INSERT INTO order_status_events (id, order_id, from_status, to_status, message, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `ev_${crypto.randomBytes(8).toString('hex')}`,
      orderId,
      row.status,
      nextStatus,
      message ?? STATUS_MESSAGES[nextStatus],
      now
    );
    return nextStatus;
  });
}

export function cancelOrderForUser(
  userId: string,
  orderId: string,
  reason?: string
): { orderId: string; cancelled: boolean; status: OrderStatus; explanation: string } {
  const order = getOrderForUser(userId, orderId);
  if (!CANCELLABLE_STATUSES.has(order.status)) {
    return {
      orderId: order.orderId,
      cancelled: false,
      status: order.status,
      explanation: `Order cannot be cancelled because it is already in "${order.status}" stage. Cancellation is only allowed while PLACED or ACCEPTED.`,
    };
  }

  const msg = reason?.trim()
    ? `Cancelled by user: ${reason.trim()}`
    : 'Cancelled by user request.';

  transitionOrderStatus(order.orderId, 'CANCELLED', msg);
  return {
    orderId: order.orderId,
    cancelled: true,
    status: 'CANCELLED',
    explanation: 'Your order has been cancelled successfully.',
  };
}
