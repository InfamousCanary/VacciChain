# PowerShell script to test security headers on VacciChain frontend and backend
# Usage: .\scripts\test-security-headers.ps1 [FrontendURL] [BackendURL]
# Default URLs: http://localhost:3000 and http://localhost:4000
#
# Verifies the production header policy (CSP, HSTS, framing, MIME sniffing,
# referrer and permissions policies) across every SPA route and the backend API.
# Exits non-zero if any required header is missing or misconfigured.

param(
    [string]$FrontendUrl = "http://localhost:3000",
    [string]$BackendUrl = "http://localhost:4000",
    [switch]$SkipHsts
)

Write-Host "🔒 VacciChain Security Headers Test" -ForegroundColor Cyan
Write-Host "====================================" -ForegroundColor Cyan
Write-Host ""

# SPA routes that must all serve the production header policy
$SpaRoutes = @(
    "/",
    "/login",
    "/register",
    "/dashboard",
    "/vaccinations",
    "/vaccinations/new",
    "/records",
    "/verify",
    "/wallet",
    "/settings",
    "/not-found-route"
)

# Directives the production CSP must contain (wallet integrations included)
$RequiredCspDirectives = @(
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'"
)

# Directives that must NOT appear in the production CSP
$ForbiddenCspDirectives = @(
    "unsafe-eval",
    "unsafe-inline",
    "*"
)

# Wallet / Stellar endpoints that must be reachable from the browser
$RequiredCspHosts = @(
    "horizon.stellar.org",
    "soroban-testnet.stellar.org",
    "soroban.stellar.org"
)

$script:Failures = New-Object System.Collections.Generic.List[string]

function Add-Failure {
    param([string]$Message)
    $script:Failures.Add($Message) | Out-Null
    Write-Host "  ✗ $Message" -ForegroundColor Red
}

function Get-ResponseHeaders {
    param(
        [string]$Url,
        [string]$Method = "Head"
    )

    try {
        $response = Invoke-WebRequest -Uri $Url -Method $Method -UseBasicParsing -ErrorAction Stop
        return $response.Headers
    } catch {
        # Some servers reject HEAD on SPA routes; fall back to GET.
        if ($Method -eq "Head") {
            try {
                $response = Invoke-WebRequest -Uri $Url -Method Get -UseBasicParsing -ErrorAction Stop
                return $response.Headers
            } catch {
                return $null
            }
        }
        return $null
    }
}

function Test-Header {
    param(
        [hashtable]$Headers,
        [string]$Url,
        [string]$HeaderName,
        [string]$ExpectedValue = "",
        [string]$ExpectedExact = ""
    )

    if ($null -eq $Headers) {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "ERROR - Could not connect to $Url" -ForegroundColor Red
        Add-Failure "$Url - $HeaderName (connection error)"
        return $false
    }

    $header = $Headers[$HeaderName]
    if ($header -is [array]) { $header = $header -join ", " }

    if (-not $header) {
        Write-Host "✗ " -ForegroundColor Red -NoNewline
        Write-Host "${HeaderName}: " -NoNewline
        Write-Host "NOT FOUND" -ForegroundColor Red
        Add-Failure "$Url - $HeaderName missing"
        return $false
    }

    Write-Host "✓ " -ForegroundColor Green -NoNewline
    Write-Host "${HeaderName}: $header"

    $ok = $true
    if ($ExpectedExact -and ($header -ne $ExpectedExact)) {
        Write-Host "  ⚠ Expected exactly: $ExpectedExact" -ForegroundColor Yellow
        Add-Failure "$Url - $HeaderName expected '$ExpectedExact' but got '$header'"
        $ok = $false
    }
    if ($ExpectedValue -and ($header -notmatch $ExpectedValue)) {
        Write-Host "  ⚠ Expected to match: $ExpectedValue" -ForegroundColor Yellow
        Add-Failure "$Url - $HeaderName does not match '$ExpectedValue'"
        $ok = $false
    }
    return $ok
}

