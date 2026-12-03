"""MQTT connection: queues incoming messages for the video loop and publishes results."""
import json
import queue

import paho.mqtt.client as mqtt


class MqttLink:
    def __init__(self, host, port, subscribe_topic):
        self._inbox = queue.SimpleQueue()  # filled by the MQTT thread, drained between frames
        self._client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2)
        self._client.on_connect = lambda client, *_: client.subscribe(subscribe_topic)
        self._client.on_message = lambda client, userdata, message: self._inbox.put(message.payload)
        self._client.connect_async(host, port)  # retries in the background if the broker is down
        self._client.loop_start()

    def messages(self):
        """Payloads received since the last call."""
        while not self._inbox.empty():
            yield self._inbox.get()

    def publish(self, topic, payload):
        self._client.publish(topic, payload)

    def publish_json(self, topic, data):
        self.publish(topic, json.dumps(data))
