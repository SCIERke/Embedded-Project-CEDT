#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <proj_wifi.h>
#include <proj_mqtt.h>
#include <proj_utils.h>
#include <secrets.h>   // TELEGRAM_BOT_* / INFLUX_URL / INFLUX_DB (make firmware-secrets)

#define NOTIFY_TOPIC "notify"     // anything published here (plain text) is forwarded to Telegram
#define NOTIFY_MIN_MS 3000        // Telegram allows ~1 msg/s per chat; stay well under it
#define NOTIFY_MAX_LEN 200
#define DATA_TOPIC "nodes/+/data"   // {"node","seq","roll","pitch","yaw","sr","sp","sy"}; node id is taken from the topic
#define FORWARD_TOPIC "gateway/data"  // valid node messages, republished for the web backend
#define FLUSH_MS 1000
#define BATCH_MAX 2000              // bytes of line protocol; beyond this new points are dropped

String pending;                   // set by onMessage(), sent from loop(): HTTPS must not run inside the MQTT callback
String batch;                     // InfluxDB line protocol, one POST per FLUSH_MS
uint32_t lastSent, lastFlush;

String urlEncode(const String &s) {
  String o;
  for (char c : s) {
    if (isalnum((unsigned char)c)) { o += c; continue; }
    char b[4];
    snprintf(b, sizeof b, "%%%02X", (uint8_t)c);
    o += b;
  }
  return o;
}

bool telegramSend(const String &text) {
  WiFiClientSecure tls;
  tls.setInsecure();   // ponytail: no certificate check; pin api.telegram.org's root CA before real deployment
  HTTPClient http;
  http.setTimeout(5000);
  if (!http.begin(tls, "https://api.telegram.org/bot" TELEGRAM_BOT_TOKEN "/sendMessage")) return false;
  http.addHeader("Content-Type", "application/x-www-form-urlencoded");
  int code = http.POST("chat_id=" TELEGRAM_CHAT_ID "&text=" + urlEncode(text));
  http.end();
  Serial.printf("telegram -> %d\n", code);
  return code == 200;
}

bool influxWrite(const String &lines) {
  HTTPClient http;
  http.setTimeout(3000);
  if (!http.begin(INFLUX_URL "/api/v3/write_lp?db=" INFLUX_DB)) return false;   // plain http (dev); https needs a WiFiClientSecure
  int code = http.POST(lines);
  http.end();
  Serial.printf("influx -> %d\n", code);
  return code == 204;
}

bool onData(const char *topic, const char *json) {
  const char *s = strchr(topic, '/');
  const char *e = s ? strchr(++s, '/') : nullptr;
  float roll, pitch, yaw, sr, sp, sy, seq;
  if (!e || !jsonNum(json, "\"roll\"", roll) || !jsonNum(json, "\"pitch\"", pitch) ||
      !jsonNum(json, "\"yaw\"", yaw) || !jsonNum(json, "\"sr\"", sr) || !jsonNum(json, "\"sp\"", sp) ||
      !jsonNum(json, "\"sy\"", sy) || !jsonNum(json, "\"seq\"", seq)) return false;
  char line[192];   // no timestamp: InfluxDB stamps it on arrival
  snprintf(line, sizeof line, "gimbal,node=%.*s roll=%.2f,pitch=%.2f,yaw=%.2f,sr=%.2f,sp=%.2f,sy=%.2f,seq=%ui\n", (int)(e - s), s, roll, pitch, yaw, sr, sp, sy, (unsigned)seq);
  if (batch.length() + strlen(line) < BATCH_MAX) batch += line;
  return true;
}

void onMessage(const char *topic, const uint8_t *payload, unsigned int len) {
  if (strcmp(topic, NOTIFY_TOPIC) != 0) {
    char buf[192];
    len = min(len, (unsigned int)sizeof(buf) - 1);
    memcpy(buf, payload, len);
    buf[len] = 0;
    if (onData(topic, buf)) mqttPublish(FORWARD_TOPIC, buf);   // topic is invalid after publishing (shared buffer)
    return;
  }
  pending = "";
  pending.concat((const char *)payload, min(len, (unsigned int)NOTIFY_MAX_LEN));   // latest message wins
}

void setup() {
  Serial.begin(115200);
  wifiBegin();
  mqttBegin("gateway", onMessage);
  mqttSubscribe(NOTIFY_TOPIC);
  mqttSubscribe(DATA_TOPIC);
  pending = "Gateway online";
}

void loop() {
  wifiLoop();
  mqttLoop();

  // ponytail: no store-and-forward; a failed POST drops the batch. Buffer to flash when we do E4.
  if (batch.length() && WiFi.status() == WL_CONNECTED && millis() - lastFlush > FLUSH_MS) {
    influxWrite(batch);
    batch = "";
    lastFlush = millis();
  }

  // ponytail: no retry/queue; a failed send or a message arriving inside the rate window is dropped
  if (pending.length() && WiFi.status() == WL_CONNECTED && millis() - lastSent > NOTIFY_MIN_MS) {
    telegramSend(pending);
    pending = "";
    lastSent = millis();
  }
}
