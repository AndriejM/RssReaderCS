$dirs = @('.e2e-fixtures', '.e2e-fixtures\out', '.e2e-fixtures\shots', '.e2e-fixtures\node_modules')
foreach ($d in $dirs) {
  if (Test-Path $d) {
    $m = Get-ChildItem -Recurse -File $d | Measure-Object -Sum Length
    Write-Output ("{0}: {1} files {2:N1} MB" -f $d, $m.Count, ($m.Sum / 1MB))
  } else { Write-Output "${d} : absent" }
}
Write-Output '--- root untracked ---'
git status --short
