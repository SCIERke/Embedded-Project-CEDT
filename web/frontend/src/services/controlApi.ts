/**
 * Control API helpers (the Go backend bridges these HTTP calls to MQTT).
 */
export async function sendTarget(ex: number, ey: number): Promise<void> {
  const res = await fetch('/api/v1/control/target', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ex, ey }),
  });

  if (!res.ok) {
    const msg = (await res.text()).trim() || `HTTP ${res.status}`;
    throw new Error(msg);
  }
}

/** 'auto' = the camera drives the gimbal, 'off' = IMU stabilisation only, 'joystick' = manual. */
export async function setTracking(mode: 'auto' | 'off' | 'joystick'): Promise<void> {
  const res = await fetch('/api/v1/control/tracking', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });

  if (!res.ok) {
    const msg = (await res.text()).trim() || `HTTP ${res.status}`;
    throw new Error(msg);
  }
}

export async function setPid(gains: { kp: number; ki: number; kd: number }): Promise<void> {
  const res = await fetch('/api/v1/control/pid', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(gains),
  });

  if (!res.ok) {
    const msg = (await res.text()).trim() || `HTTP ${res.status}`;
    throw new Error(msg);
  }
}

/** How fast the gimbal turns with the joystick fully pushed, 10..240 deg/s. */
export async function setJoySpeed(speed: number): Promise<void> {
  const res = await fetch('/api/v1/control/joyspeed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ speed }),
  });
  if (!res.ok) {
    const msg = (await res.text()).trim() || `HTTP ${res.status}`;
    throw new Error(msg);
  }
}

/** Zero the angles, stop (hold position) or start the gimbal. */
export async function sendCommand(name: 'reset' | 'stop' | 'start'): Promise<void> {
  const res = await fetch(`/api/v1/control/${name}`, { method: 'POST' });
  if (!res.ok) {
    const msg = (await res.text()).trim() || `HTTP ${res.status}`;
    throw new Error(msg);
  }
}
