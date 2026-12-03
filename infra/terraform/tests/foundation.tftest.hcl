mock_provider "aws" {}

variables {
  project_id = "123456789012"
}

run "private_foundation_by_default" {
  command = plan

  assert {
    condition = (
      !aws_db_instance.postgres.publicly_accessible &&
      aws_db_instance.postgres.storage_encrypted &&
      aws_db_instance.postgres.manage_master_user_password &&
      aws_db_instance.postgres.deletion_protection &&
      !aws_db_instance.postgres.skip_final_snapshot
    )
    error_message = "The development database must stay private, encrypted, and protected from data loss."
  }

  assert {
    condition = (
      aws_s3_bucket_public_access_block.media.block_public_acls &&
      aws_s3_bucket_public_access_block.media.ignore_public_acls &&
      aws_s3_bucket_public_access_block.media.block_public_policy &&
      aws_s3_bucket_public_access_block.media.restrict_public_buckets &&
      !aws_s3_bucket.media.force_destroy &&
      aws_s3_bucket_versioning.media.versioning_configuration[0].status == "Enabled"
    )
    error_message = "Media requires public access blocks and individually addressable object versions."
  }

  assert {
    condition     = length(aws_instance.db_tunnel) == 0 && length(aws_internet_gateway.db_tunnel) == 0 && length(aws_budgets_budget.monthly) == 0
    error_message = "A database relay and new billing alert require explicit configuration."
  }
}

run "developer_access_and_alert" {
  command = plan

  variables {
    enable_db_tunnel = true
    budget_alert     = { amount_usd = 25, email = "dev@example.com" }
  }

  assert {
    condition     = length(aws_budgets_budget.monthly) == 1 && aws_budgets_budget.monthly[0].limit_amount == "25"
    error_message = "The opt-in alert must use the operator's monthly amount."
  }

  assert {
    condition = (
      length(aws_instance.db_tunnel) == 1 &&
      aws_instance.db_tunnel[0].metadata_options[0].http_tokens == "required" &&
      !aws_db_instance.postgres.publicly_accessible &&
      alltrue([for subnet in aws_subnet.private : !subnet.map_public_ip_on_launch])
    )
    error_message = "The optional tunnel must require IMDSv2 and preserve the private database subnets."
  }
}
