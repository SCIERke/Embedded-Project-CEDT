package telemetry

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSetLatestKeepsServoAngles(t *testing.T) {
	s := NewIngestionService(nil)
	if err := s.SetLatest([]byte(`{"node":"n1","seq":3,"roll":1,"sr":91}`)); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	s.LatestHandler()(w, httptest.NewRequest("GET", "/", nil))
	for _, want := range []string{`"node_id":"n1"`, `"roll":1`, `"sr":91`} {
		if !strings.Contains(w.Body.String(), want) {
			t.Errorf("missing %s in %s", want, w.Body)
		}
	}
}
