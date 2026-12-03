import React, { useEffect, useRef, useState } from 'react';
import { CameraOff, Crosshair } from 'lucide-react';
import { mjpegSplitter } from '../services/mjpeg';

const STALE_MS = 3000; // same limit as the backend: older than this is not live

interface Props {
  onTargetClick: (ex: number, ey: number) => void;
  snapshotEndpoint?: string;
  streamEndpoint?: string;
}

export const CameraView: React.FC<Props> = ({
  onTargetClick,
  snapshotEndpoint = '/api/v1/camera/snapshot',
  streamEndpoint = '/api/v1/camera/stream',
}) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isVideo, setIsVideo] = useState(false);
  const [clickCoord, setClickCoord] = useState<{
    xPct: number;
    yPct: number;
    ex: number;
    ey: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    let timerId: number | undefined;
    let streamRequest: AbortController | undefined;
    let currentObjectUrl: string | null = null;

    const showImage = (blob: Blob, video: boolean) => {
      if (!active) return;
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = URL.createObjectURL(blob);
      setSnapshotUrl(currentObjectUrl);
      setIsVideo(video);
      setCameraError(null);
    };

    // Never leave an old frame on screen: a click on it would aim using a stale picture.
    const dropImage = (reason: string) => {
      if (!active) return;
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl = null;
      setSnapshotUrl(null);
      setClickCoord(null);
      setCameraError(reason);
    };

    // Plays the tracker's video until it ends. False if there is none to play.
    // Read with fetch, not <img src>: a stalled <img> stays frozen without reporting anything.
    const playStream = async () => {
      const request = (streamRequest = new AbortController());
      let watchdog = window.setTimeout(() => request.abort(), STALE_MS);
      try {
        const res = await fetch(streamEndpoint, { cache: 'no-store', signal: request.signal });
        if (!res.ok || !res.body) return false;
        const feed = mjpegSplitter((jpg) => {
          window.clearTimeout(watchdog);
          watchdog = window.setTimeout(() => request.abort(), STALE_MS);
          showImage(new Blob([jpg], { type: 'image/jpeg' }), true);
        });
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return true;
          feed(value);
        }
      } finally {
        window.clearTimeout(watchdog);
      }
    };

    // Without the tracker: one picture straight from the camera node. Returns the wait before the next.
    const showSnapshot = async () => {
      const res = await fetch(snapshotEndpoint, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
      if (!res.ok) {
        dropImage((await res.text()).trim() || `HTTP ${res.status}`);
        return 2000;
      }
      showImage(await res.blob(), false);
      return 500;
    };

    const run = async () => {
      let nextDelay = 500;
      try {
        if (await playStream()) dropImage('Tracker video stopped');
        else nextDelay = await showSnapshot();
      } catch {
        dropImage('Camera unreachable');
        nextDelay = 2000;
      }
      if (active) timerId = window.setTimeout(run, nextDelay);
    };

    run();

    return () => {
      active = false;
      streamRequest?.abort();
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
    };
  }, [snapshotEndpoint, streamEndpoint]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // Ignore clicks in the letterbox bars outside the displayed image
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return;
    }

    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    // Normalize error ex, ey from -1.0 (left/top) to +1.0 (right/bottom)
    const ex = Math.max(-1, Math.min(1, (px - rect.width / 2) / (rect.width / 2)));
    const ey = Math.max(-1, Math.min(1, (py - rect.height / 2) / (rect.height / 2)));

    setClickCoord({
      xPct: (px / rect.width) * 100,
      yPct: (py / rect.height) * 100,
      ex,
      ey,
    });
    onTargetClick(Number(ex.toFixed(3)), Number(ey.toFixed(3)));
  };

  return (
    <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-4 sm:p-5 shadow-lg flex flex-col">
      <div className="flex items-center justify-between mb-3 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Crosshair className="w-4 h-4 text-rose-400 shrink-0" />
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400 truncate">
            Click-to-Track Camera View
          </h3>
        </div>
        <span
          className={`text-xs px-2 py-0.5 rounded border font-mono shrink-0 ${
            snapshotUrl && !cameraError
              ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
              : 'bg-slate-800 text-slate-400 border-slate-700'
          }`}
        >
          {snapshotUrl && !cameraError ? (isVideo ? 'LIVE VIDEO' : 'SNAPSHOT') : 'NO FEED'}
        </span>
      </div>

      {/* Video Viewport: takes the image's own shape, so nothing is cropped or letterboxed */}
      <div
        onClick={handleClick}
        className={`relative w-full bg-slate-950 rounded-lg overflow-hidden border border-slate-800 select-none shadow-inner ${
          snapshotUrl ? 'cursor-crosshair' : 'aspect-video flex items-center justify-center cursor-not-allowed'
        }`}
      >
        {snapshotUrl ? (
          <div className="relative">
            <img
              ref={imgRef}
              src={snapshotUrl}
              alt="Camera view"
              className="w-full h-auto block select-none"
              draggable={false}
            />

            {/* Center Crosshair Overlay relative to the actual image */}
            <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
              <div className="w-8 h-[1px] bg-white/30" />
              <div className="h-8 w-[1px] bg-white/30 absolute" />
            </div>

            {/* Target Reticle where clicked */}
            {clickCoord && (
              <div
                className="absolute pointer-events-none transition-all duration-75"
                style={{ left: `${clickCoord.xPct}%`, top: `${clickCoord.yPct}%` }}
              >
                <div className="relative -left-4 -top-4 w-8 h-8 rounded-full border-2 border-rose-500 animate-ping opacity-75" />
                <div className="absolute -left-3 -top-3 w-6 h-6 rounded-full border border-rose-400 flex items-center justify-center">
                  <div className="w-1.5 h-1.5 bg-rose-500 rounded-full" />
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="text-center p-6 text-slate-500 flex flex-col items-center">
            <CameraOff className="w-9 h-9 mb-2 opacity-50 text-slate-400" />
            <p className="text-xs font-mono text-slate-400">
              {cameraError ?? 'Waiting for the camera...'}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              Click-to-track activates when a camera image is available
            </p>
          </div>
        )}
      </div>

      {/* Coordinate Telemetry readout */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-400 bg-slate-950/60 px-3 py-2 rounded-lg border border-slate-800">
        <span>Click Target Error:</span>
        {clickCoord ? (
          <span className="text-rose-400 font-bold">
            ex: {clickCoord.ex > 0 ? `+${clickCoord.ex.toFixed(2)}` : clickCoord.ex.toFixed(2)} | ey:{' '}
            {clickCoord.ey > 0 ? `+${clickCoord.ey.toFixed(2)}` : clickCoord.ey.toFixed(2)}
          </span>
        ) : (
          <span className="text-slate-600">None selected</span>
        )}
      </div>
    </div>
  );
};
