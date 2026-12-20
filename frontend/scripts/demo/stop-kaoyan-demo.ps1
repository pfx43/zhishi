param([int]$MockPort = 17788, [int]$WebPort = 5173, [switch]$Quiet)
foreach ($port in @($MockPort, $WebPort)) {
  Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
}
# 关闭演示用的 Edge/Chrome 应用窗口（仅限使用演示临时 profile 的进程）
Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -like "*zhujian-demo*browser-profile*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if (-not $Quiet) { Write-Host "演示服务已关闭" -ForegroundColor Yellow }
