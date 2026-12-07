package main

import (
	"encoding/json"
	"fmt"
	"net/http"
)

const (
	runTopic  = "gimbal/run"
	cmdTopic  = "gimbal/cmd"
	modeTopic = "gimbal/mode"
)

// publishFunc sends an MQTT message; false means the broker is unreachable.
type publishFunc func(topic string, retained bool, msg string) bool

// setRun is retained so a gimbal that reboots or reconnects gets the last state.
func setRun(pub publishFunc, run bool) bool {
	if run {
		sent := pub(runTopic, true, `{"run":1}`)
		if sent {
			pub(notifyTopic, false, "Gimbal start sent")
		}
		return sent
	}
	stopped := pub(runTopic, true, `{"run":0}`)
	sent := pub(selectTopic, false, `{"mode":"off"}`) && stopped
	if sent {
		pub(notifyTopic, false, "Gimbal STOP sent")
	}
	return sent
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
// The limits match the dashboard sliders and the gimbal firmware.
func pidHandler(pub publishFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ KP, KI, KD *float64 }
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
		ok := func(v *float64, max float64) bool { return v != nil && *v >= 0 && *v <= max }
		if err != nil || !ok(in.KP, 5) || !ok(in.KI, 0.5) || !ok(in.KD, 0.5) {
			http.Error(w, `want {"kp":0..5,"ki":0..0.5,"kd":0..0.5}`, http.StatusBadRequest)
			return
		}
		if *in.KP == 0 && *in.KI == 0 && *in.KD == 0 {
			reply(w, setRun(pub, false))
			return
		}
		reply(w, pub(cmdTopic, false, fmt.Sprintf(`{"kp":%.3f,"ki":%.3f,"kd":%.3f}`, *in.KP, *in.KI, *in.KD)))
	}
}

// joySpeedHandler sets how fast the gimbal turns with the joystick fully pushed, in degrees per second.
func joySpeedHandler(pub publishFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Speed float64 }
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
		if err != nil || in.Speed < 10 || in.Speed > 240 {
			http.Error(w, `want {"speed":10..240}`, http.StatusBadRequest)
			return
		}
		reply(w, pub(cmdTopic, false, fmt.Sprintf(`{"speed":%.0f}`, in.Speed)))
	}
}

// resetHandler zeroes the gimbal's angles and targets (the dashboard's "Zero Calibrate").
func resetHandler(pub publishFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { reply(w, pub(cmdTopic, false, `{"reset":1}`)) }
}
