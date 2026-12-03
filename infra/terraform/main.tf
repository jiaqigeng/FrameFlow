terraform {
  required_version = ">= 1.11, < 2.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "= 6.74.0"
    }
  }
}

locals {
  name   = "frameflow-dev"
  region = "us-east-2"
}

variable "project_id" {
  type        = string
  description = "The 12-digit AWS project ID you expect the frameflow profile to access."
  nullable    = false

  validation {
    condition     = can(regex("^[0-9]{12}$", var.project_id))
    error_message = "Enter the 12-digit project ID from AWS Settings."
  }
}

provider "aws" {
  profile             = "frameflow"
  region              = local.region
  allowed_account_ids = [var.project_id]

  default_tags {
    tags = {
      Project     = "FrameFlow"
      Environment = "dev"
      ManagedBy   = "Terraform"
    }
  }
}

data "aws_caller_identity" "current" {}
