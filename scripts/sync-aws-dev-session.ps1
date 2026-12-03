param(
    [Parameter(Mandatory)] [ValidatePattern('^[0-9a-f]{64}$')] [string]$ContainerId,
    [switch]$Watch
)
$ErrorActionPreference = 'Stop'

function Sync-Session {
    try {
        $session = aws configure export-credentials --profile frameflow --format process 2>$null | ConvertFrom-Json
        $expires = [datetimeoffset]$session.Expiration
        if ($LASTEXITCODE -ne 0 -or $session.Version -ne 1 -or !$session.AccessKeyId -or
            !$session.SecretAccessKey -or !$session.SessionToken -or $expires -le [datetimeoffset]::UtcNow.AddSeconds(30)) {
            throw 'Invalid session.'
        }
    } catch {
        throw 'The local API needs an active AWS CLI login for the frameflow profile.'
    }
    $session.Expiration = $expires.UtcDateTime.ToString('o')
    # Both the temporary file and the rename target are in the API's private tmpfs.
    $install = 'umask 077; cd /run/frameflow-aws; tmp=$(mktemp .session.XXXXXXXX); cat > "$tmp"; mv -f "$tmp" session.json'
    $session | ConvertTo-Json -Compress | docker exec -i $ContainerId sh -ec $install
    if ($LASTEXITCODE -ne 0) { throw 'Could not refresh the development API credentials.' }
}

if (!$Watch) {
    Sync-Session
    return
}

# Re-running the launcher can reuse an existing API container and its watcher.
$created = $false
$watchLock = [Threading.Mutex]::new($true, "Local\FrameFlowAws-$ContainerId", [ref]$created)
try {
    if (!$created) { return }
    while ($true) {
        Start-Sleep -Seconds 60
        $running = docker inspect --format '{{.State.Running}}' $ContainerId 2>$null
        if ($LASTEXITCODE -ne 0 -or $running -ne 'true') { return }
        try {
            Sync-Session
        } catch {
            # Keep watching so a renewed host login reaches the same running API.
            continue
        }
    }
} finally {
    $watchLock.Dispose()
}
