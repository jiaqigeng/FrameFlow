variable "database_deletion_protection" {
  description = "Disable in a separately reviewed apply before an approved database teardown."
  type        = bool
  default     = true
}

resource "aws_db_subnet_group" "private" {
  name       = "${local.name}-db"
  subnet_ids = [for subnet in aws_subnet.private : subnet.id]
  tags       = { Name = "${local.name}-db" }
}

resource "aws_db_instance" "postgres" {
  identifier                 = "${local.name}-db"
  engine                     = "postgres"
  engine_version             = "17.12"
  auto_minor_version_upgrade = false
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  storage_type               = "gp3"
  storage_encrypted          = true
  multi_az                   = false
  publicly_accessible        = false
  db_subnet_group_name       = aws_db_subnet_group.private.name
  vpc_security_group_ids     = [aws_security_group.database.id]

  db_name                     = "frameflow"
  username                    = "frameflow_admin"
  manage_master_user_password = true

  backup_retention_period   = 7
  copy_tags_to_snapshot     = true
  delete_automated_backups  = false
  deletion_protection       = var.database_deletion_protection
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.name}-db-final-${formatdate("YYYYMMDDhhmmss", timestamp())}"

  # Generate a distinct final snapshot name when the instance is created,
  # then preserve that name through plans, updates and eventual deletion.
  lifecycle {
    ignore_changes = [final_snapshot_identifier]
  }

  tags = { Name = "${local.name}-db" }
}

output "database_endpoint" {
  description = "Private PostgreSQL hostname and port."
  value       = aws_db_instance.postgres.endpoint
}

output "database_master_secret_arn" {
  description = "ARN of the RDS-managed secret. Terraform does not read its value."
  value       = aws_db_instance.postgres.master_user_secret[0].secret_arn
}

output "database_final_snapshot_identifier" {
  description = "Snapshot name reserved by this configuration for a future approved deletion."
  value       = aws_db_instance.postgres.final_snapshot_identifier
}
