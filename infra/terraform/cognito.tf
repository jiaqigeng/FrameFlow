locals {
  web_origins = ["http://localhost:3000", "http://127.0.0.1:3000"]
}

resource "aws_cognito_user_pool" "users" {
  name                     = "${local.name}-users"
  user_pool_tier           = "ESSENTIALS"
  deletion_protection      = "ACTIVE"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  password_policy {
    minimum_length                   = 12
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 3
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }
}

resource "aws_cognito_user_pool_domain" "login" {
  domain                = "${local.name}-${substr(sha256(var.project_id), 0, 12)}"
  user_pool_id          = aws_cognito_user_pool.users.id
  managed_login_version = 2
}

resource "aws_cognito_user_pool_client" "web" {
  name                                 = "${local.name}-web"
  user_pool_id                         = aws_cognito_user_pool.users.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email"]
  supported_identity_providers         = ["COGNITO"]
  callback_urls                        = [for origin in local.web_origins : "${origin}/auth/callback"]
  logout_urls                          = [for origin in local.web_origins : "${origin}/"]
  default_redirect_uri                 = "http://localhost:3000/auth/callback"
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true

  # The SDK's default refresh flow is incompatible with rotating refresh tokens.
  explicit_auth_flows    = ["ALLOW_USER_SRP_AUTH"]
  access_token_validity  = 15
  id_token_validity      = 15
  refresh_token_validity = 1

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  refresh_token_rotation {
    feature                    = "ENABLED"
    retry_grace_period_seconds = 10
  }
}

# Managed login v2 needs a style for each app client provisioned via the API.
resource "aws_cognito_managed_login_branding" "web" {
  user_pool_id                = aws_cognito_user_pool.users.id
  client_id                   = aws_cognito_user_pool_client.web.id
  use_cognito_provided_values = true
  depends_on                  = [aws_cognito_user_pool_domain.login]
}

output "cognito_auth" {
  description = "Public settings for the web sign-in flow and API token verification."
  value = {
    user_pool_id = aws_cognito_user_pool.users.id
    client_id    = aws_cognito_user_pool_client.web.id
    issuer       = "https://${aws_cognito_user_pool.users.endpoint}"
    login_origin = "https://${aws_cognito_user_pool_domain.login.domain}.auth.${local.region}.amazoncognito.com"
  }
}
