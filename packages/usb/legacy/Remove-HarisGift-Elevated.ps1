# Built by Hari - MIT License
# The ONE elevated step of the one-click setup: removes what the old Hari's Gift app put where only an administrator can write.
# Never run from a user-writable path. The launcher checks this file's SHA-256 against the stick manifest, then passes
# (header + this body + one call) IN MEMORY with -EncodedCommand, so there is no file for another process to swap during the Windows prompt.
# The header (added by the launcher) pins PSModulePath and imports the system modules by absolute path before any cmdlet runs.
# Whatever the plan says, only these things can be touched: tasks named HarisGift-* (or PCManager-Helper), the firewall rule HarisGiftPhone,
# the URL ACL http://+:48778/, <Program Files>\HarisGift, <ProgramData>\HarisGift, and HKLM Run values named like Hari's Gift.
# Exit: 0 done (or nothing left), 3 a plan entry was refused (the rest still ran), 4 a step failed.
function Invoke-HariLegacyElevated {
    param([Parameter(Mandatory)][string]$PlanJson, $P = $null)
    $plan = $PlanJson | ConvertFrom-Json
    if (-not $P) {
        $sys = [Environment]::GetFolderPath('System'); $pf = [Environment]::GetFolderPath('ProgramFiles'); $pd = [Environment]::GetFolderPath('CommonApplicationData')
        $P = @{
            Pf = $pf; Pd = $pd
            Task = { param($n) $s = "$sys\schtasks.exe"; & $s /End /TN $n *> $null; & $s /Delete /TN $n /F *> $null; $LASTEXITCODE }
            Fw = { param($n) & "$sys\netsh.exe" advfirewall firewall delete rule name=$n *> $null; $LASTEXITCODE }
            Acl = { param($u) & "$sys\netsh.exe" http delete urlacl url=$u *> $null; $LASTEXITCODE }
            Collector = { Get-CimInstance Win32_Process -Filter "Name='pwsh.exe'" | Where-Object { $_.CommandLine -match 'HarisGift\\telemetry\\collector\.ps1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }
            Link = { param($p) (Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) }
            Del = { param($p) Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop }
            RunKey = { param($n) $k = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'; if (Get-ItemProperty -LiteralPath $k -Name $n -ErrorAction SilentlyContinue) { Remove-ItemProperty -LiteralPath $k -Name $n -ErrorAction Stop } }
        }
    }
    $done = New-Object System.Collections.ArrayList; $bad = New-Object System.Collections.ArrayList; $refused = New-Object System.Collections.ArrayList
    if ($plan.collector) { try { & $P.Collector } catch { } }
    foreach ($t in @($plan.tasks)) {
        if ($t -notmatch '^HarisGift-[A-Za-z0-9._-]{1,40}$' -and $t -ne 'PCManager-Helper') { [void]$refused.Add("task $t"); continue }
        $rc = & $P.Task $t
        if ($rc -eq 0 -or $rc -eq 1) { [void]$done.Add("task $t") } else { [void]$bad.Add("task $t (exit $rc)") }   # 1 = it was already gone
    }
    foreach ($n in @($plan.firewall)) {
        if ($n -ne 'HarisGiftPhone') { [void]$refused.Add("firewall $n"); continue }
        $rc = & $P.Fw $n
        if ($rc -eq 0 -or $rc -eq 1) { [void]$done.Add("firewall $n") } else { [void]$bad.Add("firewall $n (exit $rc)") }
    }
    foreach ($u in @($plan.urlAcl)) {
        if ($u -ne 'http://+:48778/') { [void]$refused.Add("urlacl $u"); continue }
        $rc = & $P.Acl $u
        if ($rc -eq 0 -or $rc -eq 1) { [void]$done.Add("urlacl $u") } else { [void]$bad.Add("urlacl $u (exit $rc)") }
    }
    foreach ($n in @($plan.hklmRun)) {
        if ($n -notmatch "^(Hari'?s ?Gift|HarisGift)") { [void]$refused.Add("run value $n"); continue }
        try { & $P.RunKey $n; [void]$done.Add("run value $n") } catch { [void]$bad.Add("run value $n") }
    }
    foreach ($f in @($plan.folders)) {
        if ($f -ne 'programFiles' -and $f -ne 'programData') { [void]$refused.Add("folder $f"); continue }
        $root = $(if ($f -eq 'programFiles') { $P.Pf } else { $P.Pd })
        $dir = $root.TrimEnd('\') + '\HarisGift'
        if (-not (Test-Path -LiteralPath $dir)) { [void]$done.Add("folder $dir (not there)"); continue }
        if (& $P.Link $dir) { [void]$refused.Add("folder $dir (is a link)"); continue }
        try { & $P.Del $dir; [void]$done.Add("folder $dir") } catch { [void]$bad.Add("folder $dir") }
    }
    $code = $(if ($bad.Count) { 4 } elseif ($refused.Count) { 3 } else { 0 })
    [pscustomobject]@{ Code = $code; Done = @($done); Failed = @($bad); Refused = @($refused) }
}
