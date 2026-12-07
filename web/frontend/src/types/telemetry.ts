export const STALE_AFTER_MS = 2000;
export const MAX_HISTORY = 30;

export interface TelemetryPoint {
  time: string;
  roll: number;
  pitch: number;
  yaw: number;
  temp: number;
}

export interface RawTelemetry {
  node_id?: string;
  node?: string;
  seq?: number;
  roll?: number;
  pitch?: number;
  yaw?: number;
  sr?: number;
  sp?: number;
  sy?: number;
  track?: number;
  run?: number;
  kp?: number;
  ki?: number;
  kd?: number;
  imu?: number;
  jx?: number;
  jy?: number;
  spd?: number;
  temp?: number;
  orientation?: {
    roll?: number;
    pitch?: number;
    yaw?: number;
  };
}

export interface NodeState {
  id: string;
  seq?: number;
  roll: number;
  pitch: number;
  yaw: number;
  sr?: number;
  sp?: number;
  sy?: number;
  track?: number;
  run?: number;
  kp?: number;
  ki?: number;
  kd?: number;
  imu?: number;
  jx?: number;
  jy?: number;
  spd?: number;
  lastSeen: number;
  history: TelemetryPoint[];
}

export function parseTelemetry(raw: RawTelemetry) {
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
    track: raw.track,
    run: raw.run,
    kp: raw.kp,
    ki: raw.ki,
    kd: raw.kd,
    imu: raw.imu,
    jx: raw.jx,
    jy: raw.jy,
    spd: raw.spd,
    temp: raw.temp ?? 25,
  };
}
