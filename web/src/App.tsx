import { LogOut, MapPin, PackageCheck, ShoppingBag, Sparkles, UserCog } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  cancelOrderApi,
  clearCartApi,
  fetchAgentSession,
  fetchCart,
  fetchMe,
  fetchOrders,
  getStoredSessionId,
  getStoredToken,
  logout,
  previewOrderApi,
  removeCartItem,
  setStoredSessionId,
  streamAgentChat,
  updateCartQty,
} from './api';
import { AuthModal } from './components/AuthModal';
import { CartPanel } from './components/CartPanel';
import { ChatPanel } from './components/ChatPanel';
import { OrderTracker } from './components/OrderTracker';
import { ProfileDrawer } from './components/ProfileDrawer';
import type {
  CartView,
  ChatMessage,
  OrderPreview,
  OrderView,
  ToolTraceEntry,
  UserProfile,
} from './types';

export default function App() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [showProfile, setShowProfile] = useState(false);
  const [sideTab, setSideTab] = useState<'cart' | 'orders'>('cart');

  const [sessionId, setSessionId] = useState<string | undefined>(getStoredSessionId() ?? undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streamingText, setStreamingText] = useState('');
  const [activeTrace, setActiveTrace] = useState<ToolTraceEntry[]>([]);
  const [pendingPreview, setPendingPreview] = useState<OrderPreview | null>(null);
  const [sending, setSending] = useState(false);

  const [cart, setCart] = useState<CartView | null>(null);
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [busyCart, setBusyCart] = useState(false);

  const refreshData = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([fetchCart(), fetchOrders()]);
      setCart(c);
      setOrders(o);
    } catch {
      // Ignore transient errors during refresh
    }
  }, []);

  const loadWorkspace = useCallback(async (userProfile: UserProfile) => {
    setProfile(userProfile);
    const storedSess = getStoredSessionId() ?? undefined;
    try {
      const sess = await fetchAgentSession(storedSess);
      setSessionId(sess.sessionId);
      setStoredSessionId(sess.sessionId);
      setMessages(sess.messages);
    } catch {
      // Start fresh session if unavailable
    }
    await refreshData();
  }, [refreshData]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthChecked(true);
      return;
    }
    fetchMe()
      .then((p) => loadWorkspace(p))
      .catch(() => logout())
      .finally(() => setAuthChecked(true));
  }, [loadWorkspace]);

  // Poll active orders every 5s so backend lifecycle simulator transitions update live
  useEffect(() => {
    if (!profile) return;
    const hasActive = orders.some(
      (o) => !['DELIVERED', 'CANCELLED'].includes(o.status)
    );
    if (!hasActive) return;
    const timer = setInterval(() => {
      fetchOrders().then(setOrders).catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [profile, orders]);

  const handleSend = async (text: string) => {
    if (!profile) return;
    setSending(true);
    setStreamingText('');
    setActiveTrace([]);

    const tempUserMsg: ChatMessage = {
      id: `local_${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, tempUserMsg]);

    await streamAgentChat(
      { message: text, sessionId },
      {
        onSession: (id) => {
          setSessionId(id);
          setStoredSessionId(id);
        },
        onTrace: (entry) => {
          setActiveTrace((prev) => {
            const idx = prev.findIndex((t) => t.id === entry.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = entry;
              return next;
            }
            return [...prev, entry];
          });
        },
        onToken: (delta) => setStreamingText((prev) => prev + delta),
        onPreview: (p) => setPendingPreview(p),
        onCartUpdated: () => {
          void fetchCart().then(setCart);
        },
        onOrderCreated: () => {
          setPendingPreview(null);
          setSideTab('orders');
          void refreshData();
        },
        onDone: (assistantMsg) => {
          setMessages((prev) => [...prev, assistantMsg]);
          setStreamingText('');
          setActiveTrace([]);
          setSending(false);
        },
        onError: (msg) => {
          setMessages((prev) => [
            ...prev,
            {
              id: `err_${Date.now()}`,
              role: 'assistant',
              content: `Error: ${msg}`,
              timestamp: new Date().toISOString(),
            },
          ]);
          setStreamingText('');
          setActiveTrace([]);
          setSending(false);
        },
      }
    );
  };

  const handleConfirmPreview = async (preview: OrderPreview, highValueConfirmed: boolean) => {
    setSending(true);
    setStreamingText('');
    setActiveTrace([]);

    await streamAgentChat(
      {
        message: 'Confirmed order from preview card',
        sessionId,
        confirmAction: {
          confirmationId: preview.confirmationId,
          highValueConfirmed,
        },
      },
      {
        onSession: (id) => {
          setSessionId(id);
          setStoredSessionId(id);
        },
        onTrace: (entry) => {
          setActiveTrace((prev) => {
            const idx = prev.findIndex((t) => t.id === entry.id);
            if (idx >= 0) {
              const next = [...prev];
              next[idx] = entry;
              return next;
            }
            return [...prev, entry];
          });
        },
        onToken: (delta) => setStreamingText((prev) => prev + delta),
        onPreview: (p) => setPendingPreview(p),
        onCartUpdated: () => void fetchCart().then(setCart),
        onOrderCreated: () => {
          setPendingPreview(null);
          setSideTab('orders');
          void refreshData();
        },
        onDone: (assistantMsg) => {
          setMessages((prev) => [...prev, assistantMsg]);
          setStreamingText('');
          setActiveTrace([]);
          setSending(false);
        },
        onError: (msg) => {
          setStreamingText('');
          setActiveTrace([]);
          setSending(false);
          alert(msg);
        },
      }
    );
  };

  const handleCartPreviewClick = async () => {
    setBusyCart(true);
    try {
      const p = await previewOrderApi();
      setPendingPreview(p);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setBusyCart(false);
    }
  };

  const handleUpdateQty = async (itemId: string, qty: number) => {
    setBusyCart(true);
    try {
      const next = await updateCartQty(itemId, qty);
      setCart(next);
      setPendingPreview(null); // Cart mutation invalidates preview
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not update item');
    } finally {
      setBusyCart(false);
    }
  };

  const handleRemoveItem = async (itemId: string) => {
    setBusyCart(true);
    try {
      const next = await removeCartItem(itemId);
      setCart(next);
      setPendingPreview(null);
    } finally {
      setBusyCart(false);
    }
  };

  const handleClearCart = async () => {
    setBusyCart(true);
    try {
      const next = await clearCartApi();
      setCart(next);
      setPendingPreview(null);
    } finally {
      setBusyCart(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    setBusyCart(true);
    try {
      const res = await cancelOrderApi(orderId, 'Cancelled by user');
      if (!res.cancelled) alert(res.explanation);
      setOrders(await fetchOrders());
    } finally {
      setBusyCart(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setProfile(null);
    setMessages([]);
    setCart(null);
    setOrders([]);
    setPendingPreview(null);
  };

  if (!authChecked) {
    return (
      <div style={{ height: '100vh', display: 'grid', placeItems: 'center', color: 'var(--text-muted)' }}>
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!profile) {
    return <AuthModal onAuthenticated={(p) => void loadWorkspace(p)} />;
  }

  const cartCount = cart?.items.reduce((sum, i) => sum + i.quantity, 0) ?? 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={20} />
          </div>
          <div>
            <div className="brand-title">Twiggy Genie</div>
            <div className="brand-sub">Remote MCP Food Ordering</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span className="pill">
            <MapPin size={13} /> {profile.city}
          </span>
          <span className="pill veg">{profile.diet.toUpperCase()}</span>
          {profile.allergens.length > 0 && (
            <span className="pill primary">No: {profile.allergens.join(', ')}</span>
          )}
          <span className="pill">Budget ₹{Math.round(profile.defaultBudgetPaise / 100)}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowProfile(true)}>
            <UserCog size={14} /> Profile
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={handleLogout} title="Log out">
            <LogOut size={15} />
          </button>
        </div>
      </header>

      <main className="workspace">
        <ChatPanel
          profile={profile}
          messages={messages}
          streamingText={streamingText}
          activeTrace={activeTrace}
          pendingPreview={pendingPreview}
          sending={sending}
          onSend={(t) => void handleSend(t)}
          onConfirmPreview={(p, hv) => void handleConfirmPreview(p, hv)}
          onCancelPreview={() => setPendingPreview(null)}
        />

        <aside className="panel">
          <div className="side-tabs">
            <button
              type="button"
              className={`side-tab ${sideTab === 'cart' ? 'active' : ''}`}
              onClick={() => setSideTab('cart')}
            >
              <ShoppingBag size={15} /> Cart ({cartCount})
            </button>
            <button
              type="button"
              className={`side-tab ${sideTab === 'orders' ? 'active' : ''}`}
              onClick={() => setSideTab('orders')}
            >
              <PackageCheck size={15} /> Orders ({orders.length})
            </button>
          </div>

          {sideTab === 'cart' ? (
            <CartPanel
              cart={cart}
              busy={busyCart}
              onUpdateQty={(id, qty) => void handleUpdateQty(id, qty)}
              onRemove={(id) => void handleRemoveItem(id)}
              onClear={() => void handleClearCart()}
              onPreview={() => void handleCartPreviewClick()}
            />
          ) : (
            <OrderTracker
              orders={orders}
              busy={busyCart}
              onCancel={(id) => void handleCancelOrder(id)}
            />
          )}
        </aside>
      </main>

      {showProfile && (
        <ProfileDrawer
          profile={profile}
          onClose={() => setShowProfile(false)}
          onUpdated={(p) => {
            setProfile(p);
            setPendingPreview(null);
            void refreshData();
          }}
        />
      )}
    </div>
  );
}
