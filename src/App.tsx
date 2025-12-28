import { useEffect, useState } from 'react';
import './App.css';

type FanoutMessage = {
  timestamp?: number;
  message?: string;
  structured?: Record<string, unknown>;
  logGroup?: string;
  logStream?: string;
};

type LogRecord = {
  id: string;
  receivedAt: number;
  raw: string;
  structured?: Record<string, unknown>;
};

const STORAGE_KEY = 'liveLogs:v1';
const MAX_LOGS = 1000;

function formatStructuredEvent(evt: Record<string, unknown>): string | undefined {
  const ts = typeof evt.ts === 'string' ? evt.ts : undefined;
  const level = typeof evt.level === 'string' ? evt.level : undefined;
  const type = typeof evt.type === 'string' ? evt.type : undefined;

  if (!ts && !level && !type) return undefined;

  const parts: string[] = [];
  if (ts) parts.push(ts);
  if (level) parts.push(`[${level}]`);
  if (type) parts.push(type);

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
  const httpApiUrl = import.meta.env.VITE_HTTP_API_URL as string | undefined;

  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>(() =>
    wsUrl ? 'connecting' : 'disconnected',
  );
  const [logs, setLogs] = useState<LogRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as LogRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [analysis, setAnalysis] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(logs.slice(-MAX_LOGS)));
    } catch {
      // ignore storage quota issues
    }
  }, [logs]);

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
        let structured: Record<string, unknown> | undefined;
        try {
          const parsed = JSON.parse(line) as FanoutMessage;
          if (parsed.structured && typeof parsed.structured === 'object') {
            structured = parsed.structured;
            const formatted = formatStructuredEvent(parsed.structured);
            if (formatted) line = formatted;
          } else if (typeof parsed.message === 'string') {
            const tsFromPayload =
              typeof parsed.timestamp === 'number' ? new Date(parsed.timestamp).toISOString() : '';

            // If the message itself is a JSON log line, format it.
            const msgTrim = parsed.message.trim();
            if (msgTrim.startsWith('{') && msgTrim.endsWith('}')) {
              try {
                const embedded = JSON.parse(msgTrim) as Record<string, unknown>;
                structured = embedded;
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

        const record: LogRecord = {
          id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
          receivedAt: Date.now(),
          raw: line,
          structured,
        };

        setLogs((prev) => [...prev.slice(-MAX_LOGS + 1), record]);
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

  const total = logs.length;
  const httpResponses = logs
    .map((l) => l.structured)
    .filter((e): e is Record<string, unknown> => !!e)
    .filter((e) => e.type === 'http_response');
  const errorCount = logs
    .map((l) => l.structured)
    .filter((e): e is Record<string, unknown> => !!e)
    .filter((e) => e.level === 'error').length;

  const avgLatencyMs = (() => {
    const durations = httpResponses
      .map((e) => (typeof e.durationMs === 'number' ? e.durationMs : undefined))
      .filter((n): n is number => typeof n === 'number');
    if (!durations.length) return undefined;
    return Math.round(durations.reduce((a, b) => a + b, 0) / durations.length);
  })();

  async function runAnalyze() {
    if (!httpApiUrl) {
      setAnalysis('Missing VITE_HTTP_API_URL. Set it in dashboard/.env');
      return;
    }

    setAnalyzing(true);
    setAnalysis('');

    try {
      const structuredLogs = logs
        .map((l) => l.structured)
        .filter((e): e is Record<string, unknown> => !!e)
        .slice(-200);

      const res = await fetch(`${httpApiUrl.replace(/\/$/, '')}/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ logs: structuredLogs }),
      });

      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        text?: string;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        setAnalysis(json?.error || `Analyze failed: HTTP ${res.status}`);
        return;
      }

      setAnalysis(json.text || '(no response)');
    } catch (err) {
      setAnalysis(`Analyze failed: ${String(err)}`);
    } finally {
      setAnalyzing(false);
    }
  }

  return (
    <div className="container">
      <header className="header">
        <h1 className="title">Live Logs</h1>
        <div className={`statusPill status-${status}`}>{status}</div>
        <div className="headerBtns">
          <button
            className="btn"
            onClick={() => {
              setLogs([]);
              setAnalysis('');
              try {
                localStorage.removeItem(STORAGE_KEY);
              } catch {
                // ignore
              }
            }}
          >
            Clear
          </button>
          <button className="btn" onClick={() => void runAnalyze()} disabled={analyzing}>
            {analyzing ? 'Analyzing…' : 'Analyze'}
          </button>
        </div>
      </header>

      {!wsUrl ? (
        <div className="missing">
          Missing <code>VITE_WS_URL</code>. Set it in <code>dashboard/.env</code>.
        </div>
      ) : null}

      <div className="main">
        <pre className="logPanel">{logs.map((l) => l.raw).join('\n')}</pre>

        <aside className="sidePanel">
          <div className="card">
            <div className="cardTitle">Analytics</div>
            <div className="kv">
              <div className="k">Total logs</div>
              <div className="v">{total}</div>
            </div>
            <div className="kv">
              <div className="k">Errors</div>
              <div className="v">{errorCount}</div>
            </div>
            <div className="kv">
              <div className="k">Avg latency</div>
              <div className="v">
                {typeof avgLatencyMs === 'number' ? `${avgLatencyMs} ms` : '-'}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="cardTitle">Gemini suggestions</div>
            {!httpApiUrl ? (
              <div className="muted">
                Missing <code>VITE_HTTP_API_URL</code> (needed to call <code>/analyze</code>).
              </div>
            ) : null}
            <pre className="analysisPanel">{analysis || 'Click Analyze to generate insights.'}</pre>
          </div>
        </aside>
      </div>
    </div>
  );
}

export default App;
