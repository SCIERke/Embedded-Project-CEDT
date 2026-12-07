package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"sync"
	"time"
)

const (
	clapTopic = "gateway/clap" // the gateway's microphone heard a clap
	envTopic  = "gateway/env"  // the gateway's DHT11 and water sensor
	micTopic  = "gateway/mic"  // loudness, for tuning
)

const telegramAPI = "https://api.telegram.org"

// clapLog is what the dashboard shows about the gateway's own sensors. It restarts empty with the backend.
type clapLog struct {
	mu    sync.Mutex
	count int
	last  time.Time
	env   []byte // latest {"water","temp","hum"}
	envAt time.Time
	mic   []byte // latest {"level","edges"}
	micAt time.Time
}

func (c *clapLog) setMic(payload []byte, now time.Time) {
	if !json.Valid(payload) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.mic, c.micAt = bytes.Clone(payload), now
}

func (c *clapLog) setEnv(payload []byte, now time.Time) {
	if !json.Valid(payload) {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.env, c.envAt = bytes.Clone(payload), now
}

func (c *clapLog) add(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.count++
	c.last = now
}

// ServeHTTP answers {"count","lastMs","env","envMs","mic","micMs"}; times are 0 and readings null before the first one.
func (c *clapLog) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	c.mu.Lock()
	defer c.mu.Unlock()
	ms := func(t time.Time) int64 {
		if t.IsZero() {
			return 0
		}
		return t.UnixMilli()
	}
	orNull := func(b []byte) []byte {
		if b == nil {
			return []byte("null")
		}
		return b
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintf(w, `{"count":%d,"lastMs":%d,"env":%s,"envMs":%d,"mic":%s,"micMs":%d}`,
		c.count, ms(c.last), orNull(c.env), ms(c.envAt), orNull(c.mic), ms(c.micAt))
}

// photo returns the tracker's latest frame, or else one JPEG from the camera node.
func photo(frames *frameStore, cameraURL string) ([]byte, error) {
	if jpg, ok := frames.fresh(); ok {
		return jpg, nil
	}
	client := http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(cameraURL + "/capture")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("camera answered %d", resp.StatusCode)
	}
	return io.ReadAll(io.LimitReader(resp.Body, 1<<20))
}

// sendPhoto posts a JPEG to the Telegram chat.
func sendPhoto(api, token, chat string, jpg []byte) error {
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("chat_id", chat)
	_ = form.WriteField("caption", "Clap detected")
	part, err := form.CreateFormFile("photo", "clap.jpg")
	if err != nil {
		return err
	}
	_, _ = part.Write(jpg)
	if err := form.Close(); err != nil {
		return err
	}
	client := http.Client{Timeout: 15 * time.Second}
	resp, err := client.Post(api+"/bot"+token+"/sendPhoto", form.FormDataContentType(), &body)
	if err != nil {
		var u *url.Error
		if errors.As(err, &u) {
			return u.Err // the URL holds the bot token: keep it out of the logs
		}
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("telegram answered %d", resp.StatusCode)
	}
	return nil
}
