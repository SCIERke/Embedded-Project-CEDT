#include <Wire.h>
#include <Adafruit_PWMServoDriver.h>
#include "src/mpu.h"
#include "src/motor.h"
#include <proj_wifi.h>
#include <proj_mqtt.h>
#include <proj_utils.h>

#define SERIAL_BAUDRATE 115200
#define WIRE_CLOCK 400000
#define TARGET_TOPIC "gimbal/target"
#define CMD_TOPIC "gimbal/cmd"   // {"kp","ki","kd"} or {"reset":1}
#define RUN_TOPIC "gimbal/run"   // {"run":0|1}, retained, so a rebooted gimbal stays stopped
#define NODE_ID "n1"
#define DATA_TOPIC "nodes/" NODE_ID "/data"   // gateway subscribes nodes/+/data
#define PUBLISH_MS 200

// ---- Tuning knobs ----
// PCA9685 channel per axis, mechanical direction (+1/-1), servo trim (deg, level = 90 + trim)
struct Axis { uint8_t ch; float dir, trim; };
Axis axRoll  = {0, +1, 0};
Axis axPitch = {1, +1, 0};
Axis axYaw   = {2, +1, 0};

float Kp = 1.5f, Ki = 0.0f, Kd = 0.05f;
const float I_MAX = 30.0f;    // anti-windup clamp (deg of servo travel)
const float OUT_MAX = 60.0f;  // servo swing limit around centre (deg)

float iRoll, iPitch, iYaw;   // integral term per axis

// ---- Person tracking ----
const float HFOV = 60.0f, VFOV = 45.0f;

const float TRACK_SIGN_YAW = +1, TRACK_SIGN_PITCH = +1;
const float TARGET_MAX = 45.0f;
const float TRACK_GAIN = 0.6f;             // share of the tracker error applied per frame; lower if it overshoots
const uint32_t TARGET_TIMEOUT_MS = 2000;   // tracker went quiet -> return to centre
const float KP_MAX = 5.0f, KI_MAX = 0.5f, KD_MAX = 0.5f;   // limits for gains received over MQTT

float yawTarget, pitchTarget;
bool running = true;     // false = no new servo commands, so the servos hold where they are
bool tracking = false;   // last target came from the tracker (it carries an "id"), so it can time out
uint32_t lastTarget;

Angles angles = {0, 0, 0};
uint32_t lastMicros;

void zeroGimbal() {
  angles = {0, 0, 0};
  iRoll = iPitch = iYaw = 0;
  yawTarget = pitchTarget = 0;
  tracking = false;
}

void setRunning(bool run) {
  if (run == running) return;
  running = run;
  iRoll = iPitch = iYaw = 0;
  yawTarget = pitchTarget = 0;
  tracking = false;
  Serial.println(run ? "RUNNING" : "STOPPED (servos hold position)");
}

void onMessage(const char *topic, const uint8_t *payload, unsigned int len) {
  char buf[96];
  len = min(len, (unsigned int)sizeof(buf) - 1);
  memcpy(buf, payload, len);
  buf[len] = 0;

  if (strcmp(topic, RUN_TOPIC) == 0) {
    float run;
    if (jsonNum(buf, "\"run\"", run)) setRunning(run != 0);
    return;
  }

  if (strcmp(topic, CMD_TOPIC) == 0) {
    float reset, p, i, d;
    if (jsonNum(buf, "\"reset\"", reset)) {
      if (reset != 0) zeroGimbal();
    } else if (jsonNum(buf, "\"kp\"", p) && jsonNum(buf, "\"ki\"", i) && jsonNum(buf, "\"kd\"", d)) {
      Kp = constrain(p, 0.0f, KP_MAX);   // not saved: a reboot restores the defaults above
      Ki = constrain(i, 0.0f, KI_MAX);
      Kd = constrain(d, 0.0f, KD_MAX);
      iRoll = iPitch = iYaw = 0;
      Serial.printf("Kp %.3f Ki %.3f Kd %.3f\n", Kp, Ki, Kd);
    }
    return;
  }

  float ex, ey, id;
  if (!running || !jsonNum(buf, "\"ex\"", ex) || !jsonNum(buf, "\"ey\"", ey)) return;
  tracking = jsonNum(buf, "\"id\"", id);   // a manual aim has no id and stays until replaced
  lastTarget = millis();
  float gain = tracking ? TRACK_GAIN : 1.0f;
  ex *= gain;
  ey *= gain;

  yawTarget   = constrain(angles.yaw   + TRACK_SIGN_YAW   * ex * HFOV / 2, -TARGET_MAX, TARGET_MAX);
  pitchTarget = constrain(angles.pitch + TRACK_SIGN_PITCH * ey * VFOV / 2, -TARGET_MAX, TARGET_MAX);
}

