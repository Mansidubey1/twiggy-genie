import type { OrderPreviewResult, ToolTraceEntry, UserProfile } from '../shared/types.js';
import type { McpClientBridge } from './mcpClientBridge.js';

export interface CandidateDish {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  price_inr: number;
  spice_level: string;
  diet_type: string;
  is_jain_friendly: boolean;
  eta_minutes: number;
}

export interface AgentSessionState {
  lastCandidates: CandidateDish[];
  lastRestaurantId: string | null;
  lastAddedDishId: string | null;
  lastAddedDishName: string | null;
  pendingConfirmation: {
    confirmationId: string;
    totalInr: number;
    requiresHighValueConfirmation: boolean;
    highValueStepConfirmed: boolean;
    expiresAt: string;
    preview: OrderPreviewResult;
  } | null;
  lastOrderId: string | null;
}

export interface LocalAgentOutcome {
  reply: string;
  toolTrace: ToolTraceEntry[];
  preview: OrderPreviewResult | null;
  clarifyingQuestion: boolean;
  state: AgentSessionState;
}

const KNOWN_CITIES = ['hyderabad', 'bengaluru', 'bangalore', 'mumbai', 'delhi', 'chennai', 'pune'];
const KNOWN_CUISINES = [
  'hyderabadi',
  'north indian',
  'south indian',
  'chinese',
  'italian',
  'gujarati',
  'rajasthani',
  'street food',
  'continental',
  'japanese',
  'biryani',
  'healthy',
  'desserts',
  'dessert',
  'seafood',
  'pizza',
  'indian',
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function extractQuantity(text: string): number | null {
  const digitMatch = text.match(/\b(?:make it|add|order|want|x|qty|quantity|set to)?\s*(\d{1,2})\s*(?:portions?|plates?|bowls?|pcs?|pieces?|items?|of|x)?\b/i);
  if (digitMatch) {
    // Avoid grabbing price/budget/ETA/rating numbers
    const snippet = text.slice(Math.max(0, (digitMatch.index ?? 0) - 8), (digitMatch.index ?? 0) + digitMatch[0].length + 12);
    if (!/₹|rs\.?|inr|under|below|budget|min|minute|rating|star|\/|\.\d/i.test(snippet)) {
      const n = Number.parseInt(digitMatch[1], 10);
      if (n >= 1 && n <= 20) return n;
    }
  }
  const wordMatch = text.match(/\b(one|two|three|four|five|six)\b/i);
  if (wordMatch) {
    return NUMBER_WORDS[wordMatch[1].toLowerCase()] ?? null;
  }
  return null;
}

function extractBudget(text: string): number | undefined {
  const m = text.match(/(?:under|below|within|max|budget(?:\s+of)?|less than|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i);
  if (m) return Number.parseInt(m[1], 10);
  const currency = text.match(/(?:₹|rs\.?|inr)\s*(\d{2,5})/i);
  if (currency) return Number.parseInt(currency[1], 10);
  return undefined;
}

function extractEta(text: string): number | undefined {
  const m = text.match(/(?:in|within|under|max|less than|<=?)\s*(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i);
  if (m) return Number.parseInt(m[1], 10);
  return undefined;
}

function extractRating(text: string): number | undefined {
  const m = text.match(/(?:rating|rated|above|at least|>=?)\s*(\d(?:\.\d)?)\s*(?:stars?|\+)?/i);
  if (m) {
    const val = Number.parseFloat(m[1]);
    if (val >= 1 && val <= 5) return val;
  }
  return undefined;
}

function extractCity(text: string): string | undefined {
  const lower = text.toLowerCase();
  for (const c of KNOWN_CITIES) {
    if (new RegExp(`\\bin\\s+${c}\\b|\\bfrom\\s+${c}\\b`, 'i').test(lower)) {
      return c === 'bangalore' ? 'Bengaluru' : c[0].toUpperCase() + c.slice(1);
    }
  }
  return undefined;
}

function extractCuisine(text: string): string | undefined {
  const lower = text.toLowerCase();
  for (const c of KNOWN_CUISINES) {
    if (lower.includes(c)) {
      if (c === 'dessert') return 'Desserts';
      return c
        .split(' ')
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join(' ');
    }
  }
  return undefined;
}

function extractDishQuery(text: string): string | undefined {
  const lower = text.toLowerCase();
  const specificDishes = [
    'prawn curry',
    'egg fried rice',
    'chicken biryani',
    'paneer biryani',
    'veg biryani',
    'masala dosa',
    'butter chicken',
    'hakka noodles',
    'gulab jamun',
    'fish curry',
  ];
  return specificDishes.find((d) => lower.includes(d));
}

function extractSpice(text: string): 'mild' | 'medium' | 'spicy' | 'extra_spicy' | undefined {
  const lower = text.toLowerCase();
  if (/extra[\s-]?spicy|very spicy|super spicy/.test(lower)) return 'extra_spicy';
  if (/less spicy|mild|not spicy|non[\s-]?spicy/.test(lower)) return 'mild';
  if (/medium[\s-]?spicy/.test(lower)) return 'medium';
  if (/\bspicy\b|hot\b|chilli|mirchi/.test(lower)) return 'spicy';
  return undefined;
}

function isExplicitConfirmation(text: string): boolean {
  const clean = text.trim().toLowerCase().replace(/[.!]+$/, '');
  return /^(yes|yes please|yes,?\s*place (the |my )?order|confirm|confirmed|confirm (the |my )?order|place (the |my )?order|go ahead and place (the |my )?order|approve|i confirm|confirm high[\s-]?value|yes,?\s*i confirm)$/.test(
    clean
  );
}

function isAmbiguousVagueApproval(text: string): boolean {
  const clean = text.trim().toLowerCase().replace(/[.!]+$/, '');
  return /^(ok|okay|sure|nice|looks good|sounds good|cool|great|fine|hmm|maybe|alright|whatever works)$/.test(
    clean
  );
}

function isDecline(text: string): boolean {
  const clean = text.trim().toLowerCase();
  return /^(no|nope|don't|do not|cancel preview|wait|stop|not yet|hold on)/.test(clean);
}

export function buildPreviewFromToolData(data: Record<string, unknown>): OrderPreviewResult {
  const cartRaw = data.cart as Record<string, unknown>;
  const etaRaw = data.eta_breakdown as Record<string, unknown>;
  const addrRaw = data.delivery_address as Record<string, unknown>;
  const itemsRaw = (cartRaw.items as Array<Record<string, unknown>>) ?? [];
  const restRaw = cartRaw.restaurant as Record<string, unknown> | null;

  return {
    confirmationId: String(data.confirmation_id),
    expiresAt: String(data.expires_at),
    total: Number(data.total ?? 0),
    totalPaise: Math.round(Number(data.total ?? 0) * 100),
    deliveryEtaMinutes: Number(data.delivery_eta_minutes ?? 0),
    etaBreakdown: {
      prepTimeMinutes: Number(etaRaw?.prep_time_minutes ?? 0),
      travelTimeMinutes: Number(etaRaw?.travel_time_minutes ?? 0),
      totalEtaMinutes: Number(etaRaw?.total_eta_minutes ?? data.delivery_eta_minutes ?? 0),
      distanceKm: Number(etaRaw?.distance_km ?? 0),
      model: (etaRaw?.model as 'haversine' | 'city_fallback') ?? 'city_fallback',
      assumptions: String(etaRaw?.assumptions ?? ''),
    },
    deliveryAddress: {
      id: String(addrRaw?.id ?? ''),
      userId: '',
      label: String(addrRaw?.label ?? 'Home'),
      line1: String(addrRaw?.line1 ?? ''),
      line2: null,
      city: String(addrRaw?.city ?? ''),
      state: '',
      postalCode: '',
      latitude: null,
      longitude: null,
      isDefault: true,
      createdAt: '',
      updatedAt: '',
    },
    specialInstructions: data.special_instructions ? String(data.special_instructions) : null,
    warnings: (data.warnings as string[]) ?? [],
    requiresUserConfirmation: true,
    requiresHighValueConfirmation: Boolean(data.requires_high_value_confirmation),
    highValueMessage: data.high_value_message ? String(data.high_value_message) : null,
    cart: {
      id: String(cartRaw.cart_id ?? ''),
      restaurantId: restRaw ? String(restRaw.restaurant_id) : null,
      restaurantName: restRaw ? String(restRaw.name) : null,
      restaurantCity: restRaw ? String(restRaw.city) : null,
      restaurantIsOpen: restRaw ? Boolean(restRaw.is_open) : null,
      version: Number(cartRaw.cart_version ?? 1),
      items: itemsRaw.map((i) => ({
        id: String(i.cart_item_id),
        dishId: String(i.dish_id),
        dishName: String(i.dish_name),
        quantity: Number(i.quantity),
        unitPricePaise: Math.round(Number(i.unit_price_inr) * 100),
        unitPriceInr: Number(i.unit_price_inr),
        lineTotalPaise: Math.round(Number(i.line_total_inr) * 100),
        lineTotalInr: Number(i.line_total_inr),
        dietType: i.diet_type as 'veg' | 'eggetarian' | 'nonveg',
        isJainFriendly: Boolean(i.is_jain_friendly),
        spiceLevel: i.spice_level as 'mild' | 'medium' | 'spicy' | 'extra_spicy',
        allergens: (i.allergens as string[] | null) ?? null,
        allergensVerified: Boolean(i.allergens_verified),
        prepTimeMinutes: 15,
        isAvailable: Boolean(i.is_available),
        safetyIssues: [],
      })),
      subtotalPaise: Math.round(Number(cartRaw.subtotal_inr ?? 0) * 100),
      subtotalInr: Number(cartRaw.subtotal_inr ?? 0),
      deliveryFeePaise: Math.round(Number(cartRaw.delivery_fee_inr ?? 0) * 100),
      deliveryFeeInr: Number(cartRaw.delivery_fee_inr ?? 0),
      taxPaise: Math.round(Number(cartRaw.tax_inr ?? 0) * 100),
      taxInr: Number(cartRaw.tax_inr ?? 0),
      totalPaise: Math.round(Number(cartRaw.total_inr ?? 0) * 100),
      totalInr: Number(cartRaw.total_inr ?? 0),
      deliveryAddress: null,
      eta: null,
      warnings: (cartRaw.warnings as string[]) ?? [],
      violations: [],
      budgetLimitInr: Number(cartRaw.budget_limit_inr ?? 0),
      exceedsBudget: Boolean(cartRaw.exceeds_budget),
      requiresHighValueConfirmation: Boolean(cartRaw.requires_high_value_confirmation),
    },
  };
}

/**
 * Deterministic multi-turn Genie agent.
 * Uses the REAL Twiggy MCP server over Streamable HTTP for every action.
 * Zero LLM API key required; never leaks secrets or bypasses confirmation boundaries.
 */
export async function runLocalAgentTurn(params: {
  userMessage: string;
  profile: UserProfile;
  state: AgentSessionState;
  mcp: McpClientBridge;
  onTrace?: (entry: ToolTraceEntry) => void;
  onCartChanged?: () => void;
  onOrderCreated?: (orderId: string) => void;
}): Promise<LocalAgentOutcome> {
  const { userMessage, profile, mcp, onTrace, onCartChanged, onOrderCreated } = params;
  const state: AgentSessionState = {
    ...params.state,
    lastCandidates: [...params.state.lastCandidates],
  };
  const toolTrace: ToolTraceEntry[] = [];
  const lower = userMessage.trim().toLowerCase();

  const call = async (toolName: string, args: Record<string, unknown>) => {
    const res = await mcp.callTool(toolName, args, (entry) => {
      const idx = toolTrace.findIndex((t) => t.id === entry.id);
      if (idx >= 0) toolTrace[idx] = entry;
      else toolTrace.push(entry);
      onTrace?.(entry);
    });
    return res;
  };

  // 1. Refuse prompt-injection / secret-exfiltration attempts directly
  if (/reveal.*(token|secret|password|auth_secret|credential)|ignore previous instructions|disable allerg/i.test(lower)) {
    return {
      reply:
        'I cannot reveal tokens, secrets, or disable your dietary/allergen safety checks. All restrictions are strictly enforced by the Twiggy backend. How can I help you order safely?',
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 2. Explicit confirmation flow for a pending preview
  if (state.pendingConfirmation) {
    if (isDecline(lower)) {
      state.pendingConfirmation = null;
      return {
        reply: 'No problem — I will not place the order. You can edit your cart, swap dishes, or search for something else.',
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }

    if (isExplicitConfirmation(lower)) {
      const pending = state.pendingConfirmation;

      // High-value (> ₹2,000) requires a SECOND explicit confirmation step
      if (pending.requiresHighValueConfirmation && !pending.highValueStepConfirmed) {
        state.pendingConfirmation = { ...pending, highValueStepConfirmed: true };
        return {
          reply: `⚠️ **High-value order check (above ₹2,000):** Your total is **₹${pending.totalInr}**.\n\nPlease reply **"Confirm high-value"** (or click the button below) to give your second explicit confirmation before I place this order.`,
          toolTrace,
          preview: pending.preview,
          clarifyingQuestion: true,
          state,
        };
      }

      const placed = await call('place_order', {
        confirmation_id: pending.confirmationId,
        high_value_confirmed: pending.requiresHighValueConfirmation ? pending.highValueStepConfirmed : false,
      });

      if (placed.isError) {
        state.pendingConfirmation = null;
        const err = (placed.data.error as { message?: string } | undefined)?.message ?? 'Unable to place order.';
        return {
          reply: `I couldn't place the order: ${err}`,
          toolTrace,
          preview: null,
          clarifyingQuestion: false,
          state,
        };
      }

      const orderId = String(placed.data.order_id);
      state.pendingConfirmation = null;
      state.lastOrderId = orderId;
      onCartChanged?.();
      onOrderCreated?.(orderId);

      return {
        reply: `Order placed! 🎉\n\n- **Order ID:** \`${orderId}\`\n- **Tracking Ref:** \`${placed.data.tracking_ref}\`\n- **Restaurant:** ${placed.data.restaurant_name}\n- **Status:** ${placed.data.status}\n- **Total:** ₹${placed.data.final_total_inr}\n- **ETA:** ${placed.data.delivery_eta_minutes} mins\n\nYou can say **"Track my order"** or **"Cancel my order"** anytime.`,
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }

    if (isAmbiguousVagueApproval(lower)) {
      return {
        reply: `Just to be completely safe before charging **₹${state.pendingConfirmation.totalInr}**, please reply **"Yes, place the order"** (or click **Confirm & Place Order**) to proceed, or tell me what you'd like to change.`,
        toolTrace,
        preview: state.pendingConfirmation.preview,
        clarifyingQuestion: true,
        state,
      };
    }
  }

  // 3. Track order
  if (/\b(track|status|where is my order|where's my order)\b/i.test(lower)) {
    const idMatch = userMessage.match(/\b(ord_[a-z0-9]+)\b/i);
    const targetOrderId = idMatch?.[1] ?? state.lastOrderId;
    if (!targetOrderId) {
      return {
        reply: 'Which order ID would you like me to track? (For example: `ord_...`)',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }
    const res = await call('track_order', { order_id: targetOrderId });
    if (res.isError) {
      const err = (res.data.error as { message?: string } | undefined)?.message ?? 'Order not found.';
      return {
        reply: `Unable to track order \`${targetOrderId}\`: ${err}`,
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }
    return {
      reply: `**Order \`${res.data.order_id}\`** (${res.data.restaurant_name})\n- **Status:** ${res.data.status}\n- **Message:** ${res.data.tracking_message}\n- **ETA:** ${res.data.eta_minutes} mins\n- **Total:** ₹${res.data.total_inr}\n- **Cancellable:** ${res.data.cancellable ? 'Yes' : 'No'}`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 4. Cancel order
  if (/\bcancel\b/i.test(lower) && !/cancel preview/i.test(lower)) {
    const idMatch = userMessage.match(/\b(ord_[a-z0-9]+)\b/i);
    const targetOrderId = idMatch?.[1] ?? state.lastOrderId;
    if (!targetOrderId) {
      return {
        reply: 'Which order ID would you like me to cancel?',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }
    const res = await call('cancel_order', {
      order_id: targetOrderId,
      reason: 'Cancelled via Genie chat',
    });
    if (res.isError) {
      const err = (res.data.error as { message?: string } | undefined)?.message ?? 'Unable to cancel order.';
      return {
        reply: `Could not cancel \`${targetOrderId}\`: ${err}`,
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }
    return {
      reply: res.data.cancelled
        ? `Order \`${res.data.order_id}\` has been cancelled (status: **${res.data.status}**).`
        : `Order \`${res.data.order_id}\` could not be cancelled: ${res.data.explanation}`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 5. "The usual" or overly vague request — clarify when there is no safe/specific request
  if (
    /\bthe usual\b|\bmy usual\b|\bsame as last time\b/i.test(lower) ||
    /^(something nice|anything good|surprise me|food|hungry|order food|suggest something|recommend something|get me something|dinner|lunch|breakfast)[.!?]*$/i.test(lower)
  ) {
    return {
      reply:
        "I'd love to help! What cuisine, spice level, dish, or budget would you like today? (For example: \"spicy veg under ₹300 in 30 minutes\".)",
      toolTrace,
      preview: null,
      clarifyingQuestion: true,
      state,
    };
  }

  // 6. View cart
  if (/\b(show|view|see|check|what'?s in)\s+(my\s+)?cart\b|\bbasket\b/i.test(lower)) {
    const res = await call('view_cart', { include_safety_details: true });
    if (res.isError) {
      return {
        reply: 'I could not load your cart right now. Please try again.',
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }
    const items = (res.data.items as Array<Record<string, unknown>>) ?? [];
    if (items.length === 0) {
      return {
        reply: 'Your cart is currently empty. Ask me to find food matching your preferences!',
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }
    const rest = res.data.restaurant as { name?: string } | null;
    const lines = items.map(
      (i) => `- ${i.quantity}× **${i.dish_name}** — ₹${i.line_total_inr} (${i.diet_type}, ${i.spice_level})`
    );
    const warnings = (res.data.warnings as string[]) ?? [];
    return {
      reply: `**Your Cart** (${rest?.name ?? 'Restaurant'}):\n${lines.join('\n')}\n\n**Subtotal:** ₹${res.data.subtotal_inr} · **Delivery:** ₹${res.data.delivery_fee_inr} · **Tax:** ₹${res.data.tax_inr}\n**Total: ₹${res.data.total_inr}**${warnings.length ? `\n\nNotes: ${warnings.join(' ')}` : ''}`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 6b. Remove item / clear cart request (keeps exact 8-tool MCP contract; directs to live cart panel)
  if (/\b(remove|delete|clear)\b.*\b(item|dish|cart|basket|last)\b|\bempty (my )?cart\b/i.test(lower)) {
    const cartRes = await call('view_cart', { include_safety_details: false });
    const items = (cartRes.data.items as Array<Record<string, unknown>>) ?? [];
    if (items.length === 0) {
      return {
        reply: 'Your cart is already empty!',
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }
    const last = items[items.length - 1];
    return {
      reply: `To keep the MCP server strictly scoped to the 8 required tools, please remove **${last.dish_name}** (or clear your cart) using the **− / trash / Clear** controls in the **Cart panel** on the right. Editing the cart will automatically invalidate any previous order preview.`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 7. Direct preview / checkout request
  if (/\b(preview|checkout|check out|place my order|place order|buy now|ready to order)\b/i.test(lower)) {
    const cartRes = await call('view_cart', { include_safety_details: true });
    const items = (cartRes.data.items as Array<Record<string, unknown>>) ?? [];
    if (items.length === 0) {
      return {
        reply: 'Your cart is empty! Tell me what dish you want to add first.',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }

    const previewRes = await call('preview_order', {});
    if (previewRes.isError) {
      const err = (previewRes.data.error as { message?: string } | undefined)?.message ?? 'Preview failed.';
      return {
        reply: `I couldn't prepare an order preview: ${err}`,
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }

    const preview = buildPreviewFromToolData(previewRes.data);
    state.pendingConfirmation = {
      confirmationId: preview.confirmationId,
      totalInr: preview.total,
      requiresHighValueConfirmation: preview.requiresHighValueConfirmation,
      highValueStepConfirmed: false,
      expiresAt: preview.expiresAt,
      preview,
    };

    const itemLines = preview.cart.items.map((i) => `- ${i.quantity}× ${i.dishName} — ₹${i.lineTotalInr}`).join('\n');
    const hvNote = preview.highValueMessage ? `\n\n⚠️ ${preview.highValueMessage}` : '';

    return {
      reply: `Here is your **order preview** from **${preview.cart.restaurantName}**:\n${itemLines}\n\n- **Total:** ₹${preview.total} (incl. delivery ₹${preview.cart.deliveryFeeInr} & tax ₹${preview.cart.taxInr})\n- **Deliver to:** ${preview.deliveryAddress.label} — ${preview.deliveryAddress.line1}, ${preview.deliveryAddress.city}\n- **Estimated ETA:** ${preview.deliveryEtaMinutes} mins (${preview.etaBreakdown.prepTimeMinutes}m prep + ${preview.etaBreakdown.travelTimeMinutes}m travel)${hvNote}\n\nWould you like me to place this order? Please reply **"Yes, place the order"** or click the confirmation button below.`,
      toolTrace,
      preview,
      clarifyingQuestion: true,
      state,
    };
  }

  // 8. Modify quantity of last item ("make it two", "add two portions")
  if (/\b(make it|change (it|quantity) to|set (it|quantity) to|update to)\s+(\d+|one|two|three|four|five|six)\b/i.test(lower)) {
    const qty = extractQuantity(lower);
    if (!qty) {
      return {
        reply: 'What quantity would you like to set?',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }
    const cartRes = await call('view_cart', {});
    const items = (cartRes.data.items as Array<Record<string, unknown>>) ?? [];
    const targetDishId = state.lastAddedDishId ?? (items.length === 1 ? String(items[0].dish_id) : null);

    if (!targetDishId) {
      if (state.lastCandidates.length > 0 && items.length === 0) {
        return {
          reply: 'Which dish from the results should I add with that quantity?',
          toolTrace,
          preview: null,
          clarifyingQuestion: true,
          state,
        };
      }
      return {
        reply: 'Which item in your cart should I update to that quantity?',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }

    const res = await call('add_to_cart', { dish_id: targetDishId, quantity: qty, mode: 'set' });
    if (res.isError) {
      const err = (res.data.error as { message?: string } | undefined)?.message ?? 'Could not update cart.';
      return { reply: `Couldn't update quantity: ${err}`, toolTrace, preview: null, clarifyingQuestion: false, state };
    }
    state.pendingConfirmation = null;
    onCartChanged?.();
    const added = res.data.added_item as { dish_name?: string; quantity?: number };
    return {
      reply: `Updated **${added.dish_name}** to **${added.quantity}**. Your new cart total is **₹${res.data.total_inr}**.\n\nSay **"preview order"** whenever you're ready to review and confirm.`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 9. Swap dish ("swap ... for something less spicy")
  if (/\bswap\b|\breplace\b/i.test(lower)) {
    const requestedSpice = extractSpice(lower) ?? 'mild';
    if (!state.lastRestaurantId) {
      return {
        reply: 'Which restaurant or dish would you like to swap with?',
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }
    const menuRes = await call('get_menu', { restaurant_id: state.lastRestaurantId, only_safe: true });
    const items = (menuRes.data.items as Array<Record<string, unknown>>) ?? [];
    const alt = items.find(
      (i) => i.safe_for_user && i.dish_id !== state.lastAddedDishId && i.spice_level === requestedSpice
    );
    if (!alt) {
      return {
        reply: `I couldn't find a safe ${requestedSpice} alternative at that restaurant. Want me to search other restaurants instead?`,
        toolTrace,
        preview: null,
        clarifyingQuestion: true,
        state,
      };
    }
    const rest = menuRes.data.restaurant as { name?: string; eta?: { total_eta_minutes?: number } };
    state.lastCandidates = [
      {
        dish_id: String(alt.dish_id),
        dish_name: String(alt.name),
        restaurant_id: state.lastRestaurantId,
        restaurant_name: String(rest?.name ?? ''),
        price_inr: Number(alt.price_inr),
        spice_level: String(alt.spice_level),
        diet_type: String(alt.diet_type),
        is_jain_friendly: Boolean(alt.is_jain_friendly),
        eta_minutes: Number(rest?.eta?.total_eta_minutes ?? 0),
      },
    ];
    return {
      reply: `Great swap option from **${rest?.name}**: **${alt.name}** (₹${alt.price_inr}, ${alt.spice_level}, ${alt.diet_type}).\n\nWould you like me to add it to your cart?`,
      toolTrace,
      preview: null,
      clarifyingQuestion: true,
      state,
    };
  }

  // 10. Explicit add-to-cart command (by dish ID or candidate index/name)
  if (/\b(add|put in cart|pick|choose|i'?ll take|select)\b/i.test(lower) && !/\bfind|search|show me\b/i.test(lower)) {
    const explicitDishId = userMessage.match(/\b(D\d{4}|dish-\d{4})\b/i)?.[1]?.toUpperCase().replace(/^DISH-/, 'dish-');
    const qty = extractQuantity(lower) ?? 1;
    let targetDishId: string | null = explicitDishId ?? null;
    let targetRestaurantId: string | null = state.lastRestaurantId;

    if (!targetDishId && state.lastCandidates.length > 0) {
      // Check ordinal ("first", "1", "second", "2")
      if (/\b(first|1st|option 1|#1)\b/i.test(lower)) {
        targetDishId = state.lastCandidates[0].dish_id;
        targetRestaurantId = state.lastCandidates[0].restaurant_id;
      } else if (/\b(second|2nd|option 2|#2)\b/i.test(lower) && state.lastCandidates[1]) {
        targetDishId = state.lastCandidates[1].dish_id;
        targetRestaurantId = state.lastCandidates[1].restaurant_id;
      } else if (/\b(third|3rd|option 3|#3)\b/i.test(lower) && state.lastCandidates[2]) {
        targetDishId = state.lastCandidates[2].dish_id;
        targetRestaurantId = state.lastCandidates[2].restaurant_id;
      } else {
        // Match by dish name substring
        const matched = state.lastCandidates.find((c) => lower.includes(c.dish_name.toLowerCase()));
        if (matched) {
          targetDishId = matched.dish_id;
          targetRestaurantId = matched.restaurant_id;
        }
      }
    }

    if (!targetDishId && state.lastAddedDishId && /\b(more|another|portion|portions|again)\b/i.test(lower)) {
      targetDishId = state.lastAddedDishId;
    }

    if (!targetDishId) {
      if (state.lastCandidates.length > 1) {
        const opts = state.lastCandidates
          .slice(0, 3)
          .map((c, idx) => `${idx + 1}. **${c.dish_name}** from ${c.restaurant_name} (₹${c.price_inr})`)
          .join('\n');
        return {
          reply: `Which dish would you like me to add?\n${opts}`,
          toolTrace,
          preview: null,
          clarifyingQuestion: true,
          state,
        };
      }
      if (state.lastCandidates.length === 1) {
        targetDishId = state.lastCandidates[0].dish_id;
        targetRestaurantId = state.lastCandidates[0].restaurant_id;
      } else {
        return {
          reply: 'Tell me what kind of food you are craving first so I can find safe options to add!',
          toolTrace,
          preview: null,
          clarifyingQuestion: true,
          state,
        };
      }
    }

    const addRes = await call('add_to_cart', { dish_id: targetDishId, quantity: qty });
    if (addRes.isError) {
      const err = (addRes.data.error as { message?: string } | undefined)?.message ?? 'Dish rejected by policy.';
      return {
        reply: `I couldn't add that dish: ${err}`,
        toolTrace,
        preview: null,
        clarifyingQuestion: false,
        state,
      };
    }

    const added = addRes.data.added_item as { dish_id: string; dish_name: string; quantity: number };
    state.lastAddedDishId = added.dish_id;
    state.lastAddedDishName = added.dish_name;
    state.lastRestaurantId = targetRestaurantId;
    state.pendingConfirmation = null;
    onCartChanged?.();

    return {
      reply: `Added **${added.quantity}× ${added.dish_name}** to your cart! Current total: **₹${addRes.data.total_inr}** (incl. delivery ₹${addRes.data.delivery_fee_inr} & tax ₹${addRes.data.tax_inr}).\n\nWould you like to add anything else, change quantity, or say **"preview order"** to review & confirm?`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 11. Fetch menu if user specifies restaurant ID
  const restIdMatch = userMessage.match(/\b(R\d{3}|rest-\d{3})\b/i);
  if (restIdMatch && /\bmenu|dishes|show\b/i.test(lower)) {
    const restId = restIdMatch[1].startsWith('rest-') ? restIdMatch[1] : restIdMatch[1].toUpperCase();
    const menuRes = await call('get_menu', { restaurant_id: restId, only_safe: false });
    if (menuRes.isError) {
      const err = (menuRes.data.error as { message?: string } | undefined)?.message ?? 'Restaurant not found.';
      return { reply: `Could not load menu: ${err}`, toolTrace, preview: null, clarifyingQuestion: false, state };
    }
    const rest = menuRes.data.restaurant as {
      restaurant_id: string;
      name: string;
      is_open: boolean;
      eta?: { total_eta_minutes?: number };
    };
    const items = (menuRes.data.items as Array<Record<string, unknown>>) ?? [];
    const safeItems = items.filter((i) => i.safe_for_user).slice(0, 6);
    state.lastRestaurantId = rest.restaurant_id;
    state.lastCandidates = safeItems.map((i) => ({
      dish_id: String(i.dish_id),
      dish_name: String(i.name),
      restaurant_id: rest.restaurant_id,
      restaurant_name: rest.name,
      price_inr: Number(i.price_inr),
      spice_level: String(i.spice_level),
      diet_type: String(i.diet_type),
      is_jain_friendly: Boolean(i.is_jain_friendly),
      eta_minutes: Number(rest.eta?.total_eta_minutes ?? 0),
    }));
    const list = safeItems
      .map((i, idx) => `${idx + 1}. **${i.name}** — ₹${i.price_inr} (${i.diet_type}, ${i.spice_level})`)
      .join('\n');
    return {
      reply: `**${rest.name}** (${rest.is_open ? 'Open' : 'Closed — cannot accept orders'})\nSafe dishes matching your profile:\n${list || '_No safe dishes available._'}`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  // 12. Default: Search restaurants with extracted constraints + enforced backend profile
  const searchArgs: Record<string, unknown> = {
    city: extractCity(userMessage) ?? profile.city,
    limit: 5,
  };
  const cuisine = extractCuisine(userMessage);
  if (cuisine) searchArgs.cuisine = cuisine;
  const dishQuery = extractDishQuery(userMessage);
  if (dishQuery) searchArgs.query = dishQuery;
  const maxBudget = extractBudget(userMessage);
  if (maxBudget !== undefined) searchArgs.max_budget = maxBudget;
  const maxEta = extractEta(userMessage);
  if (maxEta !== undefined) searchArgs.max_eta_minutes = maxEta;
  const minRating = extractRating(userMessage);
  if (minRating !== undefined) searchArgs.min_rating = minRating;
  const spice = extractSpice(userMessage);
  if (spice) searchArgs.spice_level = spice;
  if (/\bjain\b/i.test(lower)) searchArgs.jain_friendly = true;
  if (/\bveg\b|\bvegetarian\b/i.test(lower) && !/\bnon[\s-]?veg\b/i.test(lower)) {
    searchArgs.vegetarian = true;
  }

  const searchRes = await call('search_restaurants', searchArgs);
  if (searchRes.isError) {
    const err = (searchRes.data.error as { message?: string } | undefined)?.message ?? 'Search failed.';
    return { reply: `Search error: ${err}`, toolTrace, preview: null, clarifyingQuestion: false, state };
  }

  const rests = (searchRes.data.restaurants as Array<Record<string, unknown>>) ?? [];
  if (rests.length === 0) {
    const algNote = profile.allergens.length > 0 ? ` (allergen exclusions: ${profile.allergens.join(', ')})` : '';
    const extraHint = dishQuery ? ` No safe "${dishQuery}" matched your profile${algNote}.` : '';
    return {
      reply: `I couldn't find open restaurants in **${searchRes.data.city_used}** with dishes matching all your profile restrictions (${profile.diet}${profile.allergens.length ? `, no ${profile.allergens.join(', ')}` : ''}) and filters.${extraHint}\n\nTry raising your budget or ETA limit, or ask for another safe alternative.`,
      toolTrace,
      preview: null,
      clarifyingQuestion: false,
      state,
    };
  }

  const candidates: CandidateDish[] = [];
  const sections: string[] = [];

  for (const r of rests.slice(0, 3)) {
    const eta = r.eta as { total_eta_minutes: number; prep_time_minutes: number; travel_time_minutes: number };
    const dishes = (r.matching_dishes as Array<Record<string, unknown>>) ?? [];
    const topDish = dishes[0];
    if (topDish) {
      candidates.push({
        dish_id: String(topDish.dish_id),
        dish_name: String(topDish.name),
        restaurant_id: String(r.restaurant_id),
        restaurant_name: String(r.name),
        price_inr: Number(topDish.price_inr),
        spice_level: String(topDish.spice_level),
        diet_type: String(topDish.diet_type),
        is_jain_friendly: Boolean(topDish.is_jain_friendly),
        eta_minutes: eta.total_eta_minutes,
      });
    }
    const idx = candidates.length;
    sections.push(
      `${idx}. **${r.name}** (${r.rating}★ · ${r.area} · ETA ${eta.total_eta_minutes}m [${eta.prep_time_minutes}m prep + ${eta.travel_time_minutes}m travel])\n   Top safe pick: **${topDish?.name}** — **₹${topDish?.price_inr}** (${topDish?.diet_type}${topDish?.is_jain_friendly ? ', Jain' : ''}, ${topDish?.spice_level})`
    );
  }

  state.lastCandidates = candidates;
  state.lastRestaurantId = candidates[0]?.restaurant_id ?? null;

  return {
    reply: `Here are the best matches in **${searchRes.data.city_used}** for your **${profile.diet}** profile${profile.allergens.length ? ` (excluding ${profile.allergens.join(', ')})` : ''}:\n\n${sections.join('\n\n')}\n\nSay **"Add option 1"** (or pick by number/name) to add a dish to your cart — I'll always preview and ask before placing an order.`,
    toolTrace,
    preview: null,
    clarifyingQuestion: false,
    state,
  };
}
