<#
  Press the Line - minimal static file server.

  The game has no build step and no package manager, and the author's machine has
  neither Python nor Node. But `file://` cannot prove anything: the CDN
  dependencies (Leaflet, Phaser) may not load from a file origin, and without
  Leaflet `ancient-map.html` throws before any of its own code runs. So any real
  check has to go over HTTP.

  Usage, from the repo root:
      powershell -ExecutionPolicy Bypass -File tools/serve.ps1
      powershell -ExecutionPolicy Bypass -File tools/serve.ps1 -Port 8200

  Then open http://127.0.0.1:8123/index.html (or /tools/harness.html).
  Ctrl+C to stop. Binds to 127.0.0.1 only - never exposed off the machine.
#>
param(
  [int]$Port = 8123,
  [string]$Root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
)

$prefix = "http://127.0.0.1:$Port/"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)

$mime = @{
  '.html' = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8'
  '.json' = 'application/json; charset=utf-8'
  '.png'  = 'image/png'
  '.jpg'  = 'image/jpeg'
  '.svg'  = 'image/svg+xml'
  '.ico'  = 'image/x-icon'
  '.md'   = 'text/plain; charset=utf-8'
}

try { $listener.Start() }
catch { Write-Error "Could not bind $prefix - is something already on port $Port?"; exit 1 }

Write-Host "Serving $Root at $prefix"
Write-Host "  game     $prefix`index.html"
Write-Host "  harness  $prefix`tools/harness.html"
Write-Host "Ctrl+C to stop."

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $rel = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
    if ($rel -eq '') { $rel = 'index.html' }
    $path = Join-Path $Root $rel

    # Keep the server inside the repo: reject anything that escapes $Root.
    $full = $null
    try { $full = [System.IO.Path]::GetFullPath($path) } catch {}
    $inRoot = $full -and $full.StartsWith($Root, [StringComparison]::OrdinalIgnoreCase)

    if ($inRoot -and (Test-Path -LiteralPath $full -PathType Leaf)) {
      $bytes = [System.IO.File]::ReadAllBytes($full)
      $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
      $ctx.Response.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
      # No caching: the whole point is to re-read a file you just edited.
      $ctx.Response.Headers.Add('Cache-Control', 'no-store, no-cache, must-revalidate')
      $ctx.Response.ContentLength64 = $bytes.Length
      $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
      Write-Host ("200 /{0}" -f $rel)
    } else {
      $ctx.Response.StatusCode = 404
      $msg = [System.Text.Encoding]::UTF8.GetBytes("404 /$rel")
      $ctx.Response.OutputStream.Write($msg, 0, $msg.Length)
      Write-Host ("404 /{0}" -f $rel)
    }
    $ctx.Response.OutputStream.Close()
  }
} finally {
  $listener.Stop(); $listener.Close()
  Write-Host "server stopped"
}
