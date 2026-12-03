variable "project_id" {
  type = string
}

variable "region" {
  type    = string
  default = "asia-southeast1"
}

variable "zone" {
  type    = string
  default = "asia-southeast1-a"
}
variable "repo_url" {
  type        = string
  description = "Git repo the VM clones and runs with docker compose"
  default     = "https://github.com/SCIERke/Embedded-Project-CEDT.git"
}
