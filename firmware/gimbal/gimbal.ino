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
#define CMD_TOPIC "gimbal/cmd"   // {"kp","ki","kd"}, {"speed"} (joystick, deg/s) or {"reset":1}
#define RUN_TOPIC "gimbal/run"   // {"run":0|1}, retained, so a rebooted gimbal stays stopped
#define MODE_TOPIC "gimbal/mode" // {"track":0|1|2} = stabilise | track person | joystick, retained
#define NODE_ID "n1"
#define DATA_TOPIC "nodes/" NODE_ID "/data"   // gateway subscribes nodes/+/data
#define PUBLISH_MS 200
#define JOY_X_PIN 35    // analog pins must be ADC1 (32-39): ADC2 (e.g. IO2, IO4) can't be read while WiFi is on
#define JOY_Y_PIN 34    // power the joystick from 3V3, not 5V
#define JOY_SW_PIN 14   // push = back to the home position, in every mode
#define JOY_MS 20

// ---- Tuning knobs ----
// PCA9685 channel per axis, mechanical direction (+1/-1), servo trim (deg, level = 90 + trim), use Ki?, own Kp (0 = Kp).
// The MPU6050 sits before the pitch joint: the roll servo moves it, the pitch and yaw servos don't (measured).
// So roll is a real feedback loop, while pitch has no feedback and simply counter-rotates by the measured tilt (gain tuned by eye).
// ponytail: move the MPU6050 onto the camera platform to close the loop on all axes.
struct Axis { uint8_t ch; float dir, trim; bool integral; float kp; };
Axis axRoll  = {0, -1, 0, true,  0};
Axis axPitch = {1, +1, 0, false, 1.3f};
Axis axYaw   = {2, +1, 0, false, 0};

float Kp = 0.4f, Ki = 0.5f, Kd = 0.02f;   // tuned on roll step responses; Kp 0.8 already oscillates
const float I_MAX = 30.0f;    // anti-windup clamp (deg of servo travel)
const float OUT_MAX = 80.0f;  // servo swing limit around centre (deg)
const uint32_t IMU_LOST_MS = 500;    // no good IMU reading for this long = fault: centre the servos and report it
const uint32_t STUCK_MS = 3000;      // roll or pitch servo at its limit this long = something is wrong: stop
bool imuOk = true;

float iRoll, iPitch, iYaw;   // integral term per axis

// ---- Person tracking ----
const float HFOV = 60.0f, VFOV = 45.0f;

const float TRACK_SIGN_YAW = +1, TRACK_SIGN_PITCH = +1;
const float TARGET_MAX = 45.0f;
const float TRACK_STEP = 4.0f;       // deg the servo moves per tracker message with the person at the frame edge; lower if it overshoots
const float TRACK_DEADBAND = 0.08f;  // person this close to centre: don't move
const float KP_MAX = 5.0f, KI_MAX = 0.5f, KD_MAX = 0.5f;   // limits for gains received over MQTT

float yawTarget, pitchTarget;
bool running = true;     // false = no new servo commands, so the servos hold where they are
enum Mode { STABILISE, TRACK, JOYSTICK };   // IMU holds level | camera follows a person | the joystick aims
Mode mode = STABILISE;
float joySpeed = 90.0f;                      // deg/s at full stick; the dashboard can change it (10..240)
const float JOY_SIGN_X = +1, JOY_SIGN_Y = +1;  // flip if an axis moves the wrong way
const int JOY_DEADZONE = 250;                // ADC counts around the resting point
const int JOY_RANGE = 1800;                  // ADC counts from rest to full stick
int joyCentreX, joyCentreY;                  // resting point, measured at boot
bool joyOk;
float sr = 90 + axRoll.trim, sp = 90 + axPitch.trim, sy = 90 + axYaw.trim;   // last commanded

Angles angles = {0, 0, 0};
uint32_t lastMicros;

void centreServos() {
  sr = 90 + axRoll.trim; sp = 90 + axPitch.trim; sy = 90 + axYaw.trim;
  servoWrite(axRoll.ch, sr); servoWrite(axPitch.ch, sp); servoWrite(axYaw.ch, sy);
}

void zeroGimbal() {
  angles = {0, 0, 0};
  iRoll = iPitch = iYaw = 0;
  yawTarget = pitchTarget = 0;
  if (running) centreServos();
}

void setMode(Mode m) {
  if (m == mode) return;
  mode = m;
  iRoll = iPitch = iYaw = 0;
  yawTarget = pitchTarget = 0;
  angles.yaw = 0;   // yaw has no reference: whatever was turned in another mode becomes the new centre
  if (mode != STABILISE && running) { sr = 90 + axRoll.trim; servoWrite(axRoll.ch, sr); }   // camera level, only pan and tilt move
  Serial.println(mode == TRACK ? "MODE: track person" : mode == JOYSTICK ? "MODE: joystick" : "MODE: stabilise");
}

