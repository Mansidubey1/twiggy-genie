import { CheckCircle2, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ChatMessage, OrderPreview, ToolTraceEntry, UserProfile } from '../types';
import { ToolTrace } from './ToolTrace';

/** Safe inline formatter for **bold** and `code` without dangerouslySetInnerHTML. */
function renderMessageContent(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          style={{
            background: 'rgba(28, 23, 20, 0.08)',
            padding: '1px 5px',
            borderRadius: 5,
            fontSize: '0.84em',
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

const QUICK_PROMPTS = [
  'Find something spicy under ₹300 that arrives in 30 minutes',
  'Show me Jain-friendly dishes under ₹350',
  'Find rated 4+ restaurants in my city',
  'Show my cart',
];

export function ChatPanel({
  profile,
  messages,
  streamingText,
  activeTrace,
  pendingPreview,
  sending,
  onSend,
  onConfirmPreview,
  onCancelPreview,
}: {
  profile: UserProfile;
  messages: ChatMessage[];
  streamingText: string;
  activeTrace: ToolTraceEntry[];
  pendingPreview: OrderPreview | null;
  sending: boolean;
  onSend: (text: string) => void;
  onConfirmPreview: (preview: OrderPreview, highValueStep: boolean) => void;
  onCancelPreview: () => void;
}) {
  const [input, setInput] = useState('');
  const [hvAcknowledgedId, setHvAcknowledgedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingText, activeTrace, pendingPreview]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || sending) return;
    setInput('');
    onSend(trimmed);
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-title">
          <Sparkles size={18} color="var(--primary)" />
          Genie AI Assistant
        </div>
        <span className="pill veg">
          <ShieldCheck size={13} />
          MCP-Protected · {profile.diet.toUpperCase()}
        </span>
      </div>

      <div className="messages-scroll">
        {messages.length === 0 && !streamingText && (
          <div className="empty-hero">
            <div className="brand-mark" style={{ width: 52, height: 52, margin: '0 auto' }}>
              <Sparkles size={26} />
            </div>
            <h2>What are you craving, {profile.name.split(' ')[0]}?</h2>
            <p>
              Every request runs through Twiggy&apos;s remote <code>/mcp</code> server. Your{' '}
              <strong>{profile.diet}</strong> diet
              {profile.allergens.length > 0 && (
                <> and <strong>{profile.allergens.join(', ')}</strong> exclusions</>
              )}{' '}
              are enforced on the backend — and I always preview before placing an order.
            </p>
            <div className="quick-prompts">
              {QUICK_PROMPTS.map((q) => (
                <button key={q} type="button" className="chip" onClick={() => onSend(q)}>
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`msg-row ${msg.role}`}>
            {msg.role === 'assistant' && msg.toolTrace && msg.toolTrace.length > 0 && (
              <ToolTrace entries={msg.toolTrace} />
            )}
            <div className="msg-bubble">{renderMessageContent(msg.content)}</div>
          </div>
        ))}

        {(activeTrace.length > 0 || streamingText) && (
          <div className="msg-row assistant">
            {activeTrace.length > 0 && <ToolTrace entries={activeTrace} />}
            {streamingText && <div className="msg-bubble">{renderMessageContent(streamingText)}</div>}
          </div>
        )}

        {pendingPreview && (
          <div className="msg-row assistant" style={{ maxWidth: '94%', width: '100%' }}>
            <div className={`preview-card ${pendingPreview.requiresHighValueConfirmation ? 'high-value' : ''}`}>
              <div className="preview-header">
                <span>Order Preview · {pendingPreview.cart.restaurantName}</span>
                <span className="pill primary">ETA {pendingPreview.deliveryEtaMinutes} min</span>
              </div>

              {pendingPreview.cart.items.map((item) => (
                <div key={item.id} className="preview-row">
                  <span>{item.quantity}× {item.dishName}</span>
                  <span>₹{item.lineTotalInr}</span>
                </div>
              ))}
              <div className="preview-row" style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                <span>Delivery to {pendingPreview.deliveryAddress.label}</span>
                <span>{pendingPreview.deliveryAddress.line1}</span>
              </div>
              <div className="preview-row preview-total">
                <span>Grand Total (incl. fee & GST)</span>
                <span>₹{pendingPreview.total}</span>
              </div>

              {pendingPreview.requiresHighValueConfirmation && (
                <div className="warning-banner" style={{ marginTop: 8 }}>
                  <strong>High-value confirmation required (above ₹2,000):</strong>{' '}
                  {hvAcknowledgedId === pendingPreview.confirmationId
                    ? 'Click below to give your SECOND explicit confirmation and place this order.'
                    : 'Click once to acknowledge ₹' + pendingPreview.total + ', then confirm again.'}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={sending}
                  onClick={() => {
                    if (
                      pendingPreview.requiresHighValueConfirmation &&
                      hvAcknowledgedId !== pendingPreview.confirmationId
                    ) {
                      setHvAcknowledgedId(pendingPreview.confirmationId);
                      return;
                    }
                    onConfirmPreview(
                      pendingPreview,
                      pendingPreview.requiresHighValueConfirmation
                    );
                  }}
                >
                  <CheckCircle2 size={16} />
                  {pendingPreview.requiresHighValueConfirmation &&
                  hvAcknowledgedId !== pendingPreview.confirmationId
                    ? 'Acknowledge High-Value Total'
                    : 'Confirm & Place Order'}
                </button>
                <button type="button" className="btn btn-secondary" disabled={sending} onClick={onCancelPreview}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <form className="chat-composer" onSubmit={handleSubmit}>
        <textarea
          className="chat-input"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSubmit(e);
            }
          }}
          placeholder="Ask Genie: 'spicy veg under ₹300 in 30 mins', 'add option 1', 'preview order'..."
          disabled={sending}
        />
        <button type="submit" className="btn btn-primary" disabled={sending || !input.trim()} style={{ height: 44 }}>
          <Send size={16} />
          Send
        </button>
      </form>
    </section>
  );
}
