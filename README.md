# Basic Gimbal Project for Embedded Class

`Chicken gimbal` is basic gimbal simulation project for Embedded Class in CEDT 2026.

## Project Architecture Layout

Click-to-track: the user clicks a person in a snapshot on the dashboard, the cloud AI turns the click into a target angle, and the gimbal pans there while its local PID keeps it stable.

Every device talks through one MQTT broker, so adding a node only needs a new node id in the topic.

```mermaid
flowchart LR
    subgraph NODE["Gimbal node (ESP32, gimbal.ino)"]
        direction TB
        MPU["MPU6050<br/>+ other node sensor"]
        PID["Local PID loop<br/>target = 0 by default"]
        FS["Failsafe<br/>cmd timeout 500 ms → target 0<br/>clamp ±45°"]
        SRV["Servos via PCA9685<br/>(actuator)"]
        MPU --> PID
        FS --> PID
        PID --> SRV
    end

    subgraph GW["Gateway (ESP32-CAM / S3-CAM)"]
        direction TB
        GS["Gateway sensors<br/>camera + ≥ 1 other"]
        APP["Gateway firmware<br/>real-time processing"]
        BUF[("Flash buffer<br/>store-and-forward")]
        GS --> APP
        APP -.-> BUF
    end

    subgraph CLOUD["Cloud (GCP VM, Docker)"]
        direction TB
        BR{{"MQTT broker<br/>Mosquitto"}}
        BE["Go backend<br/>web UI, click handler"]
        AI["Person detection<br/>pre-trained model (AI, M4)"]
        DB[("InfluxDB")]
        GR["Grafana dashboard"]
        BE -- "snapshot" --> AI
        AI -- "person boxes" --> BE
        DB --> GR
    end

    USER["User<br/>web browser"]
    TG["Telegram / Discord"]

    MPU -- "publish nodes/n1/data<br/>node id + seq" --> BR
    BR -- "subscribe nodes/n1/cmd" --> FS
    BR -- "subscribe nodes/+/data" --> APP
    APP -- "publish nodes/n1/cmd" --> BR
    BE -- "publish nodes/n1/cmd<br/>target from click" --> BR
    APP -- "publish gateway/status" --> BR
    BR -- "subscribe gateway/status" --> BE
    APP -- "HTTPS snapshot (on demand)" --> BE
    APP -- "HTTPS write, tag node id" --> DB
    BUF -. "resend when online" .-> DB
    USER -- "view snapshot, click a person" --> BE
    APP -- "important events" --> TG
```

## Development

For development mode, one command starts the local cloud stack (InfluxDB, Mosquitto, Grafana, Go backend, React frontend):

```bash
cp .env.example .env   # fill WIFI_*, MQTT_HOST (your laptop's LAN IP), SERVER_CAMERA_URL
make dev       # starts the stack, then prints MQTT traffic (Ctrl+C to leave; make mqtt to watch again)
make gateway PORT=/dev/cu.usbserial-xxx   # also: make gimbal
```
For macOS test local
```
make gimbal BOARD=esp32:esp32:d1_uno32 PORT=/dev/cu.usbserial-1130
```


- Web dashboard (React, `web/frontend`): <http://localhost:3000>. For hot reload: `cd web/frontend && npm install && npm run dev` (stop the `frontend` container first; both use port 3000)
- Grafana: <http://localhost:3001> (dashboard "Gimbal"; if your `.env` has `GRAFANA_PORT=3000`, change it)
- Data flow: gimbal publishes `nodes/n1/data` → gateway (`nodes/+/data`) → InfluxDB `gimbal` db → Grafana, and gateway → `gateway/data` → backend → frontend
- Message: `{"node":"n1","seq":1,"roll":0,"pitch":0,"yaw":0,"sr":90,"sp":90,"sy":90}` (`sr`/`sp`/`sy` = commanded servo angles, deg)

