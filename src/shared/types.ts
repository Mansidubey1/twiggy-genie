export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type DishDietType = 'veg' | 'eggetarian' | 'nonveg';
export type SpiceLevel = 'mild' | 'medium' | 'spicy' | 'extra_spicy';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface AddressRecord {
  id: string;
  userId: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UserProfile {
  userId: string;
  name: string;
  email: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudgetPaise: number;
  defaultAddressId: string | null;
  addresses: AddressRecord[];
  isEvalUser: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuthUserContext {
  userId: string;
  tokenId: string;
  profile: UserProfile;
}

export interface RestaurantRecord {
  id: string;
  name: string;
  description: string;
  cuisine: string;
  cuisines: string[];
  city: string;
  area: string;
  address: string;
  latitude: number;
  longitude: number;
  rating: number;
  reviewCount: number;
  isOpen: boolean;
  opensAt: string;
  closesAt: string;
  basePrepMinutes: number;
  costForTwoPaise: number | null;
  priceBand: number | null;
  isPureVeg: boolean;
  hasJainOptions: boolean;
}

export interface DishRecord {
  id: string;
  restaurantId: string;
  name: string;
  description: string;
  cuisine: string;
  category: string;
  dietType: DishDietType;
  isJainFriendly: boolean;
  spiceLevel: SpiceLevel;
  allergens: string[] | null;
  allergensVerified: boolean;
  pricePaise: number;
  prepTimeMinutes: number;
  rating: number;
  isAvailable: boolean;
}

export interface EtaBreakdown {
  prepTimeMinutes: number;
  travelTimeMinutes: number;
  totalEtaMinutes: number;
  distanceKm: number;
  model: 'haversine' | 'city_fallback';
  assumptions: string;
}

export interface PolicyViolation {
  code:
    | 'DIET_VIOLATION'
    | 'JAIN_VIOLATION'
    | 'ALLERGEN_VIOLATION'
    | 'ALLERGEN_UNVERIFIED'
    | 'RESTAURANT_CLOSED'
    | 'DISH_UNAVAILABLE'
    | 'BUDGET_EXCEEDED'
    | 'CITY_MISMATCH'
    | 'CART_EMPTY'
    | 'CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_INVALID'
    | 'CONFIRMATION_EXPIRED'
    | 'CONFIRMATION_REPLAYED'
    | 'CONFIRMATION_STALE'
    | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    | 'ORDER_NOT_CANCELLABLE';
  message: string;
  details?: Record<string, unknown>;
}

export interface CartItemView {
  id: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPricePaise: number;
  unitPriceInr: number;
  lineTotalPaise: number;
  lineTotalInr: number;
  dietType: DishDietType;
  isJainFriendly: boolean;
  spiceLevel: SpiceLevel;
  allergens: string[] | null;
  allergensVerified: boolean;
  prepTimeMinutes: number;
  isAvailable: boolean;
  safetyIssues: PolicyViolation[];
}

export interface CartView {
  id: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantCity: string | null;
  restaurantIsOpen: boolean | null;
  version: number;
  items: CartItemView[];
  subtotalPaise: number;
  subtotalInr: number;
  deliveryFeePaise: number;
  deliveryFeeInr: number;
  taxPaise: number;
  taxInr: number;
  totalPaise: number;
  totalInr: number;
  deliveryAddress: AddressRecord | null;
  eta: EtaBreakdown | null;
  warnings: string[];
  violations: PolicyViolation[];
  budgetLimitInr: number;
  exceedsBudget: boolean;
  requiresHighValueConfirmation: boolean;
}

export interface OrderPreviewResult {
  confirmationId: string;
  expiresAt: string;
  cart: CartView;
  total: number;
  totalPaise: number;
  deliveryEtaMinutes: number;
  etaBreakdown: EtaBreakdown;
  deliveryAddress: AddressRecord;
  specialInstructions: string | null;
  warnings: string[];
  requiresUserConfirmation: true;
  requiresHighValueConfirmation: boolean;
  highValueMessage: string | null;
}

export interface OrderStatusEvent {
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  createdAt: string;
  message: string;
}

export interface OrderItemSnapshot {
  dishId: string | null;
  dishName: string;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
  dietType: DishDietType;
  isJainFriendly: boolean;
  allergens: string[];
}

export interface OrderView {
  orderId: string;
  trackingRef: string;
  restaurantId: string;
  restaurantName: string;
  status: OrderStatus;
  subtotalInr: number;
  deliveryFeeInr: number;
  taxInr: number;
  totalInr: number;
  etaMinutes: number;
  deliveryAddress: {
    label: string;
    line1: string;
    line2: string | null;
    city: string;
    state: string;
    postalCode: string;
  };
  specialInstructions: string | null;
  items: OrderItemSnapshot[];
  statusHistory: OrderStatusEvent[];
  cancellable: boolean;
  placedAt: string;
  updatedAt: string;
  trackingMessage: string;
}

export interface ToolTraceEntry {
  id: string;
  toolName: string;
  label: string;
  status: 'running' | 'completed' | 'error';
  argsSummary: Record<string, unknown>;
  resultSummary?: string;
  durationMs?: number;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  toolTrace?: ToolTraceEntry[];
  preview?: OrderPreviewResult | null;
  clarifyingQuestion?: boolean;
}