function Test-CspPolicy {
    param(
        [hashtable]$Headers,
        [string]$Url
    )

    $csp = $Headers["Content-Security-Policy"]
    if ($csp -is [array]) { $csp = $csp -join ", " }

    if (-not $csp) {
        Write-Host "✗ Content-Security-Policy: NOT FOUND" -ForegroundColor Red
        Add-Failure "$Url - Content-Security-Policy missing"
        return $false
    }

    Write-Host "✓ Content-Security-Policy: $csp" -ForegroundColor Green
    $ok = $true

    foreach ($directive in $RequiredCspDirectives) {
        if ($csp -notmatch [regex]::Escape($directive)) {
            Write-Host "  ⚠ Missing CSP directive: $directive" -ForegroundColor Yellow
            Add-Failure "$Url - CSP missing directive '$directive'"
            $ok = $false
        }
    }

    foreach ($hostName in $RequiredCspHosts) {
        if ($csp -notmatch [regex]::Escape($hostName)) {
            Write-Host "  ⚠ CSP does not allow wallet host: $hostName" -ForegroundColor Yellow
            Add-Failure "$Url - CSP missing wallet host '$hostName'"
            $ok = $false
        }
    }

    foreach ($forbidden in $ForbiddenCspDirectives) {
        if ($csp -match [regex]::Escape($forbidden)) {
            Write-Host "  ⚠ CSP contains forbidden value: $forbidden" -ForegroundColor Yellow
            Add-Failure "$Url - CSP contains forbidden value '$forbidden'"
            $ok = $false
        }
    }

    return $ok
}

function Test-FrontendRoute {
    param([string]$Route)

    $url = "$FrontendUrl$Route"
    Write-Host "Testing Frontend route: $url" -ForegroundColor Blue
    Write-Host "----------------------------------------"

    $headers = Get-ResponseHeaders -Url $url
    $pass = $true

    $pass = (Test-CspPolicy -Headers $headers -Url $url) -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Frame-Options" -ExpectedExact "DENY") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Content-Type-Options" -ExpectedExact "nosniff") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Referrer-Policy" -ExpectedExact "strict-origin-when-cross-origin") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Permissions-Policy" -ExpectedValue "camera=\(\)") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Cross-Origin-Opener-Policy" -ExpectedValue "same-origin") -and $pass

    if (-not $SkipHsts) {
        $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Strict-Transport-Security" -ExpectedValue "max-age=\d+") -and $pass
    }

    Write-Host ""
    return $pass
}

function Test-BackendEndpoint {
    param([string]$Path)

    $url = "$BackendUrl$Path"
    Write-Host "Testing Backend API: $url" -ForegroundColor Blue
    Write-Host "----------------------------------------"

    $headers = Get-ResponseHeaders -Url $url
    $pass = $true

    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Frame-Options" -ExpectedExact "DENY") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "X-Content-Type-Options" -ExpectedExact "nosniff") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Referrer-Policy" -ExpectedExact "strict-origin-when-cross-origin") -and $pass
    $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Permissions-Policy" -ExpectedValue "camera=\(\)") -and $pass
    $pass = (Test-CspPolicy -Headers $headers -Url $url) -and $pass

    if (-not $SkipHsts) {
        $pass = (Test-Header -Headers $headers -Url $url -HeaderName "Strict-Transport-Security" -ExpectedValue "max-age=\d+") -and $pass
    }

    Write-Host ""
    return $pass
}

$frontendPass = $true
foreach ($route in $SpaRoutes) {
    $frontendPass = (Test-FrontendRoute -Route $route) -and $frontendPass
}

$backendPass = $true
foreach ($path in @("/health", "/api/health")) {
    $backendPass = (Test-BackendEndpoint -Path $path) -and $backendPass
}

Write-Host "====================================" -ForegroundColor Cyan

# Summary
if ($frontendPass -and $backendPass -and $script:Failures.Count -eq 0) {
    Write-Host "✓ All security headers are properly configured!" -ForegroundColor Green
    Write-Host ""
    Write-Host "Next steps:" -ForegroundColor Blue
    Write-Host "1. Test with securityheaders.com for comprehensive analysis"
    Write-Host "2. Test with Mozilla Observatory: https://observatory.mozilla.org/"
    Write-Host "3. Verify CSP doesn't break functionality in browser console"
    exit 0
} else {
    Write-Host "✗ Some security headers are missing or misconfigured" -ForegroundColor Red
    Write-Host ""
    Write-Host "Failures ($($script:Failures.Count)):" -ForegroundColor Yellow
    foreach ($failure in $script:Failures) {
        Write-Host "  - $failure" -ForegroundColor Yellow
    }
    Write-Host ""
    Write-Host "Troubleshooting:" -ForegroundColor Yellow
    Write-Host "1. Ensure Docker containers are running: docker compose up"
    Write-Host "2. Check Nginx configuration: frontend/nginx.conf"
    Write-Host "3. Check backend middleware: backend/src/middleware/securityHeaders.js"
    Write-Host "4. Restart services after configuration changes"
    exit 1
}
