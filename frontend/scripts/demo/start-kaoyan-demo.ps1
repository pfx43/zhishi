<#
  竹渐 · 考研数一（高数一）本地演示一键启动。

  拉起：
    1) 模拟后端  node scripts/mock-preview-server.mjs   (MOCK_SCENARIO=kaoyan_math1, MOCK_TODAY=2026-12-20, :17788)
    2) 前端      vite dev                                (:5173，/api 代理到模拟后端)
    3) Edge/Chrome 无地址栏应用窗口（--app）

  模式（-Mode）：
    - Resume : 保留上次数据（保留上次对模拟数据的修改及本地偏好）
    - Fresh  : 完全重新开始（清空上次模拟状态与浏览器缓存，从 2026-12-20 早晨初始状态重新进入）

  用法（在 zhishi/frontend 目录下）：
    npm run demo:kaoyan            # 完全重新开始并打开窗口
    npm run demo:kaoyan:resume     # 保留上次数据并打开窗口
    npm run demo:kaoyan:fresh      # 完全重新开始并打开窗口
    npm run demo:reset             # 彩排后一键重置演示状态（不重启服务，约 1 秒）
    npm run demo:stop              # 关闭演示服务
#>
param(
  [ValidateSet("Resume", "Fresh")]
  [string]$Mode = "Fresh",
  [int]$MockPort = 17788,
  [int]$WebPort = 5173,
  [string]$Today = "2026-12-20",
  [switch]$NoWindow
)
$ErrorActionPreference = "Stop"
$frontend = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$mock = "http://127.0.0.1:$MockPort"
$web = "http://127.0.0.1:$WebPort"
$dataDir = Join-Path $env:LOCALAPPDATA "ZhujianDemo"
$logDir = Join-Path $dataDir "logs"
$stateFile = Join-Path $dataDir "kaoyan-state.json"
$profile = Join-Path $dataDir "browser-profile"
New-Item -ItemType Directory -Force $logDir | Out-Null

function Test-Up($url) { try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 $url).StatusCode -lt 500 } catch { $false } }
function Wait-Up($url, $name, $seconds = 60) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while ((Get-Date) -lt $deadline) { if (Test-Up $url) { return }; Start-Sleep -Milliseconds 400 }
  throw "$name 启动超时：$url（日志目录 $logDir）"
}

function Stop-DemoBrowser {
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -eq "msedge.exe" -or $_.Name -eq "chrome.exe") -and
    $_.CommandLine -and $_.CommandLine -like "*ZhujianDemo*browser-profile*"
  } | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
  }
}

# 先清理旧演示服务，避免端口冲突
& (Join-Path $PSScriptRoot "stop-kaoyan-demo.ps1") -MockPort $MockPort -WebPort $WebPort -Quiet

if ($Mode -eq "Fresh") {
  Stop-DemoBrowser
  Start-Sleep -Milliseconds 300
  if (Test-Path $stateFile) { Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue }
  if (Test-Path $profile) { Remove-Item -LiteralPath $profile -Recurse -Force -ErrorAction SilentlyContinue }
}

$env:PORT = "$MockPort"
$env:MOCK_SCENARIO = "kaoyan_math1"
$env:MOCK_TODAY = $Today
$env:MOCK_PLANNING_MODE = "enabled"
$env:MOCK_STATE_FILE = $stateFile
$env:MOCK_FRESH_START = if ($Mode -eq "Fresh") { "1" } else { "0" }
Start-Process -FilePath "node" -ArgumentList "scripts/mock-preview-server.mjs" -WorkingDirectory $frontend `
  -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "mock.out.log") -RedirectStandardError (Join-Path $logDir "mock.err.log") | Out-Null
Wait-Up "$mock/health" "模拟后端" 20

$env:NODE_ENV = "production"
$env:ZHISHI_DEV_BACKEND = $mock
$env:VITE_API_BASE = ""
Start-Process -FilePath "node" -ArgumentList @("node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "$WebPort", "--strictPort") -WorkingDirectory $frontend `
  -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logDir "web.out.log") -RedirectStandardError (Join-Path $logDir "web.err.log") | Out-Null
Wait-Up $web "前端" 90

# 预热首屏，避免现场第一次打开编译卡顿
try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 "$web/" | Out-Null } catch {}

$modeLabel = if ($Mode -eq "Resume") { "保留上次数据" } else { "完全重新开始" }
Write-Host "演示服务已就绪：$web  （模式：$modeLabel | 场景 kaoyan_math1 | 今天 = $Today）" -ForegroundColor Green
if ($NoWindow) { return }

$edge = @("C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", "C:\Program Files\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", "C:\Program Files (x86)\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$browser = if ($edge) { $edge } else { $chrome }
if (-not $browser) { Write-Warning "未找到 Edge/Chrome，请手动打开 $web"; return }
New-Item -ItemType Directory -Force $profile | Out-Null
Start-Process -FilePath $browser -ArgumentList @("--app=$web", "--user-data-dir=`"$profile`"", "--window-size=1440,900", "--no-first-run", "--no-default-browser-check", "--disable-features=Translate")
