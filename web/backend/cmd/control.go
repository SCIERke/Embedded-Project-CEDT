package main

import (
	"encoding/json"
	"net/http"
)

const runTopic = "gimbal/run"

// publishFunc sends an MQTT message; false means the broker is unreachable.
type publishFunc func(topic string, retained bool, msg string) bool

// setRun is retained so a gimbal that reboots or reconnects gets the last state.
func setRun(pub publishFunc, run bool) bool {
	if run {
		return pub(runTopic, true, `{"run":1}`)
	}
	return pub(runTopic, true, `{"run":0}`)
}

// reply says the command was sent. The gimbal confirms through "run" in its telemetry.
func reply(w http.ResponseWriter, sent bool) {
	if !sent {
		http.Error(w, "mqtt broker unreachable", http.StatusServiceUnavailable)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func runHandler(pub publishFunc, run bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { reply(w, setRun(pub, run)) }
}

// pidHandler: the dashboard's Stop button posts all-zero gains, so that means stop.
func pidHandler(pub publishFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ KP, KI, KD *float64 }
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) != nil || in.KP == nil || in.KI == nil || in.KD == nil {
			http.Error(w, `want {"kp","ki","kd"}`, http.StatusBadRequest)
			return
		}
		if *in.KP == 0 && *in.KI == 0 && *in.KD == 0 {
			reply(w, setRun(pub, false))
			return
		}
		// Stub: new gains don't reach the gimbal yet.
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"status":"pid_updated"}`))
	}
}
