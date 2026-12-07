#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <DHT.h>
#include <atomic>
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
#define MIC_PIN 27                  // LM393 sound sensor DO; turn its trimpot to set how loud a clap must be
#define CLAP_TOPIC "gateway/clap"   // the backend answers with a photo on Telegram
#define CLAP_GAP_MS 3000            // at most one photo per this long
#define DHT_PIN 26                  // DHT11 data
#define ENV_TOPIC "gateway/env"     // {"water","temp","hum"} for the dashboard
#define MIC_AO_PIN 35               // LM393 sound sensor AO; analog pins must be ADC1, ADC2 doesn't work with WiFi on
#define WATER_PIN 34                // water level sensor signal
#define MIC_TOPIC "gateway/mic"     // {"level","edges"}: for tuning the sensor on the dashboard
#define MIC_MS 100
#define CLAP_LEVEL 80               // AO swing that also takes a photo, whatever the trimpot says (mic level on the dashboard)
#define ENV_MS 2000                 // the DHT11 can't be read faster than once a second
#define BATCH_MAX 2000              // bytes of line protocol; beyond this new points are dropped

String pending;                   // set by onMessage(), sent from loop(): HTTPS must not run inside the MQTT callback
String batch;                     // InfluxDB line protocol, one POST per FLUSH_MS
uint32_t lastSent, lastFlush;
volatile bool heard;              // set by the mic ISR, handled in loop()
volatile uint32_t edges;          // how often DO switched, so the dashboard can show what the trimpot does

void IRAM_ATTR onSound() { heard = true; edges = edges + 1; }
DHT dht(DHT_PIN, DHT11);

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

// The POST can block for seconds, so it runs in its own task and loop() keeps listening to the microphone.
// loop() fills `outgoing` only while `sending` is false; the task owns it while true.
String outgoing;
std::atomic<bool> sending{false};

void influxTask(void *) {
  for (;;) {
    if (sending) {
      influxWrite(outgoing);
      sending = false;
    }
    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

bool onData(const char *topic, const char *json) {
  const char *s = strchr(topic, '/');
  const char *e = s ? strchr(++s, '/') : nullptr;
  float roll, pitch, yaw, sr, sp, sy, seq;
  if (!e || !jsonNum(json, "\"roll\"", roll) || !jsonNum(json, "\"pitch\"", pitch) ||
      !jsonNum(json, "\"yaw\"", yaw) || !jsonNum(json, "\"sr\"", sr) || !jsonNum(json, "\"sp\"", sp) ||
      !jsonNum(json, "\"sy\"", sy) || !jsonNum(json, "\"seq\"", seq)) return false;
  char joy[32] = "";   // only nodes with a joystick send these
  float jx, jy;
  if (jsonNum(json, "\"jx\"", jx) && jsonNum(json, "\"jy\"", jy)) snprintf(joy, sizeof joy, ",jx=%di,jy=%di", (int)jx, (int)jy);
  char line[224];   // no timestamp: InfluxDB stamps it on arrival
  snprintf(line, sizeof line, "gimbal,node=%.*s roll=%.2f,pitch=%.2f,yaw=%.2f,sr=%.2f,sp=%.2f,sy=%.2f,seq=%ui%s\n", (int)(e - s), s, roll, pitch, yaw, sr, sp, sy, (unsigned)seq, joy);
  if (batch.length() + strlen(line) < BATCH_MAX) batch += line;
  return true;
}

void onMessage(const char *topic, const uint8_t *payload, unsigned int len) {
  if (strcmp(topic, NOTIFY_TOPIC) != 0) {
    char buf[256];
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
  xTaskCreate(influxTask, "influx", 8192, nullptr, 1, nullptr);
  mqttBegin("gateway", onMessage);
  mqttSubscribe(NOTIFY_TOPIC);
  mqttSubscribe(DATA_TOPIC);
  pending = "Gateway online";
  dht.begin();
  pinMode(MIC_PIN, INPUT_PULLUP);   // pullup: an unplugged sensor stays quiet
  attachInterrupt(digitalPinToInterrupt(MIC_PIN), onSound, CHANGE);   // CHANGE: modules differ in polarity
}

void loop() {
  wifiLoop();
  mqttLoop();

  // ponytail: any loud sound counts, not only a clap; classify the audio if false triggers matter
  static uint32_t lastClap;
  if (heard) {
    heard = false;
    if ((!lastClap || millis() - lastClap > CLAP_GAP_MS) && mqttPublish(CLAP_TOPIC, "{}")) {
      lastClap = millis();
      Serial.println("clap");
      if (batch.length() < BATCH_MAX - 32) batch += "sound,node=gateway clap=1i\n";
    }
  }

  // loudness = swing of the analog signal over the window. The trimpot moves only the DO threshold, not this.
  static uint32_t lastMic, edgesSent;
  static int lo = 4095, hi = 0, loudest = 0;
  // median of 3: drops single-reading ADC spikes, which a peak-to-peak measure would otherwise keep
  int s1 = analogRead(MIC_AO_PIN), s2 = analogRead(MIC_AO_PIN), s3 = analogRead(MIC_AO_PIN);
  int sample = max(min(s1, s2), min(max(s1, s2), s3));
  lo = min(lo, sample);
  hi = max(hi, sample);
  if (hi - lo >= CLAP_LEVEL) heard = true;   // handled like the DO interrupt on the next pass
  if (millis() - lastMic > MIC_MS) {
    lastMic = millis();
    int level = hi - lo;
    loudest = max(loudest, level);
    uint32_t n = edges;
    char m[48];
    snprintf(m, sizeof m, "{\"level\":%d,\"edges\":%lu}", level, (unsigned long)(n - edgesSent));
    mqttPublish(MIC_TOPIC, m);
    edgesSent = n;
    lo = 4095;
    hi = 0;
  }

  static uint32_t lastEnv;
  if (millis() - lastEnv > ENV_MS) {
    lastEnv = millis();
    // ponytail: the water probe is always powered and will corrode; feed it from a GPIO if it has to last
    int water = analogRead(WATER_PIN);   // 0 = dry, higher = more of the probe under water
    float temp = dht.readTemperature(), hum = dht.readHumidity();
    char dhtJson[40] = "", dhtLine[40] = "";   // left empty when the DHT11 fails, so water still gets through
    if (isnan(temp) || isnan(hum)) {
      Serial.println("DHT11 read failed");
    } else {
      snprintf(dhtJson, sizeof dhtJson, ",\"temp\":%.1f,\"hum\":%.1f", temp, hum);
      snprintf(dhtLine, sizeof dhtLine, ",temp=%.1f,hum=%.1f", temp, hum);
    }
    char b[96];
    snprintf(b, sizeof b, "{\"water\":%d%s}", water, dhtJson);
    mqttPublish(ENV_TOPIC, b);
    if (batch.length() < BATCH_MAX - sizeof b) {
      snprintf(b, sizeof b, "env,node=gateway water=%di,mic=%di%s\n", water, loudest, dhtLine);
      batch += b;
    }
    loudest = 0;
  }

  // ponytail: no store-and-forward; a failed POST drops the batch. Buffer to flash when we do E4.
  if (!sending && batch.length() && WiFi.status() == WL_CONNECTED && millis() - lastFlush > FLUSH_MS) {
    outgoing = batch;
    sending = true;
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
