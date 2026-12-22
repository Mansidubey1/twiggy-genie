import crypto from 'node:crypto';
import { appDb } from '../db/client.js';
import {
  calculateEta,
  calculateOrderTotals,
  checkAllergenSafety,
  checkDietSafety,
  isHighValueOrder,
  paiseToInr,
} from '../policy/index.js';
import type {
  CartItemView,
  CartView,
  PolicyViolation,
  UserProfile,
} from '../shared/types.js';
import { AppError } from './errors.js';
import { getDishById, getRestaurantById } from './restaurantService.js';

function ensureCartRow(userId: string): { id: string; restaurant_id: string | null; version: number } {
  const db = appDb.connection;
  const existing = db
    .prepare(`SELECT id, restaurant_id, version FROM carts WHERE user_id = ?`)
    .get(userId) as { id: string; restaurant_id: string | null; version: number } | undefined;

  if (existing) return existing;

  const id = `cart_${crypto.randomBytes(8).toString('hex')}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO carts (id, user_id, restaurant_id, version, updated_at) VALUES (?, ?, NULL, 1, ?)`
  ).run(id, userId, now);
  return { id, restaurant_id: null, version: 1 };
}

function invalidatePendingConfirmations(userId: string, cartId: string): void {
  appDb.connection
    .prepare(
      `UPDATE order_confirmations
       SET expires_at = ?
       WHERE user_id = ? AND cart_id = ? AND consumed_at IS NULL`
    )
    .run(new Date(Date.now() - 1000).toISOString(), userId, cartId);
}

export function getCartView(profile: UserProfile): CartView {
  const db = appDb.connection;
  const cartRow = ensureCartRow(profile.userId);

  const deliveryAddress =
    profile.addresses.find((a) => a.id === profile.defaultAddressId) ??
    profile.addresses.find((a) => a.isDefault) ??
    profile.addresses[0] ??
    null;

  const itemRows = db
    .prepare(
      `SELECT id, dish_id, quantity, unit_price_snapshot_paise
       FROM cart_items
       WHERE cart_id = ?
       ORDER BY created_at ASC`
    )
    .all(cartRow.id) as Array<{
    id: string;
    dish_id: string;
    quantity: number;
    unit_price_snapshot_paise: number;
  }>;

  let restaurant = null;
  if (cartRow.restaurant_id) {
    try {
      restaurant = getRestaurantById(cartRow.restaurant_id);
    } catch {
      restaurant = null;
    }
  }

  const items: CartItemView[] = [];
  const violations: PolicyViolation[] = [];
  const warnings: string[] = [];
  let subtotalPaise = 0;
  let maxPrepMinutes = restaurant?.basePrepMinutes ?? 15;

  if (restaurant && !restaurant.isOpen) {
    violations.push({
      code: 'RESTAURANT_CLOSED',
      message: `${restaurant.name} is currently closed and cannot accept new orders.`,
    });
  }

  if (restaurant && restaurant.city.toLowerCase() !== profile.city.toLowerCase()) {
    warnings.push(
      `Cart restaurant (${restaurant.city}) is in a different city than your profile city (${profile.city}).`
    );
  }

  for (const row of itemRows) {
    const dish = getDishById(row.dish_id);
    const safetyIssues: PolicyViolation[] = [];

    if (!dish.isAvailable) {
      const v: PolicyViolation = {
        code: 'DISH_UNAVAILABLE',
        message: `"${dish.name}" is currently out of stock.`,
      };
      safetyIssues.push(v);
      violations.push(v);
    }

    const dietV = checkDietSafety(profile.diet, dish.dietType, dish.isJainFriendly, dish.name);
    if (dietV) {
      safetyIssues.push(dietV);
      violations.push(dietV);
    }

    const allergenV = checkAllergenSafety(
      profile.allergens,
      dish.allergens,
      dish.allergensVerified,
      dish.name
    );
    if (allergenV) {
      safetyIssues.push(allergenV);
      violations.push(allergenV);
    }

    // Always recalculate using authoritative live dish price (never trust stale snapshot or client total)
    const unitPricePaise = dish.pricePaise;
    const lineTotalPaise = unitPricePaise * row.quantity;
    subtotalPaise += lineTotalPaise;
    maxPrepMinutes = Math.max(maxPrepMinutes, dish.prepTimeMinutes);

    if (row.unit_price_snapshot_paise !== unitPricePaise) {
      warnings.push(
        `Price of "${dish.name}" updated from ₹${paiseToInr(row.unit_price_snapshot_paise)} to ₹${paiseToInr(unitPricePaise)}.`
      );
    }

    items.push({
      id: row.id,
      dishId: dish.id,
      dishName: dish.name,
      quantity: row.quantity,
      unitPricePaise,
      unitPriceInr: paiseToInr(unitPricePaise),
      lineTotalPaise,
      lineTotalInr: paiseToInr(lineTotalPaise),
      dietType: dish.dietType,
      isJainFriendly: dish.isJainFriendly,
      spiceLevel: dish.spiceLevel,
      allergens: dish.allergens,
      allergensVerified: dish.allergensVerified,
      prepTimeMinutes: dish.prepTimeMinutes,
      isAvailable: dish.isAvailable,
      safetyIssues,
    });
  }

  const totals = calculateOrderTotals(subtotalPaise);
  const exceedsBudget =
    profile.defaultBudgetPaise > 0 && totals.totalPaise > profile.defaultBudgetPaise;
  if (exceedsBudget) {
    warnings.push(
      `Cart total ₹${paiseToInr(totals.totalPaise)} exceeds your default budget of ₹${paiseToInr(profile.defaultBudgetPaise)}.`
    );
  }

  const highValue = isHighValueOrder(totals.totalPaise);
  if (highValue) {
    warnings.push(
      `High-value order: total ₹${paiseToInr(totals.totalPaise)} exceeds ₹2,000. A second explicit confirmation is required before placement.`
    );
  }

  if (!deliveryAddress) {
    warnings.push('No delivery address saved. Please add an address before placing an order.');
  }

  const eta =
    restaurant && items.length > 0
      ? calculateEta({
          prepTimeMinutes: maxPrepMinutes,
          restaurantLat: restaurant.latitude,
          restaurantLng: restaurant.longitude,
          deliveryLat: deliveryAddress?.latitude ?? null,
          deliveryLng: deliveryAddress?.longitude ?? null,
        })
      : null;

  return {
    id: cartRow.id,
    restaurantId: restaurant?.id ?? null,
    restaurantName: restaurant?.name ?? null,
    restaurantCity: restaurant?.city ?? null,
    restaurantIsOpen: restaurant ? restaurant.isOpen : null,
    version: Number(cartRow.version),
    items,
    subtotalPaise: totals.subtotalPaise,
    subtotalInr: paiseToInr(totals.subtotalPaise),
    deliveryFeePaise: totals.deliveryFeePaise,
    deliveryFeeInr: paiseToInr(totals.deliveryFeePaise),
    taxPaise: totals.taxPaise,
    taxInr: paiseToInr(totals.taxPaise),
    totalPaise: totals.totalPaise,
    totalInr: paiseToInr(totals.totalPaise),
    deliveryAddress,
    eta,
    warnings,
    violations,
    budgetLimitInr: paiseToInr(profile.defaultBudgetPaise),
    exceedsBudget,
    requiresHighValueConfirmation: highValue,
  };
}

