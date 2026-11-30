$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$RootDir = $PSScriptRoot
$BackendTestProj = Join-Path $RootDir "backend\FraudRiskMgmt.API\FraudRiskMgmt.Tests\FraudRiskMgmt.Tests.csproj"
$FrontendDir = Join-Path $RootDir "frontend"

function Invoke-Step {
    param(
        [string]$Title,
        [scriptblock]$Command
    )

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host " [CHECK] $Title" -ForegroundColor Cyan
    Write-Host "============================================================" -ForegroundColor Cyan

    $global:LASTEXITCODE = 0
    & $Command

    if ($LASTEXITCODE -ne 0) {
        Write-Host ""
        Write-Host "[FAILED] Bước '$Title' thất bại (ExitCode: $LASTEXITCODE)." -ForegroundColor Red
        exit $LASTEXITCODE
    }

    Write-Host "[PASSED] $Title" -ForegroundColor Green
}

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()

# 1. Kiểm thử Backend & Tích hợp (.NET 8 + SQLite In-Memory)
Invoke-Step -Title "Backend Build & xUnit Tests (Release)" -Command {
    dotnet test $BackendTestProj --configuration Release
}

# 2. Kiểm tra quy tắc mã nguồn Frontend (ESLint)
Invoke-Step -Title "Frontend Lint (ESLint)" -Command {
    Push-Location $FrontendDir
    try {
        npm.cmd run lint
    }
    finally {
        Pop-Location
    }
}

# 3. Kiểm thử tương tác Frontend (Vitest)
Invoke-Step -Title "Frontend Unit & Interaction Tests (Vitest)" -Command {
    Push-Location $FrontendDir
    try {
        npm.cmd test
    }
    finally {
        Pop-Location
    }
}

# 4. Đóng gói bản build Frontend (Vite)
Invoke-Step -Title "Frontend Production Build (Vite)" -Command {
    Push-Location $FrontendDir
    try {
        npm.cmd run build
    }
    finally {
        Pop-Location
    }
}

$stopwatch.Stop()
$elapsed = [math]::Round($stopwatch.Elapsed.TotalSeconds, 2)

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host " TOÀN BỘ KIỂM TRA HỆ THỐNG ĐẠT CHUẨN ($elapsed giây)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
exit 0
