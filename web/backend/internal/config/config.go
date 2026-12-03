package config

import (
	"log/slog"

	"github.com/caarlos0/env/v11"
	"github.com/joho/godotenv"
)

type Config struct {
	Listen            string     `env:"SERVER_LISTEN" envDefault:":8000"`
	LogLevel          slog.Level `env:"SERVER_LOG_LEVEL" envDefault:"info"`
	ServerEnvironment string     `env:"SERVER_ENVIRONMENT" envDefault:"dev"`

	MQTTURL     string `env:"SERVER_MQTT_URL" envDefault:"tcp://localhost:1883"`
	TargetTopic string `env:"SERVER_TARGET_TOPIC" envDefault:"gimbal/target"` // the gimbal's cmd topic
	StaticDir   string `env:"SERVER_STATIC_DIR" envDefault:"../frontend"`
	CameraURL   string `env:"SERVER_CAMERA_URL"` // e.g. http://<esp32-cam-ip>:81 (serves /capture)
}

func Load() (Config, error) {
	_ = godotenv.Load() // optional: in Docker the env comes from compose
	return env.ParseAs[Config]()
}
