resource "aws_vpc" "dev" {
  cidr_block           = "10.42.0.0/16"
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = local.name }
}

resource "aws_subnet" "private" {
  # Keep both standard Ohio AZs and their subnet CIDRs stable across applies.
  for_each = { us-east-2a = "10.42.0.0/24", us-east-2b = "10.42.1.0/24" }

  vpc_id                  = aws_vpc.dev.id
  availability_zone       = each.key
  cidr_block              = each.value
  map_public_ip_on_launch = false

  tags = { Name = "${local.name}-private-${each.key}" }
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.dev.id
  tags   = { Name = "${local.name}-private" }
}

resource "aws_route_table_association" "private" {
  for_each = aws_subnet.private

  subnet_id      = each.value.id
  route_table_id = aws_route_table.private.id
}

resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.dev.id
  vpc_endpoint_type = "Gateway"
  service_name      = "com.amazonaws.us-east-2.s3"
  route_table_ids   = [aws_route_table.private.id]
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = "*"
      Action    = "s3:*"
      Resource  = "*"
      Condition = {
        StringEquals = { "s3:ResourceAccount" = data.aws_caller_identity.current.account_id }
      }
    }]
  })

  tags = { Name = "${local.name}-s3" }
}

resource "aws_security_group" "client" {
  name        = "${local.name}-client"
  description = "Private FrameFlow clients accessing PostgreSQL and the S3 endpoint"
  vpc_id      = aws_vpc.dev.id
  tags        = { Name = "${local.name}-client" }
}

resource "aws_security_group" "database" {
  name        = "${local.name}-db"
  description = "PostgreSQL connections from the FrameFlow client security group"
  vpc_id      = aws_vpc.dev.id
  tags        = { Name = "${local.name}-db" }
}

resource "aws_vpc_security_group_ingress_rule" "database_from_clients" {
  security_group_id            = aws_security_group.database.id
  referenced_security_group_id = aws_security_group.client.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "clients_to_database" {
  security_group_id            = aws_security_group.client.id
  referenced_security_group_id = aws_security_group.database.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "clients_to_s3" {
  security_group_id = aws_security_group.client.id
  prefix_list_id    = aws_vpc_endpoint.s3.prefix_list_id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

output "vpc_id" {
  value = aws_vpc.dev.id
}

output "private_subnet_ids" {
  description = "Private subnet IDs by Ohio availability zone."
  value       = { for az, subnet in aws_subnet.private : az => subnet.id }
}

output "client_security_group_id" {
  description = "Attach to a private application or migration client to reach PostgreSQL."
  value       = aws_security_group.client.id
}

output "database_security_group_id" {
  value = aws_security_group.database.id
}
