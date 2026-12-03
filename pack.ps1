$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$out = Join-Path (Split-Path $root -Parent) 'qinghe-coursework.zip'
if (Test-Path $out) { throw "Archive already exists: $out" }
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  $files = Get-ChildItem -LiteralPath $root -Recurse -File -Force | Where-Object {
    $_.FullName -notmatch '[\\/](node_modules|template-original|\.tools|\.git|\.vercel)[\\/]' -and
    $_.Extension -notin @('.log', '.aux', '.out', '.sqlite', '.sqlite-shm', '.sqlite-wal')
  }
  foreach ($file in $files) {
    $name = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, "stock-material/$name", [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  }
} finally { $archive.Dispose() }
Get-Item -LiteralPath $out | Select-Object FullName, Length
