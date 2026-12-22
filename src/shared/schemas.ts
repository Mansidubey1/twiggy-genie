import { z } from 'zod';

export const DietTypeSchema = z.enum(['veg', 'jain', 'eggetarian', 'nonveg']);
export const SpiceLevelSchema = z.enum(['mild', 'medium', 'spicy', 'extra_spicy']);
export const OrderStatusSchema = z.enum([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);

// Required exact contract: POST /api/eval/token
export const EvalTokenRequestSchema = z.object({
  diet: DietTypeSchema,
  allergens: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  city: z.string().trim().min(2).max(80),
  budget: z.number().finite().min(0).max(100000),
});

export const SignupRequestSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(150),
  password: z.string().min(8).max(128),
  city: z.string().trim().min(2).max(80),
  diet: z.enum(['veg', 'jain', 'nonveg', 'eggetarian']).default('veg'),
  allergens: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  defaultBudgetInr: z.number().finite().min(0).max(100000).default(500),
  address: z
    .object({
      label: z.string().trim().min(1).max(40).default('Home'),
      line1: z.string().trim().min(3).max(200),
      line2: z.string().trim().max(200).optional(),
      state: z.string().trim().max(80).default(''),
      postalCode: z.string().trim().max(20).default(''),
    })
    .optional(),
});

export const LoginRequestSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
});

export const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  city: z.string().trim().min(2).max(80).optional(),
  diet: DietTypeSchema.optional(),
  allergens: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  defaultBudgetInr: z.number().finite().min(0).max(100000).optional(),
  defaultAddressId: z.string().trim().min(1).max(80).optional(),
});

export const CreateAddressSchema = z.object({
  label: z.string().trim().min(1).max(40).default('Home'),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).optional(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().max(80).default(''),
  postalCode: z.string().trim().max(20).default(''),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  isDefault: z.boolean().optional(),
});

// ---- Exact MCP Tool Input Schemas ----

export const SearchRestaurantsInputSchema = z.object({
  city: z.string().trim().min(1).max(80).optional().describe('City to search restaurants in (defaults to user profile city)'),
  cuisine: z.string().trim().min(1).max(80).optional().describe('Preferred cuisine, e.g. Hyderabadi, North Indian, South Indian, Chinese, Italian'),
  query: z.string().trim().min(1).max(120).optional().describe('Optional dish or restaurant name keyword'),
  vegetarian: z.boolean().optional().describe('Filter to vegetarian dishes (server still enforces stricter profile diet)'),
  jain_friendly: z.boolean().optional().describe('Filter to explicitly Jain-friendly dishes'),
  max_budget: z.number().finite().min(0).max(100000).optional().describe('Maximum dish/meal budget in INR'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5)'),
  max_eta_minutes: z.number().int().min(5).max(180).optional().describe('Maximum total delivery ETA in minutes'),
  spice_level: SpiceLevelSchema.optional().describe('Preferred spice level'),
  include_closed: z.boolean().optional().describe('Include closed restaurants for visibility only (still unorderable)'),
  limit: z.number().int().min(1).max(25).optional().default(10).describe('Maximum number of matching restaurants to return'),
});

export const GetMenuInputSchema = z.object({
  restaurant_id: z.string().trim().min(1).max(80).describe('Unique restaurant identifier'),
  only_safe: z.boolean().optional().default(false).describe('If true, return only dishes that satisfy user diet and allergen restrictions'),
});

export const AddToCartInputSchema = z.object({
  dish_id: z.string().trim().min(1).max(80).describe('Unique dish identifier'),
  quantity: z.number().int().min(1).max(25).default(1).describe('Quantity to add or set'),
  mode: z.enum(['add', 'set']).optional().default('add').describe('Whether to increment existing quantity or set it directly'),
  replace_cart: z.boolean().optional().default(false).describe('If true, clears previous restaurant cart when switching restaurants'),
});

export const ViewCartInputSchema = z.object({
  include_safety_details: z.boolean().optional().default(true).describe('Include detailed dietary and allergen checks'),
});

