package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

const (
	frameTopic  = "camera/frame"   // annotated JPEGs from the tracker
	selectTopic = "tracker/select" // {"x","y"} click or {"mode":"auto"|"off"}
	frameMaxAge = 3 * time.Second  // older than this: the tracker is not running
)

type frameStore struct {
	mu   sync.Mutex
	jpg  []byte
	at   time.Time
	next chan struct{} // closed when a newer frame arrives
}

func (f *frameStore) set(jpg []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.jpg, f.at = bytes.Clone(jpg), time.Now()
	if f.next != nil {
		close(f.next)
		f.next = nil
	}
}

// watch returns a channel that closes on the next frame.
func (f *frameStore) watch() <-chan struct{} {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.next == nil {
		f.next = make(chan struct{})
	}
	return f.next
}

// fresh returns the latest tracker frame, if there is a recent one.
func (f *frameStore) fresh() ([]byte, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.jpg, len(f.jpg) > 0 && time.Since(f.at) < frameMaxAge
}

// snapshotHandler serves the tracker's latest frame, or else one JPEG from the camera node.
// (The camera node can't answer while the tracker is reading its stream.)
func snapshotHandler(frames *frameStore, cameraURL string) http.HandlerFunc {
	cam := http.Client{Timeout: 3 * time.Second}
	return func(w http.ResponseWriter, r *http.Request) {
		send := func(body io.Reader) {
			w.Header().Set("Content-Type", "image/jpeg")
			w.Header().Set("Cache-Control", "no-store")
			_, _ = io.Copy(w, body)
		}
		if jpg, ok := frames.fresh(); ok {
			send(bytes.NewReader(jpg))
			return
		}
		if cameraURL == "" {
			http.Error(w, "no tracker frames and SERVER_CAMERA_URL not set", http.StatusServiceUnavailable)
			return
		}
		resp, err := cam.Get(cameraURL + "/capture")
		if err != nil {
			http.Error(w, "camera unavailable", http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			http.Error(w, "camera unavailable", http.StatusBadGateway)
			return
		}
		send(resp.Body)
	}
}

// cameraStreamHandler sends every new tracker frame as MJPEG. A slow client skips to the newest frame.
// The stream ends once frames stop, so a client never takes an old picture for a live one.
func cameraStreamHandler(frames *frameStore, maxGap time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		next := frames.watch() // before reading, so a frame arriving in between isn't missed
		jpg, ok := frames.fresh()
		if !ok {
			http.Error(w, "no tracker frames", http.StatusServiceUnavailable)
			return
		}
		w.Header().Set("Content-Type", "multipart/x-mixed-replace; boundary=frame")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Accel-Buffering", "no") // nginx: pass each frame on at once
		out := http.NewResponseController(w)
		for {
			_, err := fmt.Fprintf(w, "--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n%s\r\n", len(jpg), jpg)
			if err != nil || out.Flush() != nil {
				return
			}
			select {
			case <-next:
				next = frames.watch()
				jpg, _ = frames.fresh()
			case <-time.After(maxGap):
				return
			case <-r.Context().Done():
				return
			}
		}
	}
}

// trackingHandler picks the gimbal's mode: "off" = stabilise, "auto" = follow a person, "joystick" = manual.
func trackingHandler(pub publishFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct{ Mode string }
		err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in)
		track, ok := map[string]string{"off": "0", "auto": "1", "joystick": "2"}[in.Mode]
		if err != nil || !ok {
			http.Error(w, `want {"mode":"auto"|"off"|"joystick"}`, http.StatusBadRequest)
			return
		}
		follow := "off" // the tracker only follows in "auto"
		if in.Mode == "auto" {
			follow = "auto"
		}
		// retained, so a rebooted gimbal stays in the chosen mode
		reply(w, pub(modeTopic, true, `{"track":`+track+`}`) && pub(selectTopic, false, `{"mode":"`+follow+`"}`))
	}
}