export function addOrUpdateCartItem(
  profile: UserProfile,
  input: {
    dishId: string;
    quantity: number;
    mode?: 'add' | 'set';
    replaceCart?: boolean;
  }
): { cart: CartView; addedItem: CartItemView } {
  const quantity = Math.floor(input.quantity);
  if (!Number.isFinite(quantity) || quantity < 1 || quantity > 25) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Quantity must be an integer between 1 and 25.');
  }

  const dish = getDishById(input.dishId);
  const rest = getRestaurantById(dish.restaurantId);

  // Strict server-side policy checks before allowing item into cart
  if (!rest.isOpen) {
    throw new AppError(
      400,
      'RESTAURANT_CLOSED',
      `${rest.name} is currently closed and cannot accept new orders.`
    );
  }
  if (!dish.isAvailable) {
    throw new AppError(400, 'DISH_UNAVAILABLE', `"${dish.name}" is currently out of stock.`);
  }

  const dietViolation = checkDietSafety(profile.diet, dish.dietType, dish.isJainFriendly, dish.name);
  if (dietViolation) {
    throw new AppError(400, dietViolation.code, dietViolation.message, dietViolation.details);
  }

  const allergenViolation = checkAllergenSafety(
    profile.allergens,
    dish.allergens,
    dish.allergensVerified,
    dish.name
  );
  if (allergenViolation) {
    throw new AppError(
      400,
      allergenViolation.code,
      allergenViolation.message,
      allergenViolation.details
    );
  }

  const db = appDb.connection;
  const now = new Date().toISOString();

  appDb.transaction(() => {
    const cartRow = ensureCartRow(profile.userId);
    const currentItemsCount = (
      db.prepare(`SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?`).get(cartRow.id) as {
        cnt: number;
      }
    ).cnt;

    if (
      cartRow.restaurant_id &&
      cartRow.restaurant_id !== rest.id &&
      Number(currentItemsCount) > 0
    ) {
      if (!input.replaceCart) {
        throw new AppError(
          409,
          'MULTI_RESTAURANT_NOT_ALLOWED',
          'Your cart already contains items from another restaurant. Clear the cart or pass replace_cart: true to switch restaurants.',
          { currentRestaurantId: cartRow.restaurant_id, requestedRestaurantId: rest.id }
        );
      }
      db.prepare(`DELETE FROM cart_items WHERE cart_id = ?`).run(cartRow.id);
    }

    const existingItem = db
      .prepare(`SELECT id, quantity FROM cart_items WHERE cart_id = ? AND dish_id = ?`)
      .get(cartRow.id, dish.id) as { id: string; quantity: number } | undefined;

    if (existingItem) {
      const nextQty = input.mode === 'set' ? quantity : existingItem.quantity + quantity;
      if (nextQty > 25) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Maximum quantity per dish is 25.');
      }
      db.prepare(
        `UPDATE cart_items
         SET quantity = ?, unit_price_snapshot_paise = ?, updated_at = ?
         WHERE id = ? AND cart_id = ?`
      ).run(nextQty, dish.pricePaise, now, existingItem.id, cartRow.id);
    } else {
      const itemId = `ci_${crypto.randomBytes(8).toString('hex')}`;
      db.prepare(
        `INSERT INTO cart_items (id, cart_id, dish_id, quantity, unit_price_snapshot_paise, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(itemId, cartRow.id, dish.id, quantity, dish.pricePaise, now, now);
    }

    db.prepare(
      `UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(rest.id, now, cartRow.id);

    invalidatePendingConfirmations(profile.userId, cartRow.id);
  });

  const updatedCart = getCartView(profile);
  const addedItem = updatedCart.items.find((i) => i.dishId === dish.id);
  if (!addedItem) {
    throw new AppError(500, 'CART_UPDATE_FAILED', 'Failed to retrieve updated cart item.');
  }
  return { cart: updatedCart, addedItem };
}

