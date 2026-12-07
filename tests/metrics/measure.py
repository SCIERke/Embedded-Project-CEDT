"""Measure the node -> gateway path from the MQTT broker. Run from the repo root with the stack up:
    python3 tests/metrics/measure.py

Per run (RUNS x SECONDS):
- delivery: distinct seq forwarded on gateway/data / seq numbers the node used (max - min + 1)
- latency:  broker arrival of a seq on gateway/data minus its arrival on nodes/n1/data (same broker clock),
            so it covers broker -> gateway (WiFi) -> broker, not the node's own first hop
- uptime:   share of 1 s slots in which at least one gateway/data message arrived
"""
import json
import statistics
import subprocess

RUNS, SECONDS = 5, 60


def one_run(raw_log):
    out = subprocess.run(
        ["docker", "compose", "exec", "-T", "mqtt-broker", "mosquitto_sub", "-t", "nodes/n1/data",
         "-t", "gateway/data", "-W", str(SECONDS), "-F", "%U %t %p"],
        capture_output=True, text=True).stdout
    raw_log.write(out)
    node, gateway = {}, {}
    for line in out.splitlines():
        at, topic, payload = line.split(" ", 2)
        (node if topic.startswith("nodes/") else gateway)[json.loads(payload)["seq"]] = float(at)
    both = sorted(set(node) & set(gateway))
    # skip the edges of the window, where one copy can fall outside it
    first, last = min(node) + 2, max(node) - 2
    expected = last - first + 1
    delivered = sum(first <= seq <= last for seq in gateway)
    latency = [(gateway[s] - node[s]) * 1000 for s in both]
    start = min(gateway.values())
    slots = {int(t - start) for t in gateway.values()}
    return {
        "delivery_pct": 100 * delivered / expected,
        "latency_ms": statistics.median(latency),
        "uptime_pct": 100 * min(len(slots), SECONDS - 1) / (SECONDS - 1),
        "sent": expected,
        "delivered": delivered,
    }


with open("tests/metrics/raw.log", "w") as raw:
    runs = []
    for i in range(RUNS):
        runs.append(one_run(raw))
        print(f"run {i + 1}: " + "  ".join(f"{k}={v:.1f}" for k, v in runs[-1].items()), flush=True)
for key in ("delivery_pct", "latency_ms", "uptime_pct"):
    values = [r[key] for r in runs]
    print(f"{key}: mean {statistics.mean(values):.1f}  min {min(values):.1f}  max {max(values):.1f}")
print("messages:", sum(r["delivered"] for r in runs), "delivered of", sum(r["sent"] for r in runs))
