#include <WiFi.h>
#include <WebServer.h>
#include <esp_camera.h>
#include <proj_wifi.h>

#define SERIAL_BAUDRATE 115200

// ponytail: lower TX power trades WiFi range for smaller current peaks (brownout, issue #16).
// Default is WIFI_POWER_19_5dBm; raise it once the supply is solid, if range is a problem.
#define CAM_TX_POWER   WIFI_POWER_11dBm
#define CAM_FRAME_SIZE FRAMESIZE_VGA   // 640x480, the width the tracker and dashboard use; FRAMESIZE_QVGA draws less

// ---- AI-Thinker ESP32-CAM with the bundled OV2640 ----
#define PIN_PWDN  32
#define PIN_RESET -1
#define PIN_XCLK   0
#define PIN_SIOD  26
#define PIN_SIOC  27
#define PIN_D0     5   // D0..D7 = Y2..Y9
#define PIN_D1    18
#define PIN_D2    19
#define PIN_D3    21
#define PIN_D4    36
#define PIN_D5    39
#define PIN_D6    34
#define PIN_D7    35
#define PIN_VSYNC 25
#define PIN_HREF  23
#define PIN_PCLK  22

static bool cameraBegin() {
  camera_config_t c = {};
  c.ledc_channel = LEDC_CHANNEL_0;
  c.ledc_timer = LEDC_TIMER_0;
  c.pin_d0 = PIN_D0; c.pin_d1 = PIN_D1; c.pin_d2 = PIN_D2; c.pin_d3 = PIN_D3;
  c.pin_d4 = PIN_D4; c.pin_d5 = PIN_D5; c.pin_d6 = PIN_D6; c.pin_d7 = PIN_D7;
  c.pin_xclk = PIN_XCLK; c.pin_pclk = PIN_PCLK; c.pin_vsync = PIN_VSYNC; c.pin_href = PIN_HREF;
  c.pin_sccb_sda = PIN_SIOD; c.pin_sccb_scl = PIN_SIOC;
  c.pin_pwdn = PIN_PWDN; c.pin_reset = PIN_RESET;
  c.xclk_freq_hz = 20000000;
  c.pixel_format = PIXFORMAT_JPEG;   // the sensor encodes, so the ESP32 does far less work per frame
  c.frame_size = CAM_FRAME_SIZE;
  c.jpeg_quality = 12;               // 0..63, lower = better quality and bigger frames
  c.fb_count = 2;
  c.grab_mode = CAMERA_GRAB_LATEST;  // newest frame, less lag
  return esp_camera_init(&c) == ESP_OK;
}

WebServer server(81);

void handleStream() {
  WiFiClient client = server.client();
  client.print("HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=f\r\n\r\n");
  while (client.connected()) {
    camera_fb_t *fb = esp_camera_fb_get();
    if (!fb) continue;
    client.printf("--f\r\nContent-Type: image/jpeg\r\nContent-Length: %u\r\n\r\n", (unsigned)fb->len);
    client.write(fb->buf, fb->len);
    client.print("\r\n");
    esp_camera_fb_return(fb);
  }
}

void handleCapture() {   // one JPEG, for the dashboard click-to-track snapshot
  camera_fb_t *fb = esp_camera_fb_get();
  if (!fb) { server.send(503, "text/plain", "no frame"); return; }
  server.send_P(200, "image/jpeg", (const char *)fb->buf, fb->len);
  esp_camera_fb_return(fb);
}

void setup() {
  Serial.begin(SERIAL_BAUDRATE);
  if (!cameraBegin()) {
    Serial.println("Camera init failed: reseat the ribbon cable, check the board is an AI-Thinker ESP32-CAM");
    while (true) delay(1000);
  }
  WiFi.mode(WIFI_STA);              // starts the radio, so TX power applies before the first connect
  WiFi.setTxPower(CAM_TX_POWER);
  if (!wifiBegin()) Serial.println("WiFi not connected yet, will keep retrying");
  server.on("/stream", handleStream);
  server.on("/capture", handleCapture);
  server.begin();
  Serial.printf("Stream: http://%s:81/stream\n", WiFi.localIP().toString().c_str());
}

void loop() {
  wifiLoop();
  server.handleClient();
}
