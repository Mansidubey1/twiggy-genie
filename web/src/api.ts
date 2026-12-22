import type {
  CartView,
  ChatMessage,
  DietType,
  OrderPreview,
  OrderView,
  ToolTraceEntry,
  UserProfile,
} from './types';

const TOKEN_KEY = 'twiggy_genie_token';
const SESSION_KEY = 'twiggy_genie_session';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function getStoredSessionId(): string | null {
  return localStorage.getItem(SESSION_KEY);
}

export function setStoredSessionId(sessionId: string | null): void {
  if (sessionId) localStorage.setItem(SESSION_KEY, sessionId);
  else localStorage.removeItem(SESSION_KEY);
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = (data as { error?: { message?: string } })?.error?.message || `Request failed (${res.status})`;
    throw new Error(err);
  }
  return data as T;
}

export async function signup(payload: {
  name: string;
  email: string;
  password: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudgetInr: number;
  address?: { label: string; line1: string };
}): Promise<{ token: string; profile: UserProfile }> {
  return apiFetch('/api/auth/signup', { method: 'POST', body: JSON.stringify(payload) });
}

export async function login(email: string, password: string): Promise<{ token: string; profile: UserProfile }> {
  return apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
}

export async function logout(): Promise<void> {
  try {
    await apiFetch('/api/auth/logout', { method: 'POST' });
  } finally {
    setStoredToken(null);
    setStoredSessionId(null);
  }
}

export async function fetchMe(): Promise<UserProfile> {
  return apiFetch('/api/me');
}

export async function updateMe(updates: Partial<{
  name: string;
  city: string;
  diet: DietType;
  allergens: string[];
  defaultBudgetInr: number;
}>): Promise<UserProfile> {
  return apiFetch('/api/me', { method: 'PATCH', body: JSON.stringify(updates) });
}

export async function addAddress(payload: {
  label: string;
  line1: string;
  city: string;
  isDefault?: boolean;
}): Promise<unknown> {
  return apiFetch('/api/me/addresses', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchCart(): Promise<CartView> {
  return apiFetch('/api/cart');
}

export async function updateCartQty(itemId: string, quantity: number): Promise<CartView> {
  return apiFetch(`/api/cart/items/${itemId}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity }),
  });
}

export async function removeCartItem(itemId: string): Promise<CartView> {
  return apiFetch(`/api/cart/items/${itemId}`, { method: 'DELETE' });
}

export async function clearCartApi(): Promise<CartView> {
  return apiFetch('/api/cart', { method: 'DELETE' });
}

export async function previewOrderApi(): Promise<OrderPreview> {
  return apiFetch('/api/orders/preview', { method: 'POST', body: JSON.stringify({}) });
}

export async function fetchOrders(): Promise<OrderView[]> {
  return apiFetch('/api/orders');
}

export async function cancelOrderApi(orderId: string, reason?: string): Promise<{
  orderId: string;
  cancelled: boolean;
  status: string;
  explanation: string;
}> {
  return apiFetch(`/api/orders/${orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function fetchAgentSession(sessionId?: string): Promise<{
  sessionId: string;
  messages: ChatMessage[];
}> {
  const qs = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : '';
  return apiFetch(`/api/agent/session${qs}`);
}

export interface StreamHandlers {
  onSession: (sessionId: string) => void;
  onTrace: (entry: ToolTraceEntry) => void;
  onToken: (delta: string) => void;
  onPreview: (preview: OrderPreview) => void;
  onCartUpdated: () => void;
  onOrderCreated: (orderId: string) => void;
  onDone: (message: ChatMessage) => void;
  onError: (msg: string) => void;
}

export async function streamAgentChat(
  payload: {
    message: string;
    sessionId?: string;
    confirmAction?: { confirmationId: string; highValueConfirmed?: boolean };
  },
  handlers: StreamHandlers
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch('/api/agent/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    handlers.onError(data?.error?.message || `Chat error (${res.status})`);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() ?? '';

    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const ev = JSON.parse(jsonStr);
        if (ev.type === 'session') handlers.onSession(ev.sessionId);
        else if (ev.type === 'trace') handlers.onTrace(ev.entry);
        else if (ev.type === 'token') handlers.onToken(ev.delta);
        else if (ev.type === 'preview') handlers.onPreview(ev.preview);
        else if (ev.type === 'cart_updated') handlers.onCartUpdated();
        else if (ev.type === 'order_created') handlers.onOrderCreated(ev.orderId);
        else if (ev.type === 'done') handlers.onDone(ev.message);
        else if (ev.type === 'error') handlers.onError(ev.message);
      } catch {
        // Ignore malformed SSE chunk
      }
    }
  }
}
