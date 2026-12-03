package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTargetHandler(t *testing.T) {
	var log []sent
	frames := &frameStore{}
	h := targetHandler(record(&log), "gimbal/target", frames)
	click := func(body string, want int) {
		post(func(w *httptest.ResponseRecorder) { h(w, httptest.NewRequest("POST", "/", strings.NewReader(body))) }, want, t)
	}
	click(`{"ex":0}`, 400)
	click(`{"ex":2,"ey":0}`, 400)
	click(`nope`, 400)
	click(`{"ex":0.5,"ey":-1}`, 204) // no tracker: aim the gimbal
	frames.set([]byte("jpg"))
	click(`{"ex":0.5,"ey":-1}`, 204) // tracker running: lock the person there

	want := []sent{{"gimbal/target", false, `{"ex":0.500,"ey":-1.000}`}, {selectTopic, false, `{"x":0.750,"y":0.000}`}}
	if len(log) != 2 || log[0] != want[0] || log[1] != want[1] {
		t.Fatalf("published %v", log)
	}
}

func TestSnapshotServesTrackerFrame(t *testing.T) {
	frames := &frameStore{}
	h := snapshotHandler(frames, "")
	get := func(want int) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("GET", "/", nil))
		if w.Code != want {
			t.Fatalf("got %d, want %d", w.Code, want)
		}
		return w
	}
	get(503)
	frames.set([]byte("jpg"))
	if got := get(200).Body.String(); got != "jpg" {
		t.Fatalf("got %q", got)
	}
}