export function updateCartItemQuantity(
  profile: UserProfile,
  cartItemId: string,
  quantity: number
): CartView {
  const db = appDb.connection;
  const now = new Date().toISOString();

  appDb.transaction(() => {
    const cartRow = ensureCartRow(profile.userId);
    const existing = db
      .prepare(`SELECT id, dish_id FROM cart_items WHERE id = ? AND cart_id = ?`)
      .get(cartItemId, cartRow.id) as { id: string; dish_id: string } | undefined;

    if (!existing) {
      throw new AppError(404, 'CART_ITEM_NOT_FOUND', 'Cart item not found in your cart.');
    }

    if (quantity <= 0) {
      db.prepare(`DELETE FROM cart_items WHERE id = ? AND cart_id = ?`).run(cartItemId, cartRow.id);
    } else {
      if (quantity > 25) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Maximum quantity per dish is 25.');
      }
      const dish = getDishById(existing.dish_id);
      const rest = getRestaurantById(dish.restaurantId);
      if (!rest.isOpen) {
        throw new AppError(400, 'RESTAURANT_CLOSED', `${rest.name} is currently closed.`);
      }
      const dietV = checkDietSafety(profile.diet, dish.dietType, dish.isJainFriendly, dish.name);
      if (dietV) throw new AppError(400, dietV.code, dietV.message, dietV.details);
      const allergenV = checkAllergenSafety(
        profile.allergens,
        dish.allergens,
        dish.allergensVerified,
        dish.name
      );
      if (allergenV) throw new AppError(400, allergenV.code, allergenV.message, allergenV.details);

      db.prepare(
        `UPDATE cart_items SET quantity = ?, unit_price_snapshot_paise = ?, updated_at = ?
         WHERE id = ? AND cart_id = ?`
      ).run(quantity, dish.pricePaise, now, cartItemId, cartRow.id);
    }

    const remaining = Number(
      (
        db.prepare(`SELECT COUNT(*) AS cnt FROM cart_items WHERE cart_id = ?`).get(cartRow.id) as {
          cnt: number;
        }
      ).cnt
    );

    db.prepare(
      `UPDATE carts SET restaurant_id = ?, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(remaining === 0 ? null : cartRow.restaurant_id, now, cartRow.id);

    invalidatePendingConfirmations(profile.userId, cartRow.id);
  });

  return getCartView(profile);
}

export function clearCart(profile: UserProfile): CartView {
  const db = appDb.connection;
  const now = new Date().toISOString();

  appDb.transaction(() => {
    const cartRow = ensureCartRow(profile.userId);
    db.prepare(`DELETE FROM cart_items WHERE cart_id = ?`).run(cartRow.id);
    db.prepare(
      `UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ? WHERE id = ?`
    ).run(now, cartRow.id);
    invalidatePendingConfirmations(profile.userId, cartRow.id);
  });

  return getCartView(profile);
}