// Stick deflection -1..1, zero inside the dead zone.
float joyAxis(int pin, int centre) {
  int v = analogRead(pin) - centre;
  if (abs(v) < JOY_DEADZONE) return 0;
  return constrain((float)v / JOY_RANGE, -1.0f, 1.0f);
}

void joyMove(float &servo, const Axis &ax, float stick) {
  if (stick == 0) return;
  servo = constrain(servo + ax.dir * stick * joySpeed * JOY_MS / 1000, 90 + ax.trim - OUT_MAX, 90 + ax.trim + OUT_MAX);
  servoWrite(ax.ch, servo);
}

void handleJoystick() {
  static uint32_t last;
  if (millis() - last < JOY_MS) return;
  last = millis();

  static bool wasDown;
  static uint32_t lastPress;
  bool down = digitalRead(JOY_SW_PIN) == LOW;
  if (down && !wasDown && millis() - lastPress > 300) {   // 300 ms: switch bounce
    lastPress = millis();
    Serial.println("JOYSTICK: home");
    zeroGimbal();
  }
  wasDown = down;

  if (mode != JOYSTICK || !running || !joyOk) return;
  joyMove(sy, axYaw,   JOY_SIGN_X * joyAxis(JOY_X_PIN, joyCentreX));   // left/right turns the base
  joyMove(sp, axPitch, JOY_SIGN_Y * joyAxis(JOY_Y_PIN, joyCentreY));   // up/down tilts
}

// One tracking step: nudge the servo toward the person, hold when centred or lost.
void follow(float &servo, const Axis &ax, float err) {
  if (fabsf(err) < TRACK_DEADBAND) return;
  servo = constrain(servo + ax.dir * TRACK_STEP * err, 90 + ax.trim - OUT_MAX, 90 + ax.trim + OUT_MAX);
  servoWrite(ax.ch, servo);
}