export const PreviewOrderInputSchema = z.object({
  delivery_address_id: z.string().trim().min(1).max(80).optional().describe('Optional address ID belonging to the user (defaults to default address)'),
  special_instructions: z.string().trim().max(300).optional().describe('Optional packing or delivery instructions'),
});

export const PlaceOrderInputSchema = z.object({
  confirmation_id: z.string().trim().min(10).max(200).describe('Opaque single-use confirmation ID returned by preview_order'),
  high_value_confirmed: z.boolean().optional().default(false).describe('Must be true if total exceeds INR 2,000 and user gave a second explicit confirmation'),
});

export const TrackOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(80).describe('Order identifier belonging to the authenticated user'),
});

export const CancelOrderInputSchema = z.object({
  order_id: z.string().trim().min(1).max(80).describe('Order identifier belonging to the authenticated user'),
  reason: z.string().trim().max(300).optional().describe('Optional cancellation reason'),
});

// ---- REST Helper Schemas ----
export const UpdateCartItemSchema = z.object({
  quantity: z.number().int().min(0).max(25),
});

export const AgentChatRequestSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  sessionId: z.string().trim().min(1).max(100).optional(),
  confirmAction: z
    .object({
      confirmationId: z.string().trim().min(10).max(200),
      highValueConfirmed: z.boolean().optional(),
    })
    .optional(),
});

// ---- Exact MCP Tool Output Schemas ----

export const EtaOutputSchema = z.object({
  prep_time_minutes: z.number(),
  travel_time_minutes: z.number(),
  total_eta_minutes: z.number(),
  distance_km: z.number(),
  model: z.enum(['haversine', 'city_fallback']),
  assumptions: z.string(),
});

export const SearchRestaurantsOutputSchema = z.object({
  city_used: z.string(),
  applied_profile_constraints: z.object({
    diet: DietTypeSchema,
    allergens: z.array(z.string()),
    default_budget_inr: z.number(),
    effective_budget_inr: z.number(),
  }),
  untrusted_content_notice: z.string(),
  total_matching_restaurants: z.number(),
  restaurants: z.array(
    z.object({
      restaurant_id: z.string(),
      name: z.string(),
      untrusted_description: z.string(),
      cuisine: z.string(),
      city: z.string(),
      area: z.string(),
      rating: z.number(),
      is_open: z.boolean(),
      is_pure_veg: z.boolean(),
      has_jain_options: z.boolean(),
      eta: EtaOutputSchema,
      match_reasons: z.array(z.string()),
      matching_dishes: z.array(
        z.object({
          dish_id: z.string(),
          name: z.string(),
          price_inr: z.number(),
          diet_type: z.enum(['veg', 'eggetarian', 'nonveg']),
          is_jain_friendly: z.boolean(),
          spice_level: SpiceLevelSchema,
          allergens: z.array(z.string()).nullable(),
          allergens_verified: z.boolean(),
          prep_time_minutes: z.number(),
          travel_time_minutes: z.number(),
          total_eta_minutes: z.number(),
          rating: z.number(),
          is_available: z.boolean(),
        })
      ),
    })
  ),
  excluded_summary: z.record(z.string(), z.number()),
});

export const GetMenuOutputSchema = z.object({
  restaurant: z.object({
    restaurant_id: z.string(),
    name: z.string(),
    untrusted_description: z.string(),
    cuisine: z.string(),
    city: z.string(),
    area: z.string(),
    rating: z.number(),
    is_open: z.boolean(),
    opens_at: z.string(),
    closes_at: z.string(),
    eta: EtaOutputSchema,
  }),
  untrusted_content_notice: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string(),
      name: z.string(),
      untrusted_description: z.string(),
      category: z.string(),
      cuisine: z.string(),
      price_inr: z.number(),
      diet_type: z.enum(['veg', 'eggetarian', 'nonveg']),
      is_jain_friendly: z.boolean(),
      spice_level: SpiceLevelSchema,
      allergens: z.array(z.string()).nullable(),
      allergens_verified: z.boolean(),
      prep_time_minutes: z.number(),
      rating: z.number(),
      is_available: z.boolean(),
      safe_for_user: z.boolean(),
      safety_notes: z.array(z.string()),
    })
  ),
});

