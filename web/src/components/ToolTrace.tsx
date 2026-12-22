import { ChevronDown, ChevronRight, Wrench } from 'lucide-react';
import { useState } from 'react';
import type { ToolTraceEntry } from '../types';

export function ToolTrace({ entries }: { entries: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(true);

  if (!entries.length) return null;

  return (
    <div className="trace-card">
      <button type="button" className="trace-toggle" onClick={() => setOpen((v) => !v)}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <Wrench size={13} />
          MCP Tool Trace ({entries.length})
        </span>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      </button>
      {open && (
        <div className="trace-list">
          {entries.map((entry) => (
            <div key={entry.id} className="trace-item">
              <span className={`trace-dot ${entry.status}`} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, color: 'var(--text)' }}>
                  {entry.label}{' '}
                  <code style={{ fontSize: '0.7rem', color: 'var(--primary)' }}>
                    {entry.toolName}
                  </code>
                  {entry.durationMs !== undefined && (
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>
                      {' '}
                      · {entry.durationMs}ms
                    </span>
                  )}
                </div>
                {entry.resultSummary && (
                  <div style={{ color: 'var(--text-muted)', marginTop: 1 }}>
                    {entry.resultSummary}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