| Backend API | Use |
|---|---|
| `GET /api/v1/telemetry/latest` | Last message from any node |
| `GET /api/v1/telemetry/stream` | Every message, live (Server-Sent Events, use `EventSource`) |
| `POST /api/v1/control/target` `{"ex","ey"}` (-1..1) | A click: with the tracker running, lock the person there; otherwise aim the gimbal once |
| `POST /api/v1/control/tracking` `{"mode":"auto"\|"off"}` | Gimbal mode: `auto` = the camera drives the servos and follows the largest person, `off` = IMU stabilisation only. Sent retained on `gimbal/mode`; stop also turns the tracker off |
| `GET /api/v1/camera/stream` | Annotated tracker video (MJPEG, needs the tracker running). Ends when frames stop for 3 s |
| `GET /api/v1/camera/snapshot` | Latest annotated tracker frame (`make tracker-dev`), else one JPEG from the camera node |
| `POST /api/v1/control/stop`, `/start` | Stop: gimbal holds position, ignores targets, stays stopped across reboots until start. `run` in telemetry confirms it. All-zero PID gains also mean stop |
| `POST /api/v1/control/pid` `{"kp","ki","kd"}` | Set gains (kp 0..5, ki and kd 0..0.5); lost on gimbal reboot |
| `POST /api/v1/control/reset` | Zero the gimbal angles and targets |

Telegram alerts (backend → `notify` → gateway): node offline after 5 s of silence and back online, stop/start sent, target acquired or lost (at most one per 30 s). Offline alerts can't be delivered while the gateway itself is down.

## (Production) Intialize Cloud Instance (Google Cloud) for Cloud Storage

To use the cloud storage to keep the data, we already provided terraform command to initialize the compute engine in google cloud.

### Quick way (Makefile)

Do the login, API enable and `terraform init` once with the manual steps below, then:

```bash
cp .env.example .env        # then put your project id in GOOGLE_CLOUD_PROJECT
make tf-plan                # preview
make tf-apply               # create the VM + data disk
make tf-destroy             # tear down (deletes the data disk too)
```

Finding the VM's IP, SSH and mounting the disk are manual (steps 4 and 5 below).

### Prerequisites

- [Terraform](https://developer.hashicorp.com/terraform/install) and the [gcloud CLI](https://cloud.google.com/sdk/docs/install) installed [Document](https://developer.hashicorp.com/terraform/tutorials/aws-get-started/install-cli)
- A Google Cloud project with billing enabled and the Compute Engine API turned on:

```bash
gcloud services enable compute.googleapis.com --project <PROJECT_ID>
```

### Steps

1. Log in so Terraform can access your Google Cloud account (this creates Application Default Credentials; `gcloud auth login` alone is not enough):

```bash
gcloud auth application-default login
```

1. Set your project in `infra/terraform/dev/terraform.tfvars`:

```bash
project_id = "<PROJECT_ID>"
region     = "asia-southeast1"
zone       = "asia-southeast1-a"
```

3. Initialize, preview, and create the resources:

```bash
cd infra/terraform/dev
terraform init
terraform plan
terraform apply
```
Type `yes` when asked. This creates a service account, a 20 GB data disk (`app-data-disk`) for InfluxDB, and an `e2-medium` VM (`db-instance`) with the disk attached.

1. Find the VM's public IP and connect:

```bash
gcloud compute instances describe db-instance --zone asia-southeast1-a \
--format='get(networkInterfaces[0].accessConfigs[0].natIP)'
gcloud compute ssh db-instance --zone asia-southeast1-a
```
The IP is ephemeral and changes if the VM is stopped and started.

1. The data disk is attached but not formatted or mounted. Do this once on the VM (the disk shows up as `/dev/disk/by-id/google-data`):

```bash
sudo mkfs.ext4 -m 0 /dev/disk/by-id/google-data
sudo mkdir -p /mnt/data
sudo mount /dev/disk/by-id/google-data /mnt/data
```

Then point InfluxDB's data volume at `/mnt/data`.

### Tear down

To stop being billed, delete everything Terraform created (this also deletes the disk and its data):

```bash
cd infra/terraform/dev
terraform destroy
```

> `infra/terraform/prod` is an unfinished AWS placeholder and is not used by this guide.

# Design
This is our project 3D design in each perspective.

## Pan View
![Pan perspective of 3D Design](./hardware/design/pan.png)

## Pitch View
![Pitch perspective of 3D Design](./hardware/design/pitch.png)

## Roll View
![Roll perspective of 3D Design](./hardware/design/roll.png)