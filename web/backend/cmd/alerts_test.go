package main

import (
	"strings"
	"testing"
	"time"
)

func TestMonitor(t *testing.T) {
	var got []string
	m := newMonitor(func(s string) { got = append(got, s) })
	t0 := time.Now()
	at := func(s int) time.Time { return t0.Add(time.Duration(s) * time.Second) }

	m.seen([]byte(`{"node":"n1"}`), at(0))
	m.check(at(4))
	m.check(at(6))
	m.check(at(7)) // only once
	m.seen([]byte(`{"node":"n1"}`), at(8))

	m.tracker([]byte(`{"mode":"auto","id":3}`), at(10))
	m.tracker([]byte(`{"mode":"auto","id":null}`), at(11)) // too soon
	m.tracker([]byte(`{"mode":"auto","id":4}`), at(50))
	m.tracker([]byte(`{"mode":"auto","id":null}`), at(90))
	m.tracker([]byte(`{"mode":"manual","id":5}`), at(130))
	m.tracker([]byte(`{"mode":"off","id":null}`), at(170)) // switched off by the user

	want := []string{"n1 is offline", "n1 is back online", "person #3", "person #4", "target lost", "person #5"}
	if len(got) != len(want) {
		t.Fatalf("got %q", got)
	}
	for i := range want {
		if !strings.Contains(got[i], want[i]) {
			t.Errorf("alert %d: %q, want %q", i, got[i], want[i])
		}
	}
}
