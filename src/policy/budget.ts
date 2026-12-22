import { config } from '../config/env.js';

/**
 * All monetary values are stored and calculated in integer paise (1 INR = 100 paise)
 * to completely avoid floating-point rounding drift.
 */
export function inrToPaise(inr: number): number {
  return Math.round(inr * 100);
}

export function paiseToInr(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

export function calculateOrderTotals(subtotalPaise: number): {
  subtotalPaise: number;
  deliveryFeePaise: number;
  taxPaise: number;
  totalPaise: number;
} {
  if (subtotalPaise <= 0) {
    return { subtotalPaise: 0, deliveryFeePaise: 0, taxPaise: 0, totalPaise: 0 };
  }
  // Free delivery at or above ₹499; otherwise flat ₹29 delivery fee
  const deliveryFeePaise = subtotalPaise >= 49900 ? 0 : 2900;
  // 5% GST on food subtotal (integer rounding)
  const taxPaise = Math.round(subtotalPaise * 0.05);
  const totalPaise = subtotalPaise + deliveryFeePaise + taxPaise;
  return { subtotalPaise, deliveryFeePaise, taxPaise, totalPaise };
}

export function resolveEffectiveBudgetPaise(
  profileDefaultBudgetPaise: number,
  requestMaxBudgetInr?: number
): number {
  const defaultBudget = Math.max(0, profileDefaultBudgetPaise);
  if (requestMaxBudgetInr === undefined || requestMaxBudgetInr === null) {
    return defaultBudget;
  }
  const reqPaise = inrToPaise(requestMaxBudgetInr);
  // If user has a positive profile default budget, explicit request budget can tighten or specify it.
  // For search filtering, we use the explicit request budget when supplied (capped only if profile policy asks for it).
  return reqPaise;
}

export function isHighValueOrder(totalPaise: number): boolean {
  return totalPaise > config.highValueThresholdPaise;
}
