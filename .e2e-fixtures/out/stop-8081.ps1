$conns = Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue
$ids = @($conns | ForEach-Object { $_.OwningProcess } | Sort-Object -Unique)
foreach ($id in $ids) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
  Write-Output ("pid=" + $id + " name=" + $p.Name + " cmd=" + $p.CommandLine)
  if ($p.Name -like '*python*') { Stop-Process -Id $id -Force; Write-Output ("stopped " + $id) }
  else { Write-Output ("skipped " + $id) }
}
if ($ids.Count -eq 0) { Write-Output "no listener on 8081" }
