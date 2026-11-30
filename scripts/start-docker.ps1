# Use Compose itself to resolve shell/.env precedence; never source private files.
$composeArguments = $args
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
try {
    $composeEnvironment = & docker compose config --environment
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    $configured = $composeEnvironment | Where-Object { $_ -cmatch '^LIVEKIT_HOST_IP=' } | Select-Object -Last 1
    if ($configured) { $env:LIVEKIT_HOST_IP = $configured.Substring('LIVEKIT_HOST_IP='.Length) }
    if ([string]::IsNullOrWhiteSpace($env:LIVEKIT_HOST_IP)) {
        try {
            # Find the preferred IPv4 route without sending network traffic.
            $route = Find-NetRoute -RemoteIPAddress '1.1.1.1' -ErrorAction Stop |
                Where-Object { $_.IPAddress -and $_.IPAddress -notmatch '^(127\.|169\.254\.|0\.)' } |
                Select-Object -First 1
            $env:LIVEKIT_HOST_IP = $route.IPAddress
        } catch {
            $env:LIVEKIT_HOST_IP = ''
        }
        if ([string]::IsNullOrWhiteSpace($env:LIVEKIT_HOST_IP)) {
            $env:LIVEKIT_HOST_IP = '127.0.0.1'
            Write-Warning 'Host IPv4 detection failed; using loopback. Set LIVEKIT_HOST_IP if voice media cannot connect.'
        }
    }
    Write-Host "Docker voice media host: $env:LIVEKIT_HOST_IP"
    & docker compose up --build @composeArguments
    exit $LASTEXITCODE
} catch {
    Write-Error $_
    exit 1
}
