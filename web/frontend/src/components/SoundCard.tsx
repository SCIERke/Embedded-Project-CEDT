import { useEffect, useRef, useState } from 'react';
import { Mic } from 'lucide-react';

// Camera shutter: two short noise bursts, so there is no audio file to ship.
// Browsers only allow sound once the user has clicked somewhere on the page.
const audio = new AudioContext();
window.addEventListener('pointerdown', () => void audio.resume());

function shutter() {
  if (audio.state !== 'running') return;
  for (const at of [0, 0.09]) {
    const buffer = audio.createBuffer(1, Math.floor(audio.sampleRate * 0.04), audio.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    source.start(audio.currentTime + at);
  }
}

// The LM393 on the gateway only says "loud sound or not", so this shows events, not a level.
export function SoundCard() {
  const [sound, setSound] = useState<{
    count: number;
    lastMs: number;
    env: { water: number; temp?: number; hum?: number } | null;
    envMs: number;
    mic: { level: number; edges: number } | null;
    micMs: number;
  } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // a newer clap than the one seen before means a photo is being taken; the first answer only sets the baseline
  const seenMs = useRef<number | null>(null);
  useEffect(() => {
    if (!sound) return;
    if (seenMs.current !== null && sound.lastMs > seenMs.current) shutter();
    seenMs.current = sound.lastMs;
  }, [sound]);

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
      fetch('/api/v1/sound')
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then(setSound)
        .catch(() => setSound(null));
    }, 200);
    return () => clearInterval(timer);
  }, []);

  const heard = sound !== null && sound.lastMs > 0 && now - sound.lastMs < 3000;

  return (
    <div
      className={`border rounded-xl p-4 sm:p-5 shadow-lg ${
        heard ? 'bg-emerald-900/60 border-emerald-500' : 'bg-slate-900/80 border-slate-800'
      }`}
    >
      <div className="flex items-center gap-2 mb-3">
        <Mic className={`w-4 h-4 ${heard ? 'text-emerald-300' : 'text-purple-400'}`} />
        <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">Gateway Sensors</h3>
      </div>
      {sound === null ? (
        <p className="text-xs font-mono text-slate-500">No answer from the backend</p>
      ) : (
        <>
          <p className="text-lg font-bold text-white">{heard ? 'Clap heard' : 'Quiet'}</p>
          <p className="text-xs font-mono text-slate-400">
            Claps: {sound.count}
            {sound.lastMs > 0 && ` · last at ${new Date(sound.lastMs).toLocaleTimeString()}`}
          </p>
          <div className="mt-3 text-xs font-mono text-slate-300">
            {sound.mic && now - sound.micMs < 3000 ? (
              <>
                <p>Mic level (AO): {sound.mic.level} / 4095</p>
                <meter className="w-full h-3" min={0} max={4095} value={sound.mic.level} />
                <p className={sound.mic.edges ? 'text-emerald-400' : 'text-slate-500'}>
                  DO (trimpot threshold): {sound.mic.edges ? `triggered ×${sound.mic.edges}` : 'not triggered'}
                </p>
              </>
            ) : (
              <p>Mic level: no reading</p>
            )}
          </div>
          <div className="mt-3 pt-3 border-t border-slate-800 text-xs font-mono text-slate-300 space-y-1">
            {sound.env && now - sound.envMs < 10000 ? (
              <>
                <p>
                  DHT11:{' '}
                  {sound.env.temp !== undefined && sound.env.hum !== undefined
                    ? `${sound.env.temp.toFixed(1)} °C · ${sound.env.hum.toFixed(0)} % RH`
                    : 'no reading'}
                </p>
                <p>Water: {sound.env.water} / 4095</p>
              </>
            ) : (
              <p>DHT11 and water: no reading</p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
