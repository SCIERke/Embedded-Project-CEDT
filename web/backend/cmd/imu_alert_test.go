package main

import (
	"testing"
	"time"
)

func TestIMUFaultAlertsOncePerChange(t *testing.T) {
	var got []string
	m := newMonitor(func(s string) { got = append(got, s) })
	for _, imu := range []string{"1", "0", "0", "1", "1"} {
		m.seen([]byte(`{"node":"n1","imu":`+imu+`}`), time.Now())
	}
	if len(got) != 2 {
		t.Fatalf("want one fault and one recovery alert, got %q", got)
	}
}
