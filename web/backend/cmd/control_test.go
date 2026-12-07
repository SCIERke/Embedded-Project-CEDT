package main

import (
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

type sent struct {
	topic    string
	retained bool
	msg      string
}

func record(log *[]sent) publishFunc {
	return func(topic string, retained bool, msg string) bool {
		*log = append(*log, sent{topic, retained, msg})
		return true
	}
}

func post(h func(*httptest.ResponseRecorder), want int, t *testing.T) {
	t.Helper()
	w := httptest.NewRecorder()
	h(w)
	if w.Code != want {
		t.Fatalf("got %d, want %d: %s", w.Code, want, w.Body)
	}
}

func TestStopAndStart(t *testing.T) {
	var log []sent
	pub := record(&log)
	post(func(w *httptest.ResponseRecorder) { runHandler(pub, false)(w, httptest.NewRequest("POST", "/", nil)) }, 204, t)
	post(func(w *httptest.ResponseRecorder) { runHandler(pub, true)(w, httptest.NewRequest("POST", "/", nil)) }, 204, t)
	// the dashboard's Stop button
	post(func(w *httptest.ResponseRecorder) {
		pidHandler(pub)(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"kp":0,"ki":0,"kd":0}`)))
	}, 204, t)
	post(func(w *httptest.ResponseRecorder) {
		pidHandler(pub)(w, httptest.NewRequest("POST", "/", strings.NewReader(`{}`)))
	}, 400, t)

	off := sent{selectTopic, false, `{"mode":"off"}`} // stop also stops the tracker
	stopAlert, startAlert := sent{notifyTopic, false, "Gimbal STOP sent"}, sent{notifyTopic, false, "Gimbal start sent"}
	want := []sent{
		{runTopic, true, `{"run":0}`}, off, stopAlert,
		{runTopic, true, `{"run":1}`}, startAlert,
		{runTopic, true, `{"run":0}`}, off, stopAlert,
	}
	if len(log) != len(want) {
		t.Fatalf("published %v", log)
	}
	for i := range want {
		if log[i] != want[i] {
			t.Errorf("message %d: %v, want %v", i, log[i], want[i])
		}
	}
}

func TestPIDAndReset(t *testing.T) {
	var log []sent
	pub := record(&log)
	pid := func(body string, want int) {
		post(func(w *httptest.ResponseRecorder) {
			pidHandler(pub)(w, httptest.NewRequest("POST", "/", strings.NewReader(body)))
		}, want, t)
	}
	pid(`{"kp":1.5,"ki":0,"kd":0.05}`, 204)
	pid(`{"kp":50,"ki":0,"kd":0}`, 400)
	pid(`{"kp":-1,"ki":0,"kd":0}`, 400)
	post(func(w *httptest.ResponseRecorder) { resetHandler(pub)(w, httptest.NewRequest("POST", "/", nil)) }, 204, t)

	want := []sent{{cmdTopic, false, `{"kp":1.500,"ki":0.000,"kd":0.050}`}, {cmdTopic, false, `{"reset":1}`}}
	if len(log) != 2 || log[0] != want[0] || log[1] != want[1] {
		t.Fatalf("published %v", log)
	}
}

func TestJoySpeed(t *testing.T) {
	var log []sent
	pub := record(&log)
	for body, want := range map[string]int{`{"speed":120}`: 204, `{"speed":5}`: 400, `{"speed":999}`: 400, `{}`: 400} {
		post(func(w *httptest.ResponseRecorder) {
			joySpeedHandler(pub)(w, httptest.NewRequest("POST", "/", strings.NewReader(body)))
		}, want, t)
	}
	if !slices.Equal(log, []sent{{cmdTopic, false, `{"speed":120}`}}) {
		t.Fatalf("published %v", log)
	}
}

func TestTrackingModeReachesGimbalAndTracker(t *testing.T) {
	var log []sent
	pub := record(&log)
	for _, mode := range []string{"auto", "off", "joystick"} {
		post(func(w *httptest.ResponseRecorder) {
			trackingHandler(pub)(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"mode":"`+mode+`"}`)))
		}, 204, t)
	}
	want := []sent{
		{modeTopic, true, `{"track":1}`}, {selectTopic, false, `{"mode":"auto"}`},
		{modeTopic, true, `{"track":0}`}, {selectTopic, false, `{"mode":"off"}`},
		{modeTopic, true, `{"track":2}`}, {selectTopic, false, `{"mode":"off"}`},
	}
	if !slices.Equal(log, want) {
		t.Fatalf("published %v, want %v", log, want)
	}
}
