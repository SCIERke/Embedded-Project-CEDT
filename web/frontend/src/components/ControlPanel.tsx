import React, { useState } from 'react';
import { Sliders, RotateCcw, AlertTriangle, Lock } from 'lucide-react';
import { setTracking } from '../services/controlApi';

// track: the mode the gimbal itself reports, so the highlighted button means it really switched.
export const ControlPanel: React.FC<{ track?: number }> = ({ track }) => {
  const [error, setError] = useState('');
  const choose = (mode: 'auto' | 'off') => {
    setError('');
    setTracking(mode).catch((e: Error) => setError(e.message));
  };
  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 sm:p-5 shadow-lg flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-purple-400" />
            <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Gimbal Controller &amp; PID
            </h3>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700 font-mono shrink-0">
            <Lock className="w-2.5 h-2.5" />
            UNWIRED
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 mb-3">
          {([['off', 'PID Stabilize', 0], ['auto', 'Track Person', 1]] as const).map(([mode, label, value]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={track === value}
              onClick={() => choose(mode)}
              className={`py-2 px-3 text-xs font-bold rounded-lg border cursor-pointer ${
                track === value
                  ? 'bg-purple-600 border-purple-400 text-white'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {error && <p className="text-[11px] font-mono text-rose-400 mb-3">{error}</p>}

        <p className="text-[11px] font-mono text-slate-500 mb-4 bg-slate-950/60 border border-slate-800/80 rounded-lg px-3 py-2">
          PID tuning, Zero Calibrate, and Stop are disabled until backend &amp; firmware MQTT commands are implemented.
        </p>

        <div className="space-y-3 opacity-50 pointer-events-none select-none" aria-disabled="true">
          <div>
            <div className="flex justify-between text-xs font-mono text-slate-300 mb-1">
              <span>Proportional (Kp)</span>
              <span className="text-purple-400 font-bold">1.50</span>
            </div>
            <input
              type="range"
              min="0"
              max="5"
              step="0.05"
              value={1.5}
              disabled
              readOnly
              className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-mono text-slate-300 mb-1">
              <span>Integral (Ki)</span>
              <span className="text-purple-400 font-bold">0.000</span>
            </div>
            <input
              type="range"
              min="0"
              max="0.5"
              step="0.005"
              value={0}
              disabled
              readOnly
              className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs font-mono text-slate-300 mb-1">
              <span>Derivative (Kd)</span>
              <span className="text-purple-400 font-bold">0.050</span>
            </div>
            <input
              type="range"
              min="0"
              max="0.5"
              step="0.005"
              value={0.05}
              disabled
              readOnly
              className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none"
            />
          </div>

          <button
            type="button"
            disabled
            title="Disabled: backend PID endpoint is a stub"
            className="w-full mt-2 py-2 px-4 bg-slate-800 text-slate-500 text-xs font-bold rounded-lg border border-slate-700 cursor-not-allowed"
          >
            Apply PID Gains
          </button>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-800 flex gap-2 mt-4 opacity-50">
        <button
          type="button"
          disabled
          title="Disabled: backend reset endpoint is a stub"
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-800 text-slate-500 text-xs font-semibold rounded-lg border border-slate-700 cursor-not-allowed"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Zero Calibrate
        </button>
        <button
          type="button"
          disabled
          title="Disabled: real stop requires backend and firmware support"
          className="flex items-center justify-center gap-1 py-2 px-3 bg-slate-800 text-slate-500 text-xs font-semibold rounded-lg border border-slate-700 cursor-not-allowed"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          Stop
        </button>
      </div>
    </div>
  );
};
