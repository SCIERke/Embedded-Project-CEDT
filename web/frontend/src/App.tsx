import { useState } from 'react';
import { AttitudeIndicator } from './components/AttitudeIndicator';
import { CameraView } from './components/CameraView';
import { TelemetryCharts } from './components/TelemetryCharts';
import { ControlPanel } from './components/ControlPanel';
import { SoundCard } from './components/SoundCard';
import { useTelemetryStream } from './hooks/useTelemetryStream';
import { sendTarget } from './services/controlApi';
import { STALE_AFTER_MS, type NodeState } from './types/telemetry';
import { Radio, Wifi, AlertCircle, Cpu } from 'lucide-react';

export function App() {
  const { nodes, streamConnected, now } = useTelemetryStream();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);

  const handleTargetClick = async (ex: number, ey: number) => {
    setControlError(null);
    try {
      await sendTarget(ex, ey);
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

  const statusState = !streamConnected
    ? 'disconnected'
    : onlineCount > 0
      ? 'online'
      : nodeIds.length > 0
        ? 'offline'
        : 'waiting';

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
            <Wifi
              className={`w-3.5 h-3.5 ${
                statusState === 'online'
                  ? 'text-emerald-400'
                  : statusState === 'disconnected'
                    ? 'text-rose-400'
                    : statusState === 'offline'
                      ? 'text-amber-400'
                      : 'text-slate-500'
              }`}
            />
            <span
              className={
                statusState === 'online'
                  ? 'text-emerald-400'
                  : statusState === 'disconnected'
                    ? 'text-rose-400'
                    : statusState === 'offline'
                      ? 'text-amber-400'
                      : 'text-slate-400'
              }
            >
              {statusState === 'online'
                ? `ONLINE (${onlineCount}/${nodeIds.length})`
                : statusState === 'disconnected'
                  ? 'STREAM DISCONNECTED'
                  : statusState === 'offline'
                    ? 'ALL NODES OFFLINE'
                    : 'WAITING TELEMETRY'}
            </span>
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

      {activeNode && !activeStale && (activeNode.imu === 0 || activeNode.run === 0) && (
        <div role="alert" className="mb-5 flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-950/70 border border-amber-700 text-amber-200 text-xs font-mono">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {activeNode.imu === 0
            ? 'IMU FAULT: the MPU6050 is not answering. Check its wires. Track Person still works.'
            : 'Gimbal is stopped. Press Start when it is safe.'}
        </div>
      )}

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
          <SoundCard />
          <ControlPanel track={activeNode?.track} run={activeNode?.run}
            gimbalGains={activeStale ? undefined : (activeNode ?? undefined)}
            joy={activeStale ? undefined : (activeNode ?? undefined)} />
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
