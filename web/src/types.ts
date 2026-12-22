export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface AddressRecord {
  id: string;
  label: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string;
  postalCode: string;
  isDefault: boolean;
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
}

export interface EtaBreakdown {
  prepTimeMinutes: number;
  travelTimeMinutes: number;
  totalEtaMinutes: number;
  distanceKm: number;
  model: 'haversine' | 'city_fallback';
  assumptions: string;
}

export interface CartItem {
  id: string;
  dishId: string;
  dishName: string;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
  dietType: 'veg' | 'eggetarian' | 'nonveg';
  isJainFriendly: boolean;
  spiceLevel: string;
  allergens: string[] | null;
  allergensVerified: boolean;
  isAvailable: boolean;
  safetyIssues: Array<{ code: string; message: string }>;
}

export interface CartView {
  id: string;
  restaurantId: string | null;
  restaurantName: string | null;
  restaurantCity: string | null;
  restaurantIsOpen: boolean | null;
  version: number;
  items: CartItem[];
  subtotalInr: number;
  deliveryFeeInr: number;
  taxInr: number;
  totalInr: number;
  deliveryAddress: AddressRecord | null;
  eta: EtaBreakdown | null;
  warnings: string[];
  violations: Array<{ code: string; message: string }>;
  budgetLimitInr: number;
  exceedsBudget: boolean;
  requiresHighValueConfirmation: boolean;
}

export interface OrderPreview {
  confirmationId: string;
  expiresAt: string;
  cart: CartView;
  total: number;
  deliveryEtaMinutes: number;
  etaBreakdown: EtaBreakdown;
  deliveryAddress: AddressRecord;
  warnings: string[];
  requiresUserConfirmation: true;
  requiresHighValueConfirmation: boolean;
  highValueMessage: string | null;
}

export interface OrderView {
  orderId: string;
  trackingRef: string;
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
    city: string;
  };
  items: Array<{
    dishId: string | null;
    dishName: string;
    quantity: number;
    unitPriceInr: number;
    lineTotalInr: number;
  }>;
  statusHistory: Array<{
    fromStatus: OrderStatus | null;
    toStatus: OrderStatus;
    createdAt: string;
    message: string;
  }>;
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
  preview?: OrderPreview | null;
}
