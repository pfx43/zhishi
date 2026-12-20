<#
  一键重置演示状态（服务不重启）：把模拟后端内存状态恢复到「12/20 早晨、尚未顺延、尚未核销」，
  并提示在应用窗口按 Ctrl+Shift+R 清空前端缓存（晨间弹窗是否已关闭记录在浏览器 localStorage）。
  想连窗口一起彻底恢复，直接再跑一次 npm run demo:kaoyan。
#>
param([int]$MockPort = 17788)
$body = @{ reset = $true } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$MockPort/__mock/config" -ContentType "application/json" -Body $body | Out-Null
Write-Host "模拟数据已重置到 2026-12-20 早晨初始状态。请在应用窗口按 Ctrl+Shift+R 刷新（或重新运行 npm run demo:kaoyan）。" -ForegroundColor Green
