terraform {
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.11.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
  zone    = var.zone
}

resource "google_compute_disk" "data_disk" {
  name = "app-data-disk"
  type = "pd-balanced"
  zone = var.zone
  size = 20 # GB, holds InfluxDB data
}

resource "google_service_account" "default" {
  account_id   = "db-instance"
  display_name = "db-instance"
}

# MQTT (ESP32s), InfluxDB write API (gateway), Grafana, backend UI.
# ponytail: open to the world and unauthenticated; restrict source_ranges / add MQTT+Influx auth before a real deployment.
resource "google_compute_firewall" "app" {
  name    = "chicken-gimbal-app"
  network = "default"
  allow {
    protocol = "tcp"
    ports    = ["1883", "8181", "3000", "3001", "8000"]
  }
  source_ranges = ["0.0.0.0/0"]
  target_tags   = ["chicken-gimbal"]
}

resource "google_compute_instance" "vm" {
  name         = "db-instance"
  machine_type = "e2-medium" # 2 vCPUs, 2GB RAM
  zone         = var.zone    # asia-southeast1-a (Singapore)
  tags         = ["chicken-gimbal"]

  metadata_startup_script = <<-EOT
    #!/bin/bash
    set -eux
    mkdir -p /mnt/data
    blkid /dev/disk/by-id/google-data || mkfs.ext4 -m 0 /dev/disk/by-id/google-data   # format only a blank disk
    mountpoint -q /mnt/data || mount /dev/disk/by-id/google-data /mnt/data
    mkdir -p /mnt/data/core/data /mnt/data/core/plugins
    chown -R 1500:1500 /mnt/data/core   # the influxdb3 image runs as uid 1500, docker would create these as root
    command -v git || (apt-get update && apt-get install -y git)
    command -v docker || curl -fsSL https://get.docker.com | sh   # includes the compose v2 plugin (apt docker-compose v1 lacks profiles)
    [ -d /opt/app ] || git clone ${var.repo_url} /opt/app
    cd /opt/app
    printf "DATA_DIR=/mnt/data\nTRACKER_SOURCE=unused\n" > .env   # compose requires TRACKER_SOURCE even though the tracker profile is off
    docker compose up -d --build sensor-db mqtt-broker grafana backend frontend
  EOT

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
    }
  }

  attached_disk {
    source      = google_compute_disk.data_disk.id
    device_name = "data"
  }

  network_interface {
    network = "default"

    access_config {
      // Ephemeral public IP
    }
  }

  service_account {
    # Google recommends custom service accounts that have cloud-platform scope and permissions granted via IAM Roles.
    email  = google_service_account.default.email
    scopes = ["cloud-platform"]
  }
}
