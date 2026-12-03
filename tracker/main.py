"""Track one person and publish the aim error over MQTT (if MQTT_HOST is set). Press q to quit the window.

Over MQTT it also sends annotated JPEGs to camera/frame and takes clicks / auto / off on tracker/select.

Env: SOURCE (0 = device camera, or a stream URL / video file), SHOW (1/0), MQTT_HOST, MQTT_PORT, MQTT_TOPIC
"""
import sys
import time

import cv2
from ultralytics import YOLO

import config
from lock import Lock
from mqtt_link import MqttLink


def detections(result):
    """Track ids and their (cx, cy, w, h) boxes in one frame."""
    if result.boxes.id is None:
        return [], []
    return result.boxes.id.int().tolist(), result.boxes.xywh.tolist()


def aim_error(box, width, height):
    """Offset of the box's aim point from the frame centre, -1..1 on each axis."""
    x, y, _, box_height = box
    ex = (x - width / 2) / (width / 2)
    ey = (y - box_height / 2 + config.AIM_Y * box_height - height / 2) / (height / 2)
    return ex, ey


def dashboard_jpeg(result, locked_box):
    """The annotated frame as JPEG bytes, the locked box highlighted, or None if encoding fails."""
    img = result.plot()
    if locked_box is not None:
        x, y, w, h = locked_box
        cv2.rectangle(img, (int(x - w / 2), int(y - h / 2)), (int(x + w / 2), int(y + h / 2)), (0, 255, 0), 6)
    height, width = result.orig_shape
    if width > config.FRAME_WIDTH:
        img = cv2.resize(img, (config.FRAME_WIDTH, round(height * config.FRAME_WIDTH / width)))
    ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, config.JPEG_QUALITY])
    return jpg.tobytes() if ok else None


def run(cfg):
    link = MqttLink(cfg.mqtt_host, cfg.mqtt_port, config.SELECT_TOPIC) if cfg.mqtt_host else None
    model = YOLO(config.MODEL)
    lock, last_frame, state = Lock(), 0.0, None

    for result in model.track(source=cfg.source, classes=[config.PERSON_CLASS], tracker=config.TRACKER,
                              stream=True, show=cfg.show, verbose=False):
        ids, boxes = detections(result)
        height, width = result.orig_shape
        if link:
            for payload in link.messages():
                lock.handle(payload, ids, boxes, width, height)

        i = lock.update(ids, boxes)
        if link and (lock.mode, lock.target) != state:  # the backend turns changes into alerts
            state = (lock.mode, lock.target)
            link.publish_json(config.STATE_TOPIC, {"mode": lock.mode, "id": lock.target})
        locked_box = None if i is None else boxes[i]
        if locked_box is not None:
            ex, ey = aim_error(locked_box, width, height)
            print(f"id={ids[i]} ex={ex:+.2f} ey={ey:+.2f}", flush=True)
            if link:
                link.publish_json(cfg.target_topic,
                                  {"id": ids[i], "ex": round(ex, 3), "ey": round(ey, 3)})

        if link and time.monotonic() - last_frame >= 1 / config.FRAME_FPS:
            last_frame = time.monotonic()
            jpg = dashboard_jpeg(result, locked_box)
            if jpg:
                link.publish(config.FRAME_TOPIC, jpg)


def main():
    try:
        cfg = config.load()
    except ValueError as error:
        sys.exit(f"config: {error}")
    run(cfg)


if __name__ == "__main__":
    main()
