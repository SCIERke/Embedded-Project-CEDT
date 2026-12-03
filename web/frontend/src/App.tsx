import { useState, useEffect, useCallback } from 'react';
import { AttitudeIndicator } from './components/AttitudeIndicator';
import { CameraView } from './components/CameraView';
import { TelemetryCharts } from './components/TelemetryCharts';
import type { TelemetryPoint } from './components/TelemetryCharts';
import { ControlPanel } from './components/ControlPanel';
import { Radio, Wifi, AlertCircle, Cpu } from 'lucide-react';

const STALE_AFTER_MS = 2000;
const MAX_HISTORY = 30;

interface RawTelemetry {
  node_id?: string;
  node?: string;
  seq?: number;
  roll?: number;
  pitch?: number;
  yaw?: number;
  sr?: number;
  sp?: number;
  sy?: number;
  temp?: number;
  orientation?: {
    roll?: number;
    pitch?: number;
    yaw?: number;
  };
}

interface NodeState {
  id: string;
  seq?: number;
  roll: number;
  pitch: number;
  yaw: number;
  sr?: number;
  sp?: number;
  sy?: number;
  lastSeen: number;
  history: TelemetryPoint[];
}

function parseTelemetry(raw: RawTelemetry): {
  id: string;
  seq?: number;
  roll: number;
  pitch: number;
  yaw: number;
  sr?: number;
  sp?: number;
  sy?: number;
  temp: number;
} {
  const id = raw.node_id || raw.node || 'unknown';
  const roll = raw.roll ?? raw.orientation?.roll ?? 0;
  const pitch = raw.pitch ?? raw.orientation?.pitch ?? 0;
  const yaw = raw.yaw ?? raw.orientation?.yaw ?? 0;
  return {
    id,
    seq: raw.seq,
    roll,
    pitch,
    yaw,
    sr: raw.sr,
    sp: raw.sp,
    sy: raw.sy,
    temp: raw.temp ?? 25,
  };
}

