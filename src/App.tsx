import { useEffect, useState } from 'react';
import './App.css';

type LogMessage = {
  timestamp?: number;
  message?: string;
  event?: Record<string, unknown>;
  logGroup?: string;
  logStream?: string;
};

function formatStructuredEvent(evt: Record<string, unknown>): string | undefined {
  const ts = typeof evt.ts === 'string' ? evt.ts : undefined;
  const level = typeof evt.level === 'string' ? evt.level : undefined;
  const msg = typeof evt.msg === 'string' ? evt.msg : undefined;

  if (!ts && !level && !msg) return undefined;

  const parts: string[] = [];
  if (ts) parts.push(ts);
  if (level) parts.push(`[${level}]`);
  if (msg) parts.push(msg);

  const method = typeof evt.method === 'string' ? evt.method : undefined;
  const path = typeof evt.path === 'string' ? evt.path : undefined;
  const route = typeof evt.route === 'string' ? evt.route : undefined;
  const statusCode = typeof evt.statusCode === 'number' ? evt.statusCode : undefined;
  const durationMs = typeof evt.durationMs === 'number' ? evt.durationMs : undefined;

  const meta: string[] = [];
  if (method) meta.push(method);
  if (path) meta.push(path);
  if (route) meta.push(`route=${route}`);
  if (typeof statusCode === 'number') meta.push(`status=${statusCode}`);
  if (typeof durationMs === 'number') meta.push(`durationMs=${durationMs}`);

  if (meta.length) parts.push(meta.join(' '));

  return parts.join(' ');
}

function App() {
  const wsUrl = import.meta.env.VITE_WS_URL as string | undefined;

  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>(() =>
    wsUrl ? 'connecting' : 'disconnected',
  );
  const [lines, setLines] = useState<string[]>([]);

  useEffect(() => {
    if (!wsUrl) return;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => setStatus('connected');
    ws.onclose = () => setStatus('disconnected');
    ws.onerror = () => setStatus('disconnected');

    ws.onmessage = (evt) => {
      const data = evt.data;
      const handleText = (text: string) => {
        let line = text;
        try {
          const parsed = JSON.parse(line) as LogMessage;
          if (parsed.event && typeof parsed.event === 'object') {
            const formatted = formatStructuredEvent(parsed.event);
            if (formatted) {
              line = formatted;
            }
          } else if (typeof parsed.message === 'string') {
            const tsFromPayload =
              typeof parsed.timestamp === 'number' ? new Date(parsed.timestamp).toISOString() : '';

            // If the message itself is a JSON log line, format it.
            const msgTrim = parsed.message.trim();
            if (msgTrim.startsWith('{') && msgTrim.endsWith('}')) {
              try {
                const embedded = JSON.parse(msgTrim) as Record<string, unknown>;
                const formatted = formatStructuredEvent(embedded);
                if (formatted) {
                  line = formatted;
                } else {
                  line = `${tsFromPayload}${tsFromPayload ? ' ' : ''}${parsed.message}`;
                }
              } catch {
                line = `${tsFromPayload}${tsFromPayload ? ' ' : ''}${parsed.message}`;
              }
            } else {
              line = `${tsFromPayload}${tsFromPayload ? ' ' : ''}${parsed.message}`;
            }
          }
        } catch {
          // keep raw line
        }

        setLines((prev) => [...prev, line]);
      };

      if (data instanceof Blob) {
        void data.text().then(handleText);
        return;
      }

      handleText(String(data));
    };

    return () => {
      ws.close();
    };
  }, [wsUrl]);

  return (
    <div className="container">
      <header className="header">
        <h1 className="title">Live Logs</h1>
        <div className={`statusPill status-${status}`}>{status}</div>
        <button className="btn" onClick={() => setLines([])}>
          Clear
        </button>
      </header>

      {!wsUrl ? (
        <div className="missing">
          Missing <code>VITE_WS_URL</code>. Set it in <code>dashboard/.env</code>.
        </div>
      ) : null}

      <pre className="logPanel">{lines.join('\n')}</pre>
    </div>
  );
}

export default App;
