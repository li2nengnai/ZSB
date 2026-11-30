$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "Starting ZSB Backend on http://127.0.0.1:8000 ..."
Start-Process pwsh -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload"

Write-Host "Starting ZSB Frontend on http://127.0.0.1:5173 ..."
Start-Process pwsh -ArgumentList "-NoExit", "-Command", "cd '$root\frontend'; npm run dev"
