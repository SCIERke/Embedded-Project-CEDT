package main

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"
)

const (
	notifyTopic   = "notify"        // the gateway forwards this to Telegram
	stateTopic    = "tracker/state" // {"mode","id"}, published by the tracker on change
	offlineAfter  = 5 * time.Second // the node publishes every 200 ms
	trackAlertGap = 30 * time.Second
)

// monitor turns events into notifications. Alerts about nodes can't be delivered while the
// gateway itself is down, because the gateway is what sends them.
type monitor struct {
	mu             sync.Mutex
	notify         func(string) // must not block
	lastSeen       map[string]time.Time
	offline        map[string]bool
	imuFault       map[string]bool
	following      bool
	lastTrackAlert time.Time
}

func newMonitor(notify func(string)) *monitor {
	return &monitor{notify: notify, lastSeen: map[string]time.Time{}, offline: map[string]bool{}, imuFault: map[string]bool{}}
}

// seen records a telemetry message.
func (m *monitor) seen(payload []byte, now time.Time) {
	var p struct {
		Node string
		IMU  *int // 0 = the node reports its IMU is not answering
	}
	if json.Unmarshal(payload, &p) != nil || p.Node == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.offline[p.Node] {
		delete(m.offline, p.Node)
		m.notify("Node " + p.Node + " is back online")
	}
	m.lastSeen[p.Node] = now
	if p.IMU != nil && (*p.IMU == 0) != m.imuFault[p.Node] {
		m.imuFault[p.Node] = *p.IMU == 0
		if *p.IMU == 0 {
			m.notify("Node " + p.Node + ": IMU fault, check the MPU6050 wires")
		} else {
			m.notify("Node " + p.Node + ": IMU back to normal")
		}
	}
}

// check reports nodes that went quiet, once each.
func (m *monitor) check(now time.Time) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for node, at := range m.lastSeen {
		if !m.offline[node] && now.Sub(at) > offlineAfter {
			m.offline[node] = true
			m.notify("Node " + node + " is offline (no data: node, gateway or WiFi down)")
		}
	}
}

// tracker reports a target being acquired or lost, at most one alert per trackAlertGap.
func (m *monitor) tracker(payload []byte, now time.Time) {
	var s struct {
		Mode string
		ID   *int
	}
	if json.Unmarshal(payload, &s) != nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	following := s.ID != nil
	if following == m.following {
		return
	}
	m.following = following
	if s.Mode == "off" || now.Sub(m.lastTrackAlert) < trackAlertGap { // "off" was the user's own action
		return
	}
	m.lastTrackAlert = now
	if following {
		m.notify(fmt.Sprintf("Tracking person #%d", *s.ID))
	} else {
		m.notify("Tracking: target lost")
	}
}

func (m *monitor) run(ctx context.Context) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case now := <-tick.C:
			m.check(now)
		case <-ctx.Done():
			return
		}
	}
}
