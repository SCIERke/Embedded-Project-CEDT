package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/gin-gonic/gin"

	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/config"
)

const dataTopic = "gateway/data" // node messages forwarded by the gateway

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

func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.Error("config", "error", err)
		os.Exit(1)
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: cfg.LogLevel})))

	// Connects in the background and keeps retrying, so the backend starts even if the broker is down.
	data := newHub()
	mq := mqtt.NewClient(mqtt.NewClientOptions().AddBroker(cfg.MQTTURL).SetClientID("backend").
		SetAutoReconnect(true).SetConnectRetry(true).
		SetOnConnectHandler(func(c mqtt.Client) { // runs again after every reconnect
			t := c.Subscribe(dataTopic, 0, func(_ mqtt.Client, m mqtt.Message) { data.publish(m.Payload()) })
			if t.Wait() && t.Error() != nil {
				slog.Error("subscribe", "topic", dataTopic, "error", t.Error())
			}
		}))
	mq.Connect()

	if cfg.ServerEnvironment != "dev" {
		gin.SetMode(gin.ReleaseMode)
	}
	cam := http.Client{Timeout: 3 * time.Second}
	r := gin.New()
	r.Use(gin.Recovery())

	r.StaticFile("/", filepath.Join(cfg.StaticDir, "index.html"))

	// Live node data as Server-Sent Events.
	r.GET("/events", func(c *gin.Context) {
		ch, unsubscribe := data.subscribe()
		defer unsubscribe()
		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Writer.Flush()
		for {
			select {
			case msg := <-ch:
				if _, err := fmt.Fprintf(c.Writer, "data: %s\n\n", msg); err != nil {
					return
				}
				c.Writer.Flush()
			case <-c.Request.Context().Done():
				return
			}
		}
	})

	// One camera frame for the click UI.
	r.GET("/snapshot", func(c *gin.Context) {
		if cfg.CameraURL == "" {
			c.String(http.StatusServiceUnavailable, "SERVER_CAMERA_URL not set")
			return
		}
		resp, err := cam.Get(cfg.CameraURL + "/capture")
		if err != nil || resp.StatusCode != http.StatusOK {
			c.String(http.StatusBadGateway, "camera unavailable")
			return
		}
		defer resp.Body.Close()
		c.Header("Cache-Control", "no-store")
		c.DataFromReader(http.StatusOK, resp.ContentLength, "image/jpeg", resp.Body, nil)
	})

	r.POST("/click", func(c *gin.Context) {
		var in struct {
			X *float64 `json:"x" binding:"required,gte=0,lte=1"`
			Y *float64 `json:"y" binding:"required,gte=0,lte=1"`
		}
		if err := c.ShouldBindJSON(&in); err != nil {
			c.String(http.StatusBadRequest, "want {\"x\":0..1,\"y\":0..1}")
			return
		}
		if !mq.IsConnectionOpen() {
			c.String(http.StatusServiceUnavailable, "mqtt broker unreachable")
			return
		}
		mq.Publish(cfg.TargetTopic, 0, false, fmt.Sprintf(`{"ex":%.3f,"ey":%.3f}`, (*in.X-0.5)*2, (*in.Y-0.5)*2))
		c.Status(http.StatusNoContent)
	})

	slog.Info("listening", "addr", cfg.Listen)
	if err := r.Run(cfg.Listen); err != nil {
		slog.Error("server", "error", err)
		os.Exit(1)
	}
}
