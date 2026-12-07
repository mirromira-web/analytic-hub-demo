# Start all 4 local Analytic HUB services in separate PowerShell windows
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Py = Join-Path $Root ".venv\Scripts\python.exe"

if (-not (Test-Path $Py)) {
    Write-Error "Virtual environment not found at $Py. Run: python -m venv .venv; .\.venv\Scripts\pip.exe install -r requirements.txt"
    exit 1
}

Write-Host "Starting OpenMetadata Sandbox on http://127.0.0.1:8585 ..." -ForegroundColor Magenta
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\openmetadata-sandbox'; & '$Py' -m uvicorn app.main:app --port 8585 --reload"

Write-Host "Starting Test Confluence Sandbox on http://127.0.0.1:8090 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\confluence-sandbox'; & '$Py' -m uvicorn app.main:app --port 8090 --reload"

Start-Sleep -Seconds 2

Write-Host "Starting Analytic HUB Backend on http://127.0.0.1:8000 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\backend'; & '$Py' -m uvicorn app.main:app --port 8000 --reload"

Write-Host "Starting Analytic HUB Frontend on http://localhost:3000 ..." -ForegroundColor Yellow
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$Root\frontend'; npm run dev -- --port 3000"

Write-Host "All 4 services launched!" -ForegroundColor Green
Write-Host "  Analytic HUB UI:      http://localhost:3000"
Write-Host "  OpenMetadata UI:      http://127.0.0.1:8585"
Write-Host "  Test Confluence UI:   http://127.0.0.1:8090"
Write-Host "  Backend API Docs:     http://127.0.0.1:8000/docs"
