package main

import (
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestCameraStream(t *testing.T) {
	frames := &frameStore{}
	s := httptest.NewServer(cameraStreamHandler(frames, 300*time.Millisecond))
	defer s.Close()

	resp, err := http.Get(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("without a tracker: status %d, want 503", resp.StatusCode)
	}

	frames.set([]byte("one"))
	resp, err = http.Get(s.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	_, params, err := mime.ParseMediaType(resp.Header.Get("Content-Type"))
	if err != nil {
		t.Fatal(err)
	}
	parts := multipart.NewReader(resp.Body, params["boundary"])
	for i, want := range []string{"one", "two", "three"} {
		if i > 0 {
			frames.set([]byte(want))
		}
		part, err := parts.NextPart()
		if err != nil {
			t.Fatalf("frame %q: %v", want, err)
		}
		got := make([]byte, len(want)) // by length: the part only "ends" once the next boundary arrives
		if _, err := io.ReadFull(part, got); err != nil || string(got) != want {
			t.Fatalf("frame = %q (%v), want %q", got, err, want)
		}
	}

	start := time.Now()
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("stream stayed open %v after the frames stopped", d)
	}
}
