import { Clock, PackageCheck } from 'lucide-react';
import type { OrderStatus, OrderView } from '../types';

const STAGES: OrderStatus[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
const LABELS: Record<OrderStatus, string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

export function OrderTracker({
  orders,
  busy,
  onCancel,
}: {
  orders: OrderView[];
  busy: boolean;
  onCancel: (orderId: string) => void;
}) {
  if (orders.length === 0) {
    return (
      <div className="side-body" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center', color: 'var(--text-muted)' }}>
        <PackageCheck size={36} strokeWidth={1.5} style={{ opacity: 0.45 }} />
        <div style={{ fontWeight: 700, color: 'var(--text)' }}>No orders yet</div>
        <div style={{ fontSize: '0.82rem', maxWidth: 240 }}>
          Confirmed orders appear here with live backend status updates every few seconds.
        </div>
      </div>
    );
  }

  return (
    <div className="side-body">
      {orders.map((order) => {
        const currentIdx = STAGES.indexOf(order.status);
        return (
          <div key={order.orderId} className="order-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>{order.restaurantName}</div>
                <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                  <code>{order.trackingRef}</code> · ₹{order.totalInr}
                </div>
              </div>
              <span
                className={`pill ${order.status === 'DELIVERED' ? 'veg' : order.status === 'CANCELLED' ? '' : 'primary'}`}
                style={order.status === 'CANCELLED' ? { background: 'var(--danger-soft)', color: 'var(--danger)' } : undefined}
              >
                {LABELS[order.status]}
              </span>
            </div>

            {order.status !== 'CANCELLED' && (
              <div className="stepper">
                {STAGES.map((st, idx) => (
                  <div
                    key={st}
                    className={`step-node ${idx < currentIdx ? 'done' : idx === currentIdx ? 'active' : ''}`}
                  >
                    <div className="step-circle" />
                    <span>{LABELS[st]}</span>
                  </div>
                ))}
              </div>
            )}

            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Clock size={13} /> {order.trackingMessage}
            </div>

            <div style={{ fontSize: '0.76rem' }}>
              {order.items.map((item, i) => (
                <div key={i} className="preview-row">
                  <span>{item.quantity}× {item.dishName}</span>
                  <span>₹{item.lineTotalInr}</span>
                </div>
              ))}
            </div>

            {order.cancellable && (
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={() => onCancel(order.orderId)}
                disabled={busy}
              >
                Cancel Order
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
