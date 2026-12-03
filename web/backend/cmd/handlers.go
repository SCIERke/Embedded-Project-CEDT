package main

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"

	mqtt "github.com/eclipse/paho.mqtt.golang"

	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/config"
)

// newMQTT builds the client; call Connect once everything the handlers use is set up.
func newMQTT(cfg config.Config, subs map[string]func([]byte)) mqtt.Client {
	opts := mqtt.NewClientOptions().AddBroker(cfg.MQTTBroker).SetClientID(cfg.MQTTClientID).
		SetUsername(cfg.MQTTUser).SetPassword(cfg.MQTTPassword).
		SetAutoReconnect(true).SetConnectRetry(true).
		SetOnConnectHandler(func(c mqtt.Client) { // runs again after every reconnect
			for topic, handle := range subs {
				t := c.Subscribe(topic, 0, func(_ mqtt.Client, m mqtt.Message) { handle(m.Payload()) })
				if t.Wait() && t.Error() != nil {
					slog.Error("subscribe", "topic", topic, "error", t.Error())
				}
			}
		})
	return mqtt.NewClient(opts)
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

// targetHandler takes a click as an aim error (-1..1 from the frame centre). While the tracker is
// running it locks the person under the click; otherwise the gimbal aims there once.
func targetHandler(pub publishFunc, targetTopic string, frames *frameStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ EX, EY *float64 }
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
		ok := func(v *float64) bool { return v != nil && *v >= -1 && *v <= 1 }
		if err != nil || !ok(in.EX) || !ok(in.EY) {
			http.Error(w, `want {"ex":-1..1,"ey":-1..1}`, http.StatusBadRequest)
			return
		}
		if _, tracking := frames.fresh(); tracking {
			reply(w, pub(selectTopic, false, fmt.Sprintf(`{"x":%.3f,"y":%.3f}`, (*in.EX+1)/2, (*in.EY+1)/2)))
			return
		}
		reply(w, pub(targetTopic, false, fmt.Sprintf(`{"ex":%.3f,"ey":%.3f}`, *in.EX, *in.EY)))
	}
}
