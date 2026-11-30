$ps = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" |
    Where-Object { $_.CommandLine -like '*rss-ext-profile*' }
$ids = @($ps | ForEach-Object { $_.ProcessId })
foreach ($id in $ids) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
Write-Output ("killed=" + $ids.Count)