void setRunning(bool run) {
  if (run == running) return;
  running = run;
  iRoll = iPitch = iYaw = 0;
  yawTarget = pitchTarget = 0;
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

  if (strcmp(topic, MODE_TOPIC) == 0) {
    float track;
    if (jsonNum(buf, "\"track\"", track) && (track == 0 || track == 1 || track == 2)) setMode((Mode)(int)track);
    return;
  }

  if (strcmp(topic, CMD_TOPIC) == 0) {
    float reset, p, i, d;
    if (jsonNum(buf, "\"reset\"", reset)) {
      if (reset != 0) zeroGimbal();
    } else if (jsonNum(buf, "\"speed\"", p)) {
      joySpeed = constrain(p, 10.0f, 240.0f);   // not saved, like the gains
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
  // tracker targets carry an "id" and only count in track mode; a manual aim has none and only counts when stabilising
  if (mode == JOYSTICK || jsonNum(buf, "\"id\"", id) != (mode == TRACK)) return;

  if (mode == TRACK) {
    follow(sy, axYaw,   TRACK_SIGN_YAW   * ex);
    follow(sp, axPitch, TRACK_SIGN_PITCH * ey);
    return;
  }
  yawTarget   = constrain(angles.yaw   + TRACK_SIGN_YAW   * ex * HFOV / 2, -TARGET_MAX, TARGET_MAX);
  pitchTarget = constrain(angles.pitch + TRACK_SIGN_PITCH * ey * VFOV / 2, -TARGET_MAX, TARGET_MAX);
}

// returns the commanded servo angle (hobby servos give no position feedback)
float pid(float target, float &i, const Axis &ax, float angle, float rate, float dt) {
  float err = target - angle; // Need to change to target
  i = ax.integral ? constrain(i + Ki * err * dt, -I_MAX, I_MAX) : 0;
  float u = constrain((ax.kp > 0 ? ax.kp : Kp) * err + i - Kd * rate, -OUT_MAX, OUT_MAX);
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
  while (!mpuBegin(ACCEL_2G, GYRO_250)) {   // keep trying: a wire pushed back in is enough to carry on
    Serial.println("MPU6050 not found — check wiring");
    delay(1000);
  }

  Serial.println("Starting up servo...");
  while (!servoBegin()) {
    Serial.println("PCA9685 not found — check wiring");
    delay(1000);
  }
  for (Axis *a : {&axRoll, &axPitch, &axYaw}) servoWrite(a->ch, 90 + a->trim);
  delay(1000);   // let the servos arrive: calibrating while they move gives a bad gyro offset and yaw runs away

  Serial.println("Calibrating... keep it still");
  mpuCalibrate();
  Serial.printf("Gyro offsets: %.3f %.3f %.3f\n", gxOff, gyOff, gzOff);

  Serial.println("Connecting to wifi...");
  wifiBegin();   // result ignored on purpose: wifiLoop() retries, balancing doesn't need wifi
  mqttBegin("gimbal", onMessage);
  mqttSubscribe(TARGET_TOPIC);
  mqttSubscribe(RUN_TOPIC);
  mqttSubscribe(CMD_TOPIC);
  mqttSubscribe(MODE_TOPIC);

  pinMode(JOY_SW_PIN, INPUT_PULLUP);
  joyCentreX = analogRead(JOY_X_PIN);
  joyCentreY = analogRead(JOY_Y_PIN);
  // an unplugged or badly wired stick rests near an end of the range: don't let it drive the servos
  joyOk = joyCentreX > 1000 && joyCentreX < 3100 && joyCentreY > 1000 && joyCentreY < 3100;
  Serial.printf("Joystick centre %d %d%s\n", joyCentreX, joyCentreY, joyOk ? "" : " -- not detected, check wiring (don't touch it at boot)");

  lastMicros = micros();
}

void loop() {
  handleSerial();
  wifiLoop();
  mqttLoop();
  handleJoystick();

  ImuData d;
  static uint32_t lastGood = millis();
  if (mpuRead(d)) {
    uint32_t now = micros();
    float dt = min((now - lastMicros) * 1e-6f, 0.05f);   // a long gap must not turn into a huge gyro step
    lastMicros = now;
    lastGood = millis();
    if (!imuOk) Serial.println("IMU back");
    imuOk = true;

    updateAngles(angles, d, dt);

    if (running && mode == STABILISE) {
      sr = pid(0, iRoll,   axRoll,  angles.roll,  d.gx, dt);
      sp = pid(pitchTarget, iPitch, axPitch, angles.pitch, d.gy, dt);
      sy = pid(yawTarget,   iYaw,   axYaw,   angles.yaw,   d.gz, dt);
    }
  } else {
    delay(5);
    if (imuOk && millis() - lastGood > IMU_LOST_MS) {
      imuOk = false;
      Serial.println("IMU FAULT: no good reading, check the MPU6050 wires");
      iRoll = iPitch = iYaw = 0;
      if (running && mode == STABILISE) centreServos();
    }
  }

  static uint32_t freeSince = 0;   // last time roll and pitch were away from their limits
  bool atLimit = fabsf(sr - 90 - axRoll.trim) > OUT_MAX - 0.5f || fabsf(sp - 90 - axPitch.trim) > OUT_MAX - 0.5f;
  if (!running || mode != STABILISE || !atLimit) {
    freeSince = millis();
  } else if (millis() - freeSince > STUCK_MS) {
    Serial.println("SERVO AT LIMIT too long: stopping. Check the IMU and axis directions, then press Start");
    setRunning(false);
    centreServos();
  }

  static uint32_t lastPrint = 0;
  if (millis() - lastPrint > 50) {
    lastPrint = millis();
    Serial.printf("roll %7.2f  pitch %7.2f  yaw %7.2f\n", angles.roll, angles.pitch, angles.yaw);
  }

  static uint32_t lastPub = 0, seq = 0;   // seq lets the gateway/dashboard see dropped messages
  if (millis() - lastPub > PUBLISH_MS) {
    lastPub = millis();
    char joy[36] = "";   // stick position in % and speed, left out when there is no joystick
    if (joyOk) snprintf(joy, sizeof joy, ",\"jx\":%d,\"jy\":%d,\"spd\":%d", (int)(joyAxis(JOY_X_PIN, joyCentreX) * 100), (int)(joyAxis(JOY_Y_PIN, joyCentreY) * 100), (int)joySpeed);
    char b[224];   // keep the message under ~190 bytes: the gateway and the MQTT library have small buffers
    snprintf(b, sizeof b, "{\"node\":\"" NODE_ID "\",\"seq\":%lu,\"roll\":%.1f,\"pitch\":%.1f,\"yaw\":%.1f,\"sr\":%.1f,\"sp\":%.1f,\"sy\":%.1f,\"run\":%d,\"track\":%d,\"kp\":%.2f,\"ki\":%.3f,\"kd\":%.3f,\"imu\":%d%s}",
             (unsigned long)++seq, angles.roll, angles.pitch, angles.yaw, sr, sp, sy, (int)running, (int)mode, Kp, Ki, Kd, (int)imuOk, joy);
    mqttPublish(DATA_TOPIC, b);
  }
}
