locals {
  # The API computes these keys from its authenticated owner and server-issued IDs.
  source_objects   = "${aws_s3_bucket.media.arn}/owners/*/uploads/*/source"
  artifact_objects = "${aws_s3_bucket.media.arn}/owners/*/artifacts/*/*"
  ecs_task_trust = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = {
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
        ArnLike      = { "aws:SourceArn" = "arn:aws:ecs:${local.region}:${data.aws_caller_identity.current.account_id}:*" }
      }
    }]
  })
}

resource "aws_iam_role" "api" {
  name               = "${local.name}-api"
  assume_role_policy = local.ecs_task_trust
}

resource "aws_iam_role_policy" "api" {
  name = "uploads-and-jobs"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "SignUploadAndVerifySource"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = local.source_objects
      },
      {
        Sid      = "PublishIndexingJob"
        Effect   = "Allow"
        Action   = "sqs:SendMessage"
        Resource = aws_sqs_queue.jobs.arn
      }
    ]
  })
}

resource "aws_iam_role" "worker" {
  name               = "${local.name}-video-worker"
  assume_role_policy = local.ecs_task_trust
}

resource "aws_iam_role_policy" "worker" {
  name = "indexing"
  role = aws_iam_role.worker.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ConsumeIndexingJobs"
        Effect   = "Allow"
        Action   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility"]
        Resource = aws_sqs_queue.jobs.arn
      },
      {
        Sid      = "ReadVerifiedSource"
        Effect   = "Allow"
        Action   = "s3:GetObjectVersion"
        Resource = local.source_objects
      },
      {
        Sid      = "WriteAndVerifyArtifacts"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject"]
        Resource = local.artifact_objects
      }
    ]
  })
}

output "api_task_role_arn" {
  value = aws_iam_role.api.arn
}

output "worker_task_role_arn" {
  value = aws_iam_role.worker.arn
}