export const CartItemOutputSchema = z.object({
  cart_item_id: z.string(),
  dish_id: z.string(),
  dish_name: z.string(),
  quantity: z.number(),
  unit_price_inr: z.number(),
  line_total_inr: z.number(),
  diet_type: z.enum(['veg', 'eggetarian', 'nonveg']),
  is_jain_friendly: z.boolean(),
  spice_level: SpiceLevelSchema,
  allergens: z.array(z.string()).nullable(),
  allergens_verified: z.boolean(),
  is_available: z.boolean(),
  safety_issues: z.array(z.object({ code: z.string(), message: z.string() })),
});

export const ViewCartOutputSchema = z.object({
  cart_id: z.string(),
  cart_version: z.number(),
  restaurant: z
    .object({
      restaurant_id: z.string(),
      name: z.string(),
      city: z.string(),
      is_open: z.boolean(),
    })
    .nullable(),
  items: z.array(CartItemOutputSchema),
  subtotal_inr: z.number(),
  delivery_fee_inr: z.number(),
  tax_inr: z.number(),
  total_inr: z.number(),
  budget_limit_inr: z.number(),
  exceeds_budget: z.boolean(),
  requires_high_value_confirmation: z.boolean(),
  delivery_address: z
    .object({
      id: z.string(),
      label: z.string(),
      line1: z.string(),
      city: z.string(),
    })
    .nullable(),
  eta: EtaOutputSchema.nullable(),
  warnings: z.array(z.string()),
  violations: z.array(z.object({ code: z.string(), message: z.string() })),
});

export const AddToCartOutputSchema = z.object({
  cart_id: z.string(),
  cart_version: z.number(),
  added_item: CartItemOutputSchema,
  subtotal_inr: z.number(),
  delivery_fee_inr: z.number(),
  tax_inr: z.number(),
  total_inr: z.number(),
  validation_outcome: z.literal('ACCEPTED'),
  warnings: z.array(z.string()),
});

export const PreviewOrderOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  cart: ViewCartOutputSchema,
  total: z.number(),
  delivery_eta_minutes: z.number(),
  eta_breakdown: EtaOutputSchema,
  delivery_address: z.object({
    id: z.string(),
    label: z.string(),
    line1: z.string(),
    city: z.string(),
  }),
  special_instructions: z.string().nullable(),
  warnings: z.array(z.string()),
  requires_user_confirmation: z.literal(true),
  requires_high_value_confirmation: z.boolean(),
  high_value_message: z.string().nullable(),
});

export const PlaceOrderOutputSchema = z.object({
  order_id: z.string(),
  tracking_ref: z.string(),
  status: OrderStatusSchema,
  restaurant_name: z.string(),
  items: z.array(
    z.object({
      dish_id: z.string().nullable(),
      dish_name: z.string(),
      quantity: z.number(),
      unit_price_inr: z.number(),
      line_total_inr: z.number(),
    })
  ),
  final_total_inr: z.number(),
  delivery_eta_minutes: z.number(),
  placed_at: z.string(),
});

export const TrackOrderOutputSchema = z.object({
  order_id: z.string(),
  tracking_ref: z.string(),
  restaurant_name: z.string(),
  status: OrderStatusSchema,
  status_history: z.array(
    z.object({
      from_status: OrderStatusSchema.nullable(),
      to_status: OrderStatusSchema,
      created_at: z.string(),
      message: z.string(),
    })
  ),
  eta_minutes: z.number(),
  total_inr: z.number(),
  cancellable: z.boolean(),
  tracking_message: z.string(),
});

export const CancelOrderOutputSchema = z.object({
  order_id: z.string(),
  cancelled: z.boolean(),
  status: OrderStatusSchema,
  explanation: z.string(),
});
