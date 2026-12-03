param([int]$Port = 8787)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  if (-not (Test-Path 'node_modules/express')) { npm ci --registry=https://registry.npmmirror.com; if ($LASTEXITCODE -ne 0) { throw 'Backend install failed' } }
  if (-not (Test-Path 'frontend/node_modules/vite')) { npm --prefix frontend ci --registry=https://registry.npmmirror.com; if ($LASTEXITCODE -ne 0) { throw 'Frontend install failed' } }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw 'Build failed' }
  $env:PORT = $Port
  Write-Host "青禾行情 → http://localhost:$Port" -ForegroundColor Cyan
  npm start
} finally { Pop-Location }
