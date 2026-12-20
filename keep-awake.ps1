param([int]$DurationMinutes = 120)
$ErrorActionPreference = 'Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class StudioPowerRequest {
  [DllImport("kernel32.dll", SetLastError=true)]
  public static extern uint SetThreadExecutionState(uint flags);
}
'@
$statusPath = Join-Path $PSScriptRoot 'data/awake-status.txt'
$stopPath = Join-Path $PSScriptRoot 'data/stop-awake'
New-Item -ItemType Directory -Force (Split-Path $statusPath) | Out-Null
try {
  $result = [StudioPowerRequest]::SetThreadExecutionState([uint32]2147483651)
  if ($result -eq 0) { throw 'Windows rejected the power request.' }
  "Active PID=$PID until $((Get-Date).AddMinutes($DurationMinutes).ToString('o'))" | Set-Content $statusPath
  $deadline = (Get-Date).AddMinutes($DurationMinutes)
  while ((Get-Date) -lt $deadline -and -not (Test-Path -LiteralPath $stopPath)) {
    Start-Sleep -Seconds 5
  }
} finally {
  [StudioPowerRequest]::SetThreadExecutionState([uint32]2147483648) | Out-Null
  "Stopped at $((Get-Date).ToString('o'))" | Set-Content $statusPath
  if (Test-Path -LiteralPath $stopPath) { Remove-Item -LiteralPath $stopPath }
}
