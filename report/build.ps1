# 青禾行情实践报告 · XeLaTeX 构建脚本
# 用法: powershell -ExecutionPolicy Bypass -File ./build.ps1
$ErrorActionPreference = "Stop"

# 优先使用 PATH 中的 xelatex，找不到时回退到本机 TeX Live 路径
$xelatex = (Get-Command xelatex -ErrorAction SilentlyContinue).Source
if (-not $xelatex) {
    $xelatex = "D:/texlive/2026/bin/windows/xelatex.exe"
}
if (-not (Test-Path $xelatex)) {
    Write-Error "未找到 xelatex，请安装 TeX Live 或将其加入 PATH"
    exit 1
}

Push-Location $PSScriptRoot
try {
    for ($pass = 1; $pass -le 2; $pass++) {
        Write-Host "==> xelatex pass $pass ($xelatex)"
        & $xelatex -interaction=nonstopmode -file-line-error -halt-on-error main.tex | Out-Null
        if ($LASTEXITCODE -ne 0) {
            Write-Host "编译失败，日志尾部："
            Get-Content ./main.log -Tail 40
            exit $LASTEXITCODE
        }
    }

    $log = Get-Content ./main.log -Raw
    $warnings = [regex]::Matches($log, "(?m)^.*(Warning|Overfull|Underfull).*$")
    Write-Host "==> Warnings: $($warnings.Count)"
    foreach ($w in $warnings | Select-Object -First 20) { Write-Host "  $($w.Value)" }

    if ($log -match "Output written on main\.pdf \((\d+) page") {
        Write-Host "==> Pages: $($Matches[1])"
    }
    if (Test-Path ./main.pdf) {
        Write-Host "==> PDF: $((Resolve-Path ./main.pdf).Path) ($((Get-Item ./main.pdf).Length) bytes)"
    }
}
finally {
    Pop-Location
}
