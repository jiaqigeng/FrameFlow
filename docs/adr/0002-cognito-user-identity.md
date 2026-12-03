# ADR 0002 · FrameFlow user sign-in

Accepted November 29, 2026. Amazon Cognito is the sole sign-in provider for FrameFlow users across releases.

Use an Amazon Cognito user pool in Ohio for FrameFlow application users. As of December 2, 2026, users can register themselves on the hosted sign-in page and confirm ownership of their email. Cognito issues tokens to the public web app client. The client uses the authorization code flow with an S256 PKCE challenge. It must generate a new verifier and state for each sign-in, validate state on return, and exchange the code with the original verifier and redirect URI. [AWS authorization endpoint](https://docs.aws.amazon.com/cognito/latest/developerguide/authorization-endpoint.html)

The authenticated upload API validates the access token's signature against the configured pool's keys, its expiry, issuer, `token_use=access` and `client_id`. The verified `iss` and `sub` map to `users.auth_issuer` and `users.auth_subject`. The API signs a short-lived URL for the resulting owner's S3 object. This keeps AWS credentials in the API and lets a user update their email while retaining the same video library. [Upload schema](../../db/migrations/001_uploads.sql) · [AWS token verification](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-tokens-verifying-a-jwt.html)
