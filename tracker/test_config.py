"""Run: python3 test_config.py"""
from config import load

cfg = load({})
assert (cfg.source, cfg.show, cfg.mqtt_host, cfg.mqtt_port, cfg.target_topic) == (0, True, None, 1883, "gimbal/target")
cfg = load({"SOURCE": "http://cam:81/stream", "SHOW": "0", "MQTT_HOST": "broker", "MQTT_PORT": "8883"})
assert (cfg.source, cfg.show, cfg.mqtt_host, cfg.mqtt_port) == ("http://cam:81/stream", False, "broker", 8883)

for name, value in [("SOURCE", ""), ("SHOW", "yes"), ("MQTT_PORT", "x"), ("MQTT_PORT", "0"),
                    ("MQTT_PORT", "70000"), ("MQTT_TOPIC", ""), ("MQTT_TOPIC", "gimbal/#")]:
    try:
        load({name: value})
    except ValueError as error:
        assert name in str(error)
    else:
        raise AssertionError(f"{name}={value!r} was accepted")
print("config OK")
