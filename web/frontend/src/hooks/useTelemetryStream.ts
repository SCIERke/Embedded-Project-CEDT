import { useCallback, useEffect, useState } from 'react';
import {
  MAX_HISTORY,
  parseTelemetry,
  type NodeState,
  type RawTelemetry,
  type TelemetryPoint,
} from '../types/telemetry';

export function useTelemetryStream() {
  const [nodes, setNodes] = useState<Record<string, NodeState>>({});
  const [streamConnected, setStreamConnected] = useState(false);
  const [now, setNow] = useState(() => Date.now());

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

    setNow(ts);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;

    fetch('/api/v1/telemetry/latest')
      .then((res) => (res.ok ? res.json() : null))
      .then((pt) => {
        if (active && pt) ingestMessage(pt as RawTelemetry);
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
        ingestMessage(JSON.parse(event.data) as RawTelemetry);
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

  return { nodes, streamConnected, now };
}
