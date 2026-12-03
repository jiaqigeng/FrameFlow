# Manage the Ohio development environment

This Terraform root module targets the `frameflow` AWS CLI profile in `us-east-2`. It checks the expected project ID before planning. One root module and local state keep the first development environment usable by a single operator.

## Review or regenerate a plan

Run these commands in PowerShell from the FrameFlow repository root. On this machine the verified Terraform executable is under `build/tools/terraform`. On a fresh checkout, install Terraform and set `$tf = (Get-Command terraform).Source`. This configuration was tested with Terraform 1.17.2 and the locked AWS provider 6.74.0. [Terraform downloads](https://developer.hashicorp.com/terraform/install)

```powershell
$tf = (Resolve-Path .\build\tools\terraform\terraform.exe).Path
aws sts get-caller-identity --profile frameflow --query Account --output text
```

The local `infra/terraform/terraform.tfvars` contains the expected project ID. For a new checkout, copy `terraform.tfvars.example` to `terraform.tfvars` in this directory and replace the example ID with the one in AWS Settings. The provider rejects credentials for any other project. To manage an existing deployment from a fresh checkout, first restore its `terraform.tfstate` from the deploying workspace or a protected backup. An empty local state causes Terraform to plan duplicate resources.

```powershell
& $tf '-chdir=infra/terraform' init -input=false
& $tf '-chdir=infra/terraform' fmt -check -recursive
& $tf '-chdir=infra/terraform' validate
& $tf '-chdir=infra/terraform' test
& $tf '-chdir=infra/terraform' plan -input=false '-out=week1.tfplan'
& $tf '-chdir=infra/terraform' show -no-color week1.tfplan
```

The tests run plans against a mock provider. The final plan uses your AWS session. Review the resources, costs, and any changes to existing infrastructure before approving an apply. Regenerate the plan after changing any settings or state. Saved plans and state can contain private inputs. Git ignores them along with the local variables file. Keep a protected backup of local state after deployment and coordinate any handoff before another operator makes changes. [Terraform plan behavior](https://developer.hashicorp.com/terraform/cli/commands/plan)

To deploy an approved saved plan, run the first command below once. After deployment, use the last two commands to list the resource identifiers and check the live environment. A detailed plan exit code of `0` means the configuration matches AWS, `2` means it proposes changes, and `1` means the check failed.

```powershell
& $tf '-chdir=infra/terraform' apply -input=false week1.tfplan
& $tf '-chdir=infra/terraform' output
& $tf '-chdir=infra/terraform' plan -input=false -detailed-exitcode
```

## What the base plan creates

| Area | Development configuration |
| --- | --- |
| Network | A dedicated VPC, two isolated Ohio subnets, and an S3 gateway endpoint restricted to buckets owned by the project. The private route table has no internet route or NAT gateway. |
| Database | Single-AZ RDS PostgreSQL 17.12 on `db.t4g.micro`, 20 GiB encrypted gp3, and an RDS-managed administrator password in Secrets Manager. Port 5432 accepts connections from the client security group. |
| Media | A private versioned S3 bucket with encryption, public access blocks, TLS enforcement, and CORS for direct uploads from the local web app. Bucket deletion requires an empty bucket. |
| Jobs and images | An encrypted SQS jobs queue with a dead-letter queue after five receives, plus four private ECR repositories for the web app, API, worker, and inference service. |
| Permissions | Separate ECS task roles for the API and worker. The API will build owner-scoped object keys and save the verified S3 version ID. The worker can read that version. |
| Application sign-in | A Cognito Essentials user pool with self-service email registration, public web app client, AWS-managed sign-in domain and default login style. |

The default plan contains no running application servers or GPU. SQS, ECR and model downloads for future private compute will need additional network access when those services are deployed. Budget alerts configured in AWS Billing remain separately managed. To have Terraform **create** a monthly email alert, fill in the `budget_alert` block in your ignored `terraform.tfvars` and regenerate the plan. An AWS Budget sends notifications; the project spend limit is managed in AWS Settings.

### Estimated running cost

Using published Ohio rates on November 29, 2026 and 730 hours per month, the base estimate is **$14.38/month before usage and credits**. It comprises $11.68 for the DB instance, $2.30 for 20 GiB of RDS storage and $0.40 for one managed secret. Media and image storage, requests, data transfer, excess backup storage, burst credits and taxes depend on usage. [Ohio RDS prices](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/20261127003842/us-east-2/index.csv) · [Ohio Secrets Manager prices](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSSecretsManager/20261125150145/us-east-2/index.csv)

Cognito Essentials direct sign-in is priced by monthly active users. The first 10,000 are covered by a shared monthly allowance for eligible direct or social sign-ins. AWS lists $0.015 per additional monthly active user. [Cognito pricing](https://aws.amazon.com/cognito/pricing/)

### Inspect application sign-in

Open **Cognito → User pools → frameflow-dev-users** in the Ohio console. The **App clients** list contains `frameflow-dev-web`. Retrieve the public client ID, issuer, pool ID and login origin from the repository root with the following command.

```powershell
& $tf '-chdir=infra/terraform' output -json cognito_auth
```

The client registers `/auth/callback` and signs out to `/` on both local web origins (`http://localhost:3000` and `http://127.0.0.1:3000`). The Week 1 browser test exercised sign-in, the PKCE callback, API token verification, upload and sign-out. Cognito deletion protection is enabled for the directory. [Application identity decision](../../docs/adr/0002-cognito-user-identity.md)

### Private database access for the upload test

When ready to test the local API against RDS, set `enable_db_tunnel = true` in the local variables file and review a fresh plan. This option adds a disposable `t4g.micro` with an encrypted 8 GiB disk in a separate subnet. It has no inbound ports and connects outbound to Session Manager over HTTPS. It uses a public IPv4 address for egress. The DB subnets keep their isolated routes. The relay adds about **$0.0134 per running hour** for compute and IPv4, plus prorated disk storage ($0.64 for a full month). [Ohio EC2 and EBS prices](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/20261124231417/us-east-2/index.csv) · [Ohio IPv4 prices](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonVPC/20261129204758/us-east-2/index.csv)

After an approved deployment with the relay enabled, install the Session Manager plugin and start the tunnel from the repository root. Configure your PostgreSQL client to reach the forwarded port and verify the database hostname using the RDS CA certificate. Use the administrator credential only for migrations and initial database roles. [AWS Session Manager remote-host port forwarding](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html#sessions-remote-port-forwarding) · [RDS PostgreSQL TLS](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/PostgreSQL.Concepts.General.SSL.html)

```powershell
$relay = & $tf '-chdir=infra/terraform' output -raw db_tunnel_instance_id
$dbHost = (& $tf '-chdir=infra/terraform' output -raw database_endpoint).Split(':')[0]
aws ssm start-session --profile frameflow --region us-east-2 --target $relay --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters "host=$dbHost,portNumber=5432,localPortNumber=15432"
```

The published RDS PostgreSQL 17.12 extension table lists pgvector 0.8.6. With private access to the application database configured, apply the approved migration from the repository root with `psql -X -f db/migrate.sql`. It enables pgvector and creates the application tables in one transaction. Verify the installed version with `SELECT extversion FROM pg_extension WHERE extname = 'vector';`. The local Compose environment uses 0.8.7. [RDS extension versions](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html)

## Before teardown

Disable the relay option and review its removal when the SQL test ends. For a full teardown, first decide which media versions, images and database backups to retain. RDS deletion protection must be disabled in a separately approved change before planning deletion. The configuration requests a final snapshot and retains automated backups for their retention period. Snapshots and retained data can continue to accrue storage charges.
