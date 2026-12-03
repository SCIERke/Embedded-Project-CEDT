package telemetry

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/config"
	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/storage"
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

func TestHTTPIngestMatchesGatewayData(t *testing.T) {
	var line string
	db := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		line = string(b)
		w.WriteHeader(http.StatusNoContent)
	}))
	defer db.Close()
	influx, err := storage.NewInfluxClient(config.Config{InfluxURL: db.URL, InfluxBucket: "gimbal"})
	if err != nil {
		t.Fatal(err)
	}
	s := NewIngestionService(influx)
	var streamed string
	s.OnPayload = func(raw []byte) { streamed = string(raw) }

	w := httptest.NewRecorder()
	s.HTTPHandler()(w, httptest.NewRequest("POST", "/", strings.NewReader(`{"node_id":"n9","orientation":{"roll":2,"pitch":3,"yaw":4},"sr":91}`)))
	if w.Code != http.StatusAccepted {
		t.Fatalf("status %d: %s", w.Code, w.Body)
	}
	for _, want := range []string{"gimbal,node=n9 ", "roll=2.0", "sr=91.0"} {
		if !strings.Contains(line, want) {
			t.Errorf("influx line missing %q: %s", want, line)
		}
	}
	for _, want := range []string{`"node":"n9"`, `"roll":2`} {
		if !strings.Contains(streamed, want) {
			t.Errorf("stream missing %s: %s", want, streamed)
		}
	}
}
