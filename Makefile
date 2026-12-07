-include .env
PROJECT ?= $(GOOGLE_CLOUD_PROJECT)
ZONE    ?= asia-southeast1-a
TF      := terraform -chdir=infra/terraform/dev
TFVARS  := -var project_id=$(PROJECT) -var zone=$(ZONE)

.PHONY: dev mqtt libs check-env tf-plan tf-apply tf-destroy firmware-secrets gimbal gateway tracker-dev

# ---- Development Commands ----
dev: ## frontend :3000, backend API :8000, Grafana :3001 (dashboard "Gimbal"), InfluxDB :8181, MQTT :1883
	docker compose up -d --build sensor-db mqtt-broker grafana backend frontend
	@echo "Dashboard http://localhost:3000   Grafana http://localhost:3001   API :8000"
	@echo "MQTT traffic below. Ctrl+C stops watching; the containers keep running (stop: docker compose down)"
	@$(MAKE) --no-print-directory mqtt

# Live MQTT messages: time, topic, payload (camera JPEGs are left out). Also usable on its own: make mqtt
mqtt:
	docker compose exec mqtt-broker mosquitto_sub -t '#' -T camera/frame -F '%I  %t  %p'

# Tracker dev mode: laptop webcam, runs on the host (Docker on macOS can't reach the camera).
# Starts the MQTT broker, then tracks and publishes to it. make tracker-dev SOURCE=1 for another camera, or a video file.
SOURCE ?= 0
tracker-dev:
	docker compose up -d mqtt-broker
	cd tracker && SOURCE=$(SOURCE) MQTT_HOST=localhost uv run main.py


# ---- Production Commands ----

check-env:
	@case "$(PROJECT)" in ""|"<your-project-id>") echo "Set GOOGLE_CLOUD_PROJECT in .env (cp .env.example .env)"; exit 1;; esac

tf-plan: check-env
	$(TF) plan $(TFVARS)

tf-apply: check-env
	$(TF) apply $(TFVARS)

tf-destroy: check-env ## deletes the VM AND the data disk
	$(TF) destroy $(TFVARS)

# ---- Firmware ----
# The ESP32 can't read .env at runtime, so bake WIFI_* and MQTT_* from .env into a gitignored header.
firmware-secrets:
	@set -a; . ./.env; set +a; \
	[ -n "$$WIFI_SSID" ] || { echo "Set WIFI_SSID and WIFI_PASSWORD in .env"; exit 1; }; \
	[ -n "$$MQTT_HOST" ] || { echo "Set MQTT_HOST in .env"; exit 1; }; \
	printf '#pragma once\n#define WIFI_SSID "%s"\n#define WIFI_PASSWORD "%s"\n#define MQTT_HOST "%s"\n#define MQTT_PORT %s\n#define MQTT_USER "%s"\n#define MQTT_PASSWORD "%s"\n#define TELEGRAM_BOT_TOKEN "%s"\n#define TELEGRAM_CHAT_ID "%s"\n#define INFLUX_URL "%s"\n#define INFLUX_DB "%s"\n' \
		"$$WIFI_SSID" "$$WIFI_PASSWORD" "$$MQTT_HOST" "$${MQTT_PORT:-1883}" "$$MQTT_USER" "$$MQTT_PASSWORD" "$$TELEGRAM_BOT_TOKEN" "$$TELEGRAM_CHAT_ID" "$${INFLUX_URL:-http://$$MQTT_HOST:8181}" "$${INFLUX_DB:-gimbal}" > firmware/common/src/secrets.h

BOARD ?= esp32:esp32:esp32
# 921600 (the esp32 default) fails on many USB-serial boards/cables
UPLOAD_SPEED ?= 115200
libs: ## one-time: install Arduino libraries the firmware needs
	arduino-cli lib install "Adafruit PWM Servo Driver Library" PubSubClient "DHT sensor library"

gimbal: firmware-secrets
	arduino-cli compile --library firmware/common -b $(BOARD) firmware/gimbal
	@[ -z "$(PORT)" ] || arduino-cli upload -p $(PORT) -b $(BOARD) --board-options UploadSpeed=$(UPLOAD_SPEED) firmware/gimbal   # make gimbal PORT=/dev/cu.usbserial-xxx

gateway: firmware-secrets
	arduino-cli compile --library firmware/common -b $(BOARD) firmware/gateway
	@[ -z "$(PORT)" ] || arduino-cli upload -p $(PORT) -b $(BOARD) --board-options UploadSpeed=$(UPLOAD_SPEED) firmware/gateway

# start-backend:
  # Some code here
