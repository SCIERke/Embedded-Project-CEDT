package main

import (
	_ "embed"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/gin-gonic/gin"

	"github.com/SCIERke/Embedded-Project-CEDT/web/backend/internal/config"
)

//go:embed index.html
var page []byte

func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.Error("config", "error", err)
		os.Exit(1)
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: cfg.LogLevel})))

	// Connects in the background and keeps retrying, so the backend starts even if the broker is down.
	mq := mqtt.NewClient(mqtt.NewClientOptions().AddBroker(cfg.MQTTURL).SetClientID("backend").
		SetAutoReconnect(true).SetConnectRetry(true))
	mq.Connect()

	if cfg.ServerEnvironment != "dev" {
		gin.SetMode(gin.ReleaseMode)
	}
	cam := http.Client{Timeout: 3 * time.Second}
	r := gin.New()
	r.Use(gin.Recovery())

	r.GET("/", func(c *gin.Context) { c.Data(http.StatusOK, "text/html; charset=utf-8", page) })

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
