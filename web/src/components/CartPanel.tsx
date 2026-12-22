import { AlertTriangle, ShieldAlert, ShoppingBag, Trash2 } from 'lucide-react';
import type { CartView } from '../types';

export function CartPanel({
  cart,
  busy,
  onUpdateQty,
  onRemove,
  onClear,
  onPreview,
}: {
  cart: CartView | null;
  busy: boolean;
  onUpdateQty: (itemId: string, quantity: number) => void;
  onRemove: (itemId: string) => void;
  onClear: () => void;
  onPreview: () => void;
}) {
  if (!cart || cart.items.length === 0) {
    return (
      <div className="side-body" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', color: 'var(--text-muted)' }}>
        <ShoppingBag size={36} strokeWidth={1.5} style={{ opacity: 0.45 }} />
        <div style={{ fontWeight: 700, color: 'var(--text)' }}>Your cart is empty</div>
        <div style={{ fontSize: '0.82rem', maxWidth: 240 }}>
          Ask Genie to find dishes matching your diet, allergens, ETA, and budget.
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="side-body">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{cart.restaurantName}</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {cart.restaurantCity} · {cart.restaurantIsOpen ? 'Open' : 'Closed'} · v{cart.version}
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClear} disabled={busy}>
            Clear
          </button>
        </div>

        {cart.violations.length > 0 && (
          <div className="error-banner" style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
            <ShieldAlert size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>{cart.violations.map((v) => v.message).join(' ')}</div>
          </div>
        )}

        {cart.warnings.map((w, idx) => (
          <div key={idx} className="warning-banner" style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}>
            <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>{w}</div>
          </div>
        ))}

        {cart.items.map((item) => (
          <div key={item.id} className="cart-item">
            <div className="cart-item-top">
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.88rem' }}>{item.dishName}</div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  ₹{item.unitPriceInr} · {item.dietType}
                  {item.isJainFriendly ? ' · Jain' : ''} · {item.spiceLevel}
                </div>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>₹{item.lineTotalInr}</div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div className="qty-box">
                <button type="button" onClick={() => onUpdateQty(item.id, item.quantity - 1)} disabled={busy}>−</button>
                <span>{item.quantity}</span>
                <button type="button" onClick={() => onUpdateQty(item.id, item.quantity + 1)} disabled={busy}>+</button>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => onRemove(item.id)} disabled={busy}>
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="cart-footer">
        <div className="preview-row"><span>Subtotal</span><span>₹{cart.subtotalInr}</span></div>
        <div className="preview-row"><span>Delivery Fee</span><span>{cart.deliveryFeeInr === 0 ? 'FREE' : `₹${cart.deliveryFeeInr}`}</span></div>
        <div className="preview-row"><span>Taxes (5% GST)</span><span>₹{cart.taxInr}</span></div>
        <div className="preview-row preview-total"><span>Total</span><span>₹{cart.totalInr}</span></div>
        {cart.eta && (
          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
            Est. ETA: <strong>{cart.eta.totalEtaMinutes} min</strong> ({cart.eta.prepTimeMinutes}m prep + {cart.eta.travelTimeMinutes}m travel)
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary"
          style={{ width: '100%', padding: '11px' }}
          onClick={onPreview}
          disabled={busy || cart.violations.length > 0}
        >
          Preview Order & Confirm
        </button>
      </div>
    </>
  );
}
