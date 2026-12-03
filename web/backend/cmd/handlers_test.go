package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestTargetHandler(t *testing.T) {
	var sent string
	h := targetHandler(func(m string) bool { sent = m; return true })
	for body, want := range map[string]int{
		`{"ex":0.5,"ey":-1}`: 204,
		`{"ex":0}`:           400,
		`{"ex":2,"ey":0}`:    400,
		`nope`:               400,
	} {
		w := httptest.NewRecorder()
		h(w, httptest.NewRequest("POST", "/", strings.NewReader(body)))
		if w.Code != want {
			t.Errorf("%s: got %d, want %d", body, w.Code, want)
		}
	}
	if sent != `{"ex":0.500,"ey":-1.000}` {
		t.Errorf("sent %q", sent)
	}
}
