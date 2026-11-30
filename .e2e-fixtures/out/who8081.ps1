$conns = Get-NetTCPConnection -LocalPort 8081 -State Listen -ErrorAction SilentlyContinue
foreach ($c in $conns) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)"
  "PID=$($c.OwningProcess) NAME=$($p.Name) CMD=$($p.CommandLine)"
}
