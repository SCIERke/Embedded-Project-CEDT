"""Track one person and publish the aim error over MQTT (if MQTT_HOST is set). Press q to quit the window.

Over MQTT it also sends annotated JPEGs to camera/frame and takes clicks / auto / off on tracker/select.

Env: SOURCE (0 = device camera, or a stream URL / video file), SHOW (1/0), MQTT_HOST, MQTT_PORT, MQTT_TOPIC
"""
import json
import os
import queue
import time

import cv2
from ultralytics import YOLO

from lock import Lock

SOURCE = os.getenv("SOURCE", "0")
SOURCE = int(SOURCE) if SOURCE.isdigit() else SOURCE
SHOW = os.getenv("SHOW", "1") == "1"
MQTT_HOST = os.getenv("MQTT_HOST")
MQTT_TOPIC = os.getenv("MQTT_TOPIC", "gimbal/target")
FRAME_TOPIC, SELECT_TOPIC = "camera/frame", "tracker/select"
FRAME_FPS, FRAME_WIDTH = 5, 640  # what the dashboard gets
AIM_Y = 0.2

client = None
commands = queue.SimpleQueue()  # filled by the MQTT thread, drained between frames
if MQTT_HOST:
    import paho.mqtt.client as mqtt
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
    client.on_connect = lambda c, *_: c.subscribe(SELECT_TOPIC)
    client.on_message = lambda c, userdata, m: commands.put(m.payload)
    client.connect_async(MQTT_HOST, int(os.getenv("MQTT_PORT", "1883")))  # retries in the background if the broker is down
    client.loop_start()

model = YOLO("yolo11n.pt")  # baked into the image / auto-downloads on first run

lock, last_frame = Lock(), 0.0
for r in model.track(source=SOURCE, classes=[0], tracker="bytetrack.yaml", stream=True, show=SHOW, verbose=False):
    if r.boxes.id is None:
        ids, boxes = [], []
    else:
        ids, boxes = r.boxes.id.int().tolist(), r.boxes.xywh.tolist()
    h, w = r.orig_shape

    while not commands.empty():
        lock.handle(commands.get(), ids, boxes, w, h)
    i = lock.update(ids, boxes)

    if i is not None:
        x, y, bw, bh = boxes[i]
        ex = (x - w / 2) / (w / 2)
        ey = (y - bh / 2 + AIM_Y * bh - h / 2) / (h / 2)
        print(f"id={ids[i]} ex={ex:+.2f} ey={ey:+.2f}", flush=True)
        if client:
            client.publish(MQTT_TOPIC, json.dumps({"id": ids[i], "ex": round(ex, 3), "ey": round(ey, 3)}))

    if client and time.monotonic() - last_frame >= 1 / FRAME_FPS:
        last_frame = time.monotonic()
        img = r.plot()
        if i is not None:
            x, y, bw, bh = boxes[i]
            cv2.rectangle(img, (int(x - bw / 2), int(y - bh / 2)), (int(x + bw / 2), int(y + bh / 2)), (0, 255, 0), 6)
        if w > FRAME_WIDTH:
            img = cv2.resize(img, (FRAME_WIDTH, round(h * FRAME_WIDTH / w)))
        ok, jpg = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 70])
        if ok:
            client.publish(FRAME_TOPIC, jpg.tobytes())
