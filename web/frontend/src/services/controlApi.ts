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
