"""Tracker settings: constants, plus the environment variables, validated at startup. Stdlib only."""
import os
from pathlib import Path
from dataclasses import dataclass

MODEL = "yolo11n.pt"  # baked into the image / auto-downloads on first run (Dockerfile names it too)
TRACKER = str(Path(__file__).with_name("bytetrack.yaml"))
PERSON_CLASS = 0

FRAME_TOPIC = "camera/frame"
SELECT_TOPIC = "tracker/select"
STATE_TOPIC = "tracker/state"

FRAME_FPS, FRAME_WIDTH, JPEG_QUALITY = 12, 640, 70  # what the dashboard gets
AIM_Y = 0.2  # aim point, as a fraction of box height below its top
LOST_FRAMES = 90  # frames without the locked person before giving up on them (bytetrack.yaml track_buffer matches)


@dataclass(frozen=True)
class Config:
    source: int | str  # camera index, stream URL or video file
    show: bool
    mqtt_host: str | None  # None: don't use MQTT
    mqtt_port: int
    target_topic: str


def load(env=os.environ):
    """Config from the environment. Raises ValueError naming the bad variable."""
    source = env.get("SOURCE", "0")
    if not source:
        raise ValueError("SOURCE must be a camera index, stream URL or video file, got ''")

    show = env.get("SHOW", "1")
    if show not in ("0", "1"):
        raise ValueError(f"SHOW must be 0 or 1, got {show!r}")

    port = env.get("MQTT_PORT", "1883")
    if not (port.isdecimal() and 1 <= int(port) <= 65535):
        raise ValueError(f"MQTT_PORT must be 1-65535, got {port!r}")

    topic = env.get("MQTT_TOPIC", "gimbal/target")
    if not topic or "+" in topic or "#" in topic:
        raise ValueError(f"MQTT_TOPIC must be a non-empty topic without wildcards, got {topic!r}")

    return Config(
        source=int(source) if source.isdecimal() else source,
        show=show == "1",
        mqtt_host=env.get("MQTT_HOST") or None,
        mqtt_port=int(port),
        target_topic=topic,
    )
