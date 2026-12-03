# Starts the loopback-only development app with local PostgreSQL and the shared
# Ohio Cognito, S3 and SQS resources. Only the API receives the temporary session.
$ErrorActionPreference = 'Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $bundled = Join-Path $PWD 'build/tools/terraform/terraform.exe'
    $terraform = if (Test-Path -LiteralPath $bundled) { $bundled } else { (Get-Command terraform).Source }
    $outputs = & $terraform '-chdir=infra/terraform' output -json | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$outputs.cognito_auth.value.client_id) {
        throw 'The deployed FrameFlow Terraform outputs are required.'
    }
    $env:COGNITO_ISSUER = $outputs.cognito_auth.value.issuer
    $env:COGNITO_CLIENT_ID = $outputs.cognito_auth.value.client_id
    $env:COGNITO_USER_POOL_ID = $outputs.cognito_auth.value.user_pool_id
    $env:COGNITO_LOGIN_ORIGIN = $outputs.cognito_auth.value.login_origin
    $env:MEDIA_BUCKET = $outputs.media_bucket_name.value
    $env:JOBS_QUEUE_URL = $outputs.jobs_queue_url.value
    $env:AWS_REGION = 'us-east-2'
    $compose = @('compose', '-f', 'docker-compose.yml', '-f', 'compose.aws-dev.yml')
    docker @compose up -d --build --wait
    if ($LASTEXITCODE -ne 0) { throw 'Compose could not start the development app.' }

    $containerId = docker @compose ps -q api
    if ($LASTEXITCODE -ne 0 -or $containerId -notmatch '^[0-9a-f]{64}$') {
        throw 'The development API container could not be located.'
    }
    $syncScript = Join-Path $PSScriptRoot 'sync-aws-dev-session.ps1'
    & $syncScript -ContainerId $containerId

    $watchArguments = '-NoLogo -NoProfile -NonInteractive -File "{0}" -ContainerId {1} -Watch' -f $syncScript, $containerId
    $watchShell = if ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' }
    Start-Process -FilePath (Join-Path $PSHOME $watchShell) -ArgumentList $watchArguments -WindowStyle Hidden
    Write-Host 'FrameFlow is ready. The API refreshes credentials while your frameflow CLI login is active.'
} finally {
    Pop-Location
}
