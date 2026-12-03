package main

import "testing"

func TestHubPublish(t *testing.T) {
	h := newHub()
	ch, unsubscribe := h.subscribe()

	h.publish([]byte("not json"))
	h.publish([]byte("{\n\"node\": \"n1\"\n}"))
	if got := <-ch; got != `{"node":"n1"}` {
		t.Fatalf("got %q", got)
	}

	for range 100 { // a stalled browser must not block the MQTT callback
		h.publish([]byte(`{}`))
	}

	unsubscribe()
	if len(h.subs) != 0 {
		t.Fatal("subscriber not removed")
	}
}
