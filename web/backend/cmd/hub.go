package main

import (
	"bytes"
	"encoding/json"
	"sync"
)

// hub fans MQTT messages out to the connected browsers.
type hub struct {
	mu   sync.Mutex
	subs map[chan string]struct{}
}

func newHub() *hub { return &hub{subs: map[chan string]struct{}{}} }

func (h *hub) subscribe() (chan string, func()) {
	ch := make(chan string, 16)
	h.mu.Lock()
	defer h.mu.Unlock()
	h.subs[ch] = struct{}{}
	return ch, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		delete(h.subs, ch)
	}
}

// publish drops invalid JSON, and drops messages for browsers that can't keep up.
func (h *hub) publish(payload []byte) {
	var b bytes.Buffer
	if json.Compact(&b, payload) != nil { // also strips newlines, which would break SSE framing
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- b.String():
		default:
		}
	}
}