// returns the commanded servo angle (hobby servos give no position feedback)
float pid(float target, float &i, const Axis &ax, float angle, float rate, float dt) {
  float err = target - angle; // Need to change to target
  i = constrain(i + Ki * err * dt, -I_MAX, I_MAX);
  float u = constrain(Kp * err + i - Kd * rate, -OUT_MAX, OUT_MAX);
  float servo = constrain(90.0f + ax.trim + ax.dir * u, 0.0f, 180.0f);
  servoWrite(ax.ch, servo);
  return servo;
}

void handleSerial() {
  if (!Serial.available()) return;
  char c = Serial.read();

  if (c == 'r') {
    zeroGimbal();
    return;
  }

  if (c == 's' || c == 'g') {   // stop / go, works without WiFi
    setRunning(c == 'g');
    return;
  }

  if (c != 'p' && c != 'i' && c != 'd') return;   // skips '\n': parseFloat would block 1 s waiting for a number
  float v = Serial.parseFloat();

  if (c == 'p') Kp = v; else if (c == 'i') Ki = v; else Kd = v;

  Serial.printf("Kp %.3f Ki %.3f Kd %.3f\n", Kp, Ki, Kd);
}

void setup() {
  Serial.begin(SERIAL_BAUDRATE);
  Wire.begin();
  Wire.setClock(WIRE_CLOCK);

  Serial.println("Starting up MPU... keep it still");
  if (!mpuBegin(ACCEL_2G, GYRO_250)) {
    Serial.println("MPU6050 not found — check wiring");
    while (true) delay(1000);
  }

  Serial.println("Starting up servo...");
  if (!servoBegin()) {
    Serial.println("PCA9685 not found — check wiring");
    while (true) delay(1000);
  }
  for (Axis *a : {&axRoll, &axPitch, &axYaw}) servoWrite(a->ch, 90 + a->trim);

  Serial.println("Calibrating... keep it still");
  mpuCalibrate();
  Serial.printf("Gyro offsets: %.3f %.3f %.3f\n", gxOff, gyOff, gzOff);

  Serial.println("Connecting to wifi...");
  wifiBegin();   // result ignored on purpose: wifiLoop() retries, balancing doesn't need wifi
  mqttBegin("gimbal", onMessage);
  mqttSubscribe(TARGET_TOPIC);
  mqttSubscribe(RUN_TOPIC);
  mqttSubscribe(CMD_TOPIC);

  lastMicros = micros();
}

void loop() {
  handleSerial();
  wifiLoop();
  mqttLoop();

  ImuData d;
  if (!mpuRead(d)) {
    Serial.println("read failed");
    delay(100);
    lastMicros = micros();
    return;
  }

  uint32_t now = micros();
  float dt = (now - lastMicros) * 1e-6f;
  lastMicros = now;

  updateAngles(angles, d, dt);

  if (tracking && millis() - lastTarget > TARGET_TIMEOUT_MS) {
    tracking = false;
    yawTarget = pitchTarget = 0;
  }

  static float sr = 90 + axRoll.trim, sp = 90 + axPitch.trim, sy = 90 + axYaw.trim;   // last commanded
  if (running) {
    sr = pid(0, iRoll,   axRoll,  angles.roll,  d.gx, dt);
    sp = pid(pitchTarget, iPitch, axPitch, angles.pitch, d.gy, dt);
    sy = pid(yawTarget,   iYaw,   axYaw,   angles.yaw,   d.gz, dt);
  }

  static uint32_t lastPrint = 0;
  if (millis() - lastPrint > 50) {
    lastPrint = millis();
    Serial.printf("roll %7.2f  pitch %7.2f  yaw %7.2f\n", angles.roll, angles.pitch, angles.yaw);
  }

  static uint32_t lastPub = 0, seq = 0;   // seq lets the gateway/dashboard see dropped messages
  if (millis() - lastPub > PUBLISH_MS) {
    lastPub = millis();
    char b[192];
    snprintf(b, sizeof b, "{\"node\":\"" NODE_ID "\",\"seq\":%lu,\"roll\":%.2f,\"pitch\":%.2f,\"yaw\":%.2f,\"sr\":%.2f,\"sp\":%.2f,\"sy\":%.2f,\"run\":%d}",
             (unsigned long)++seq, angles.roll, angles.pitch, angles.yaw, sr, sp, sy, (int)running);
    mqttPublish(DATA_TOPIC, b);
  }
}
