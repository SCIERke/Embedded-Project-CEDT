package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"

	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/config"
)

func connectMQTT(cfg config.Config, onData func([]byte)) mqtt.Client {
	opts := mqtt.NewClientOptions().AddBroker(cfg.MQTTBroker).SetClientID(cfg.MQTTClientID).
		SetUsername(cfg.MQTTUser).SetPassword(cfg.MQTTPassword).
		SetAutoReconnect(true).SetConnectRetry(true).
		SetOnConnectHandler(func(c mqtt.Client) { // runs again after every reconnect
			t := c.Subscribe(cfg.MQTTTopic, 0, func(_ mqtt.Client, m mqtt.Message) { onData(m.Payload()) })
			if t.Wait() && t.Error() != nil {
				slog.Error("subscribe", "topic", cfg.MQTTTopic, "error", t.Error())
			}
		})
	c := mqtt.NewClient(opts)
	c.Connect()
	return c
}

// streamHandler sends live node data as Server-Sent Events.
func streamHandler(h *hub) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ch, unsubscribe := h.subscribe()
		defer unsubscribe()
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("X-Accel-Buffering", "no") // or nginx holds events back
		rc := http.NewResponseController(w)
		if rc.Flush() != nil {
			return
		}
		for {
			select {
			case msg := <-ch:
				if _, err := fmt.Fprintf(w, "data: %s\n\n", msg); err != nil || rc.Flush() != nil {
					return
				}
			case <-r.Context().Done():
				return
			}
		}
	}
}

// snapshotHandler proxies one JPEG from the camera node.
func snapshotHandler(cameraURL string) http.HandlerFunc {
	cam := http.Client{Timeout: 3 * time.Second}
	return func(w http.ResponseWriter, r *http.Request) {
		if cameraURL == "" {
			http.Error(w, "SERVER_CAMERA_URL not set", http.StatusServiceUnavailable)
			return
		}
		resp, err := cam.Get(cameraURL + "/capture")
		if err != nil {
			http.Error(w, "camera unavailable", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			http.Error(w, "camera unavailable", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.Copy(w, resp.Body)
	}
}

// targetHandler forwards an aim error (-1..1 from the frame centre) to the gimbal.
func targetHandler(publish func(string) bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ EX, EY *float64 }
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
		ok := func(v *float64) bool { return v != nil && *v >= -1 && *v <= 1 }
		if err != nil || !ok(in.EX) || !ok(in.EY) {
			http.Error(w, `want {"ex":-1..1,"ey":-1..1}`, http.StatusBadRequest)
			return
		}
		if !publish(fmt.Sprintf(`{"ex":%.3f,"ey":%.3f}`, *in.EX, *in.EY)) {
			http.Error(w, "mqtt broker unreachable", http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
