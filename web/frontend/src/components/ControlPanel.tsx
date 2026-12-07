import React, { useState } from 'react';
import { Sliders, RotateCcw, AlertTriangle } from 'lucide-react';
import { sendCommand, setJoySpeed, setPid, setTracking } from '../services/controlApi';

// track: the mode the gimbal itself reports, so the highlighted button means it really switched.
export const ControlPanel: React.FC<{
  track?: number;
  run?: number;
  gimbalGains?: { kp?: number; ki?: number; kd?: number }; // as the gimbal reports them
  joy?: { jx?: number; jy?: number; sp?: number; sy?: number; spd?: number }; // stick (%), servo angles, speed
}> = ({ track, run, gimbalGains, joy }) => {
  const [error, setError] = useState('');
  // The sliders start at the firmware defaults; the line under the button shows what the gimbal really uses.
  const [gains, setGains] = useState({ kp: 0.4, ki: 0.5, kd: 0.02 });
  const [sent, setSent] = useState(false);
  const apply = () => {
    setError('');
    setPid(gains).then(() => setSent(true)).catch((e: Error) => setError(e.message));
  };
  const command = (name: 'reset' | 'stop' | 'start') => {
    setError('');
    sendCommand(name).catch((e: Error) => setError(e.message));
  };
  const [speed, setSpeed] = useState(90); // firmware default
  const sendSpeed = () => {
    setError('');
    setJoySpeed(speed).catch((e: Error) => setError(e.message));
  };
  const stopped = run === 0; // what the gimbal itself reports
  const choose = (mode: 'auto' | 'off' | 'joystick') => {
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
        </div>

        <div className="grid grid-cols-3 gap-2 mb-3">
          {([['off', 'PID Stabilize', 0], ['auto', 'Track Person', 1], ['joystick', 'Joystick', 2]] as const).map(([mode, label, value]) => (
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

        <div className="flex items-center gap-3 mb-3 text-xs font-mono text-slate-300">
          <div className="relative w-20 h-20 shrink-0 rounded-full border border-slate-700 bg-slate-800">
            {joy?.jx !== undefined && joy.jy !== undefined && (
              <span
                className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full bg-purple-400"
                style={{ left: `${50 + joy.jx * 0.4}%`, top: `${50 - joy.jy * 0.4}%` }}
              />
            )}
          </div>
          <div className="space-y-1">
            <p>{joy?.jx !== undefined ? `Stick X ${joy.jx}% · Y ${joy.jy}%` : 'Joystick: no data'}</p>
            <p>Base (yaw): {joy?.sy !== undefined ? `${joy.sy.toFixed(0)}°` : '—'}</p>
            <p>Tilt (pitch): {joy?.sp !== undefined ? `${joy.sp.toFixed(0)}°` : '—'}</p>
            {track !== 2 && <p className="text-slate-500">Press Joystick to steer</p>}
          </div>
        </div>

        <label className="block mb-3">
          <div className="flex justify-between text-xs font-mono text-slate-300 mb-1">
            <span>Joystick sensitivity (°/s)</span>
            <span className="text-purple-400 font-bold">{speed}</span>
          </div>
          <input
            type="range"
            min="10"
            max="240"
            step="10"
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            onPointerUp={sendSpeed}
            onKeyUp={sendSpeed}
            className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-purple-500"
          />
          <p className="text-[11px] font-mono text-emerald-400">
            Gimbal is using: {joy?.spd !== undefined ? `${joy.spd} °/s` : 'no data'}
          </p>
        </label>

        <div className="space-y-3">
          {([['kp', 'Proportional (Kp)', 5, 0.05], ['ki', 'Integral (Ki)', 0.5, 0.005], ['kd', 'Derivative (Kd)', 0.5, 0.005]] as const).map(
            ([key, label, max, step]) => (
              <label key={key} className="block">
                <div className="flex justify-between text-xs font-mono text-slate-300 mb-1">
                  <span>{label}</span>
                  <span className="text-purple-400 font-bold">{gains[key].toFixed(3)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max={max}
                  step={step}
                  value={gains[key]}
                  onChange={(e) => {
                    setSent(false);
                    setGains({ ...gains, [key]: Number(e.target.value) });
                  }}
                  className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-purple-500"
                />
              </label>
            ),
          )}

          <button
            type="button"
            onClick={apply}
            className="w-full mt-2 py-2 px-4 bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold rounded-lg border border-purple-400 cursor-pointer"
          >
            {sent ? 'Sent' : 'Apply PID Gains'}
          </button>
          <p className="text-xs font-mono text-emerald-400">
            Gimbal is using:{' '}
            {gimbalGains?.kp !== undefined && gimbalGains.ki !== undefined && gimbalGains.kd !== undefined
              ? `Kp ${gimbalGains.kp.toFixed(3)} · Ki ${gimbalGains.ki.toFixed(3)} · Kd ${gimbalGains.kd.toFixed(3)}`
              : 'no data from the gimbal'}
          </p>
          <p className="text-[11px] font-mono text-slate-500">
            Lost when the gimbal reboots. All zero = stop.
          </p>
        </div>
      </div>

      <div className="pt-4 border-t border-slate-800 flex gap-2 mt-4">
        <button
          type="button"
          onClick={() => command('reset')}
          className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Zero Calibrate
        </button>
        <button
          type="button"
          onClick={() => command(stopped ? 'start' : 'stop')}
          className={`flex items-center justify-center gap-1 py-2 px-3 text-white text-xs font-semibold rounded-lg border cursor-pointer ${
            stopped ? 'bg-emerald-700 border-emerald-500' : 'bg-rose-700 border-rose-500'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          {stopped ? 'Start' : 'Stop'}
        </button>
      </div>
    </div>
  );
};
