variable "enable_db_tunnel" {
  description = "Create a dev EC2 host for Session Manager port forwarding to private PostgreSQL."
  type        = bool
  default     = false
  nullable    = false
}

locals {
  db_tunnel_count = var.enable_db_tunnel ? 1 : 0
}

data "aws_ssm_parameter" "db_tunnel_ami" {
  count           = local.db_tunnel_count
  name            = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
  with_decryption = false
}

resource "aws_subnet" "db_tunnel" {
  count                   = local.db_tunnel_count
  vpc_id                  = aws_vpc.dev.id
  availability_zone       = "us-east-2a"
  cidr_block              = "10.42.2.0/24"
  map_public_ip_on_launch = false
  tags                    = { Name = "${local.name}-db-tunnel" }
}

resource "aws_internet_gateway" "db_tunnel" {
  count  = local.db_tunnel_count
  vpc_id = aws_vpc.dev.id
  tags   = { Name = "${local.name}-db-tunnel" }
}

resource "aws_route_table" "db_tunnel" {
  count  = local.db_tunnel_count
  vpc_id = aws_vpc.dev.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.db_tunnel[0].id
  }

  tags = { Name = "${local.name}-db-tunnel" }
}

resource "aws_route_table_association" "db_tunnel" {
  count          = local.db_tunnel_count
  subnet_id      = aws_subnet.db_tunnel[0].id
  route_table_id = aws_route_table.db_tunnel[0].id
}

resource "aws_security_group" "db_tunnel" {
  count       = local.db_tunnel_count
  name        = "${local.name}-db-tunnel"
  description = "Outbound HTTPS for the Session Manager agent"
  vpc_id      = aws_vpc.dev.id
  tags        = { Name = "${local.name}-db-tunnel" }
}

resource "aws_vpc_security_group_egress_rule" "db_tunnel_https" {
  count             = local.db_tunnel_count
  security_group_id = aws_security_group.db_tunnel[0].id
  description       = "Session Manager public endpoints"
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_iam_role" "db_tunnel" {
  count = local.db_tunnel_count
  name  = "${local.name}-db-tunnel"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "db_tunnel" {
  count = local.db_tunnel_count
  name  = "session-manager"
  role  = aws_iam_role.db_tunnel[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "ssm:UpdateInstanceInformation",
        "ssmmessages:CreateControlChannel",
        "ssmmessages:CreateDataChannel",
        "ssmmessages:OpenControlChannel",
        "ssmmessages:OpenDataChannel",
      ]
      Resource  = "*"
      Condition = { StringEquals = { "aws:RequestedRegion" = local.region } }
    }]
  })
}

resource "aws_iam_instance_profile" "db_tunnel" {
  count = local.db_tunnel_count
  name  = "${local.name}-db-tunnel"
  role  = aws_iam_role.db_tunnel[0].name
}

resource "aws_instance" "db_tunnel" {
  count                       = local.db_tunnel_count
  ami                         = data.aws_ssm_parameter.db_tunnel_ami[0].insecure_value
  instance_type               = "t4g.micro"
  subnet_id                   = aws_subnet.db_tunnel[0].id
  associate_public_ip_address = true
  vpc_security_group_ids      = [aws_security_group.db_tunnel[0].id, aws_security_group.client.id]
  iam_instance_profile        = aws_iam_instance_profile.db_tunnel[0].name

  credit_specification {
    cpu_credits = "standard"
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    encrypted             = true
    volume_size           = 8
    volume_type           = "gp3"
    delete_on_termination = true
  }

  tags = { Name = "${local.name}-db-tunnel" }

  depends_on = [
    aws_iam_role_policy.db_tunnel,
    aws_route_table_association.db_tunnel,
    aws_vpc_security_group_egress_rule.db_tunnel_https,
  ]
}

output "db_tunnel_instance_id" {
  description = "Target instance ID for Session Manager when the dev database tunnel is enabled."
  value       = one(aws_instance.db_tunnel[*].id)
}
