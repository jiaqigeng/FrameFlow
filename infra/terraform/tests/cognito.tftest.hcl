mock_provider "aws" {}

variables {
  project_id = "123456789012"
}

run "development_user_sign_in" {
  command = plan

  assert {
    condition = (
      aws_cognito_user_pool.users.username_attributes == toset(["email"]) &&
      aws_cognito_user_pool.users.auto_verified_attributes == toset(["email"]) &&
      !aws_cognito_user_pool.users.admin_create_user_config[0].allow_admin_create_user_only
    )
    error_message = "Users must be able to sign up with their email and verify it through Cognito."
  }

  assert {
    condition = (
      aws_cognito_user_pool.users.user_pool_tier == "ESSENTIALS" &&
      aws_cognito_user_pool_domain.login.managed_login_version == 2 &&
      aws_cognito_managed_login_branding.web.use_cognito_provided_values
    )
    error_message = "The web client needs an Essentials user pool, a managed login v2 domain, and a default branding style."
  }

  assert {
    condition = (
      !aws_cognito_user_pool_client.web.generate_secret &&
      aws_cognito_user_pool_client.web.allowed_oauth_flows_user_pool_client &&
      aws_cognito_user_pool_client.web.allowed_oauth_flows == toset(["code"]) &&
      aws_cognito_user_pool_client.web.allowed_oauth_scopes == toset(["openid", "email"]) &&
      aws_cognito_user_pool_client.web.supported_identity_providers == toset(["COGNITO"]) &&
      aws_cognito_user_pool_client.web.enable_token_revocation &&
      aws_cognito_user_pool_client.web.prevent_user_existence_errors == "ENABLED"
    )
    error_message = "The public web client must use the authorization code flow with only the sign-in scopes, user existence masking, and token revocation."
  }

  assert {
    condition = (
      aws_cognito_user_pool_client.web.default_redirect_uri == "http://localhost:3000/auth/callback" &&
      aws_cognito_user_pool_client.web.callback_urls == toset([
        "http://localhost:3000/auth/callback",
        "http://127.0.0.1:3000/auth/callback",
      ]) &&
      aws_cognito_user_pool_client.web.logout_urls == toset([
        "http://localhost:3000/",
        "http://127.0.0.1:3000/",
      ])
    )
    error_message = "The development web client must allow only the registered local callback and sign-out URLs."
  }
}