export function App() {
  const [nodes, setNodes] = useState<Record<string, NodeState>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [streamConnected, setStreamConnected] = useState<boolean>(false);
  const [now, setNow] = useState<number>(() => Date.now());
  const [controlError, setControlError] = useState<string | null>(null);

  const ingestMessage = useCallback((raw: RawTelemetry) => {
    const parsed = parseTelemetry(raw);
    const ts = Date.now();
    const timeStr = new Date(ts).toLocaleTimeString();

    setNodes((prev) => {
      const existing = prev[parsed.id];
      const point: TelemetryPoint = {
        time: timeStr,
        roll: Number(parsed.roll.toFixed(1)),
        pitch: Number(parsed.pitch.toFixed(1)),
        yaw: Number(parsed.yaw.toFixed(1)),
        temp: parsed.temp,
      };
      const history = [...(existing?.history ?? []), point].slice(-MAX_HISTORY);
      return {
        ...prev,
        [parsed.id]: {
          id: parsed.id,
          seq: parsed.seq,
          roll: parsed.roll,
          pitch: parsed.pitch,
          yaw: parsed.yaw,
          sr: parsed.sr,
          sp: parsed.sp,
          sy: parsed.sy,
          lastSeen: ts,
          history,
        },
      };
    });

    setSelectedNodeId((prev) => prev ?? parsed.id);
    setNow(ts);
  }, []);

  // Periodic tick to detect stale nodes (>2s without a message)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  // Connect to live Server-Sent Events stream (and seed from /latest once)
  useEffect(() => {
    let active = true;

    fetch('/api/v1/telemetry/latest')
      .then((res) => (res.ok ? res.json() : null))
      .then((pt) => {
        if (active && pt) ingestMessage(pt);
      })
      .catch(() => {});

    const es = new EventSource('/api/v1/telemetry/stream');

    es.onopen = () => {
      if (active) setStreamConnected(true);
    };

    es.onmessage = (event) => {
      if (!active) return;
      setStreamConnected(true);
      try {
        const pt = JSON.parse(event.data) as RawTelemetry;
        ingestMessage(pt);
      } catch {
        // ignore malformed frames
      }
    };

    es.onerror = () => {
      if (active) setStreamConnected(false);
    };

    return () => {
      active = false;
      es.close();
    };
  }, [ingestMessage]);

  const handleTargetClick = async (ex: number, ey: number) => {
    setControlError(null);
    try {
      const res = await fetch('/api/v1/control/target', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ex, ey }),
      });
      if (!res.ok) {
        const msg = (await res.text()).trim() || `HTTP ${res.status}`;
        setControlError(`Aim target failed: ${msg}`);
      }
    } catch (err) {
      setControlError(
        `Aim target failed: ${err instanceof Error ? err.message : 'Network error'}`,
      );
    }
  };

  const nodeIds = Object.keys(nodes).sort();
  const activeNodeId =
    selectedNodeId && nodes[selectedNodeId] ? selectedNodeId : nodeIds[0] ?? null;
  const activeNode = activeNodeId ? nodes[activeNodeId] : null;
  const isNodeOnline = (n: NodeState) => now - n.lastSeen <= STALE_AFTER_MS;
  const onlineCount = nodeIds.filter((id) => isNodeOnline(nodes[id])).length;
  const activeStale = activeNode ? !isNodeOnline(activeNode) : true;

  let statusLabel = 'WAITING TELEMETRY';
  let statusColor = 'text-slate-400';
  let iconColor = 'text-slate-500';
  if (!streamConnected) {
    statusLabel = 'STREAM DISCONNECTED';
    statusColor = 'text-rose-400';
    iconColor = 'text-rose-400';
  } else if (onlineCount > 0) {
    statusLabel = `ONLINE (${onlineCount}/${nodeIds.length})`;
    statusColor = 'text-emerald-400';
    iconColor = 'text-emerald-400';
  } else if (nodeIds.length > 0) {
    statusLabel = 'ALL NODES OFFLINE';
    statusColor = 'text-amber-400';
    iconColor = 'text-amber-400';
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col p-3 sm:p-4 md:p-8 overflow-x-hidden">
      {/* Top Navigation / Status Header */}
      <header className="flex flex-col md:flex-row items-start md:items-center justify-between pb-4 md:pb-6 border-b border-slate-800 gap-4 mb-5">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-600/20 border border-indigo-500/30 rounded-lg text-indigo-400 shrink-0">
            <Radio className="w-5 h-5 sm:w-6 sm:h-6 animate-pulse" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-white flex flex-wrap items-center gap-2">
              Chicken Gimbal
              <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 font-mono">
                CEDT 2026
              </span>
            </h1>
            <p className="text-xs text-slate-400 font-mono">
              3-Axis Active Stabilization &amp; Target Tracking Dashboard
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs font-mono w-full md:w-auto justify-between md:justify-end">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800">
            <Wifi className={`w-3.5 h-3.5 ${iconColor}`} />
            <span className={statusColor}>{statusLabel}</span>
          </div>
          {activeNode && (
            <div className="text-slate-500">
              Updated:{' '}
              <span className={activeStale ? 'text-amber-400' : 'text-slate-300'}>
                {new Date(activeNode.lastSeen).toLocaleTimeString()}
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Per-Node Selector Bar */}
      <section className="mb-5 flex flex-wrap items-center gap-2">
        <span className="text-xs font-mono uppercase tracking-wider text-slate-500 flex items-center gap-1.5 mr-1">
          <Cpu className="w-3.5 h-3.5" />
          Nodes:
        </span>
        {nodeIds.length === 0 ? (
          <span className="text-xs font-mono text-slate-500 px-2.5 py-1 rounded-md bg-slate-900/60 border border-slate-800">
            No nodes detected yet
          </span>
        ) : (
          nodeIds.map((id) => {
            const node = nodes[id];
            const online = isNodeOnline(node);
            const selected = id === activeNodeId;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSelectedNodeId(id)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                  selected
                    ? 'bg-indigo-600/20 border-indigo-500 text-white'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    online ? 'bg-emerald-400' : 'bg-rose-500'
                  }`}
                />
                <span className="font-semibold">{id}</span>
                <span className="text-[10px] text-slate-400">
                  {online ? 'LIVE' : 'OFFLINE'}
                </span>
              </button>
            );
          })
        )}
      </section>

      {/* Control Error Banner */}
      {controlError && (
        <div
          role="alert"
          className="mb-5 flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-rose-950/70 border border-rose-800 text-rose-200 text-xs font-mono"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{controlError}</span>
          </div>
          <button
            type="button"
            onClick={() => setControlError(null)}
            className="text-rose-300 hover:text-white px-2 py-0.5 rounded border border-rose-800/80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Grid Content */}
      <main className="grid grid-cols-1 lg:grid-cols-3 gap-5 md:gap-6 flex-1">
        {/* Left Column: Artificial Horizon & Controls */}
        <div className="flex flex-col gap-5 md:gap-6">
          <AttitudeIndicator
            nodeId={activeNode?.id}
            roll={activeNode?.roll ?? 0}
            pitch={activeNode?.pitch ?? 0}
            yaw={activeNode?.yaw ?? 0}
            sr={activeNode?.sr}
            sp={activeNode?.sp}
            sy={activeNode?.sy}
            isStale={activeStale}
            hasData={Boolean(activeNode)}
          />
          <ControlPanel />
        </div>

        {/* Center & Right Column: Camera View + History Chart */}
        <div className="lg:col-span-2 flex flex-col gap-5 md:gap-6">
          <CameraView onTargetClick={handleTargetClick} />
          <TelemetryCharts data={activeNode?.history ?? []} nodeId={activeNode?.id} />
        </div>
      </main>
    </div>
  );
}

export default App;
