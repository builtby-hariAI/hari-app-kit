# Built by Hari - MIT License
# Tests of the one-click setup. Everything runs against a fake legacy install in a temp tree: fake scheduled tasks and processes (injected
# provider shims), fake Run entries under a throw-away HKCU test key, fake installers and a fake elevation runner. It never changes this PC:
# no real task, process, firewall rule, registry value outside the test key, installer or UAC prompt, and no window.
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\oneclick.test.ps1
$ErrorActionPreference = 'Stop'
$usb = Split-Path -Parent $PSScriptRoot
. (Join-Path $usb 'launcher\HariApps.Core.ps1')
. (Join-Path $usb 'launcher\HariApps.OneClick.ps1')
$legacyDir = Join-Path $usb 'legacy'
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('hari-oc-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
Set-HariLogPath (Join-Path $tmp 'test.log')
$script:pass = 0; $script:fail = 0
function Check([string]$Name, [bool]$Cond, [string]$Extra = '') { if ($Cond) { $script:pass++; "ok   $Name" } else { $script:fail++; "FAIL $Name $Extra" } }
$regRoot = 'HKCU:\Software\HariAppsOneClickTest-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$KEYS = @{ 'pc-manager' = 'f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193'; 'hariai' = '9537b5d6-c4e0-51b8-8bc3-48879930aeb8' }
$bodyPath = Join-Path $legacyDir 'Remove-HarisGift-Elevated.ps1'
$script:ev = New-Object System.Collections.ArrayList

function Write-F([string]$Path, [string]$Text = 'x') { $d = Split-Path -Parent $Path; if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }; [IO.File]::WriteAllText($Path, $Text) }
function New-Lnk([string]$Path, [string]$Target, [string]$ArgText) { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($Path); $s.TargetPath = $Target; $s.Arguments = $ArgText; $s.Save() }
function Get-TreeSig([string]$Dir) { (@(Get-ChildItem -LiteralPath $Dir -Recurse -Force | ForEach-Object { $_.FullName.Substring($Dir.Length) + '|' + $(if ($_.PSIsContainer) { 'd' } else { $_.Length.ToString() + (Get-FileSha256 $_.FullName) }) }) | Sort-Object) -join "`n" }

# A fake stick: manifest + two stub installers + the pinned legacy script copied where make-usb puts it.
function New-OcStick([string]$Dir, [string]$Tamper = '') {
    $root = Join-Path $Dir 'Hari Apps'; New-Item -ItemType Directory -Path (Join-Path $root 'Windows'), (Join-Path $root 'Launcher\legacy') -Force | Out-Null
    $apps = @()
    foreach ($def in @(@('pc-manager', 'PC Manager', 'PC-Manager-Setup', '0.2.0'), @('hariai', 'HariAI', 'HariAI-Setup', '0.5.0'))) {
        $f = "Windows\$($def[2])-$($def[3]).cmd"; Write-F (Join-Path $root $f) "@echo off`r`nexit /b 0`r`n"
        $apps += [pscustomobject][ordered]@{ id = $def[0]; name = $def[1]; uninstallName = $def[1]; exe = ($def[1] + '.exe'); repo = 'x/y'; optional = ($def[0] -eq 'hariai'); minWindows = '10.0'; version = $def[3]; file = $f.Replace('\', '/'); sha256 = (Get-FileSha256 (Join-Path $root $f)); size = 1 }
    }
    Copy-Item -LiteralPath $bodyPath -Destination (Join-Path $root 'Launcher\legacy\Remove-HarisGift-Elevated.ps1')
    $sha = Get-FileSha256 $bodyPath
    if ($Tamper -eq 'script') { Add-Content -LiteralPath (Join-Path $root 'Launcher\legacy\Remove-HarisGift-Elevated.ps1') -Value '# tampered' }
    if ($Tamper -eq 'installer') { Add-Content -LiteralPath (Join-Path $root 'Windows\PC-Manager-Setup-0.2.0.cmd') -Value 'rem tampered' }
    (@{ schema = 1; apps = $apps; legacy = [ordered]@{ file = 'Launcher/legacy/Remove-HarisGift-Elevated.ps1'; sha256 = $sha } } | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath (Join-Path $root 'manifest.json') -Encoding UTF8
    $root
}

# A fake PC with an old Hari's Gift on it, plus things that must NOT be touched.
function New-OcWorld([string]$Name, [switch]$NoOld, [string]$Tamper = '') {
    $w = [ordered]@{}; $base = Join-Path $tmp $Name; New-Item -ItemType Directory -Path $base | Out-Null
    $home_ = Join-Path $base 'home'; $pf = Join-Path $base 'pf'; $pd = Join-Path $base 'pd'
    $w.Base = $base; $w.Home = $home_; $w.Pf = $pf; $w.Pd = $pd; $w.Docs = Join-Path $home_ 'Documents'; $w.Ptr = Join-Path $base 'localappdata'; $w.Welcome = Join-Path $base 'welcome'; $w.Temp = Join-Path $base 'runs'
    $w.Desk = Join-Path $home_ 'Desktop'; $w.SM = Join-Path $base 'startmenu'; $w.Startup = Join-Path $base 'startup'; $w.Marker = Join-Path $base 'markers'
    New-Item -ItemType Directory -Path $w.Docs, $w.Desk, $w.SM, $w.Startup, $w.Marker, $w.Temp, $pf, $pd -Force | Out-Null
    $sh = Join-Path $home_ 'Developer\Start Here'; $w.StartHere = $sh
    # things that are not the old app's
    Write-F (Join-Path $pf 'SomethingElse\keep.txt'); Write-F (Join-Path $pd 'SomethingElse\keep.txt'); Write-F (Join-Path $home_ 'Developer\AI\OtherThing\keep.txt')
    Write-F (Join-Path $home_ 'Documents\my letter.txt'); New-Lnk (Join-Path $w.Desk 'Notes.lnk') 'C:\Windows\notepad.exe' ''; Write-F (Join-Path $sh 'my-own-notes.txt') 'mine'
    $w.RunKey = "$regRoot\$Name\Run"; $w.ApprovedKey = "$regRoot\$Name\Approved"
    New-Item -Path $w.RunKey -Force | Out-Null; New-Item -Path $w.ApprovedKey -Force | Out-Null
    New-ItemProperty -Path $w.RunKey -Name 'Spotify' -Value 'C:\Spotify\Spotify.exe' | Out-Null
    $w.Tasks = @{ 'PCManager-Sensors' = 'conhost.exe --headless C:\PF\PCManager\telemetry\run-collector.cmd'; 'OtherVendorTask' = 'other.exe' }
    $w.Procs = @(
        [pscustomobject]@{ ProcessId = 9001; Name = 'chrome.exe'; CommandLine = 'chrome.exe --profile x'; Title = '' }
        [pscustomobject]@{ ProcessId = 9002; Name = 'msedge.exe'; CommandLine = 'msedge.exe --profile-directory=Default'; Title = 'Some other site' }
        [pscustomobject]@{ ProcessId = 9003; Name = 'powershell.exe'; CommandLine = 'powershell.exe -File C:\scripts\backup-photos.ps1'; Title = '' }
        [pscustomobject]@{ ProcessId = 9004; Name = 'pwsh.exe'; CommandLine = 'pwsh.exe -File C:\PF\PCManager\telemetry\collector.ps1'; Title = '' })
    $w.Fw = @(); $w.UserDenied = @(); $w.ElevMode = 'run'; $w.AclCalls = New-Object System.Collections.ArrayList
    if (-not $NoOld) {
        foreach ($f in 'server.ps1', 'Start-HarisGift.vbs', 'server-ext.ps1', 'telemetry\collector.ps1', 'telemetry\lib\Lib.dll', 'phone\phone-server.ps1', 'phone\phone.html', 'gift-modules\a.js') { Write-F (Join-Path $sh "app\$f") 'code' }
        Write-F (Join-Path $sh 'app\settings.json') '{"theme":"dark"}'; Write-F (Join-Path $sh 'app\telemetry\state.json') '{"s":1}'; Write-F (Join-Path $sh 'app\telemetry\history\2026-01.json') '{"h":1}'
        Write-F (Join-Path $sh 'app\telemetry\crashes\c1.json') '{"c":1}'; Write-F (Join-Path $sh 'app\phone\paired-phones.json') '{"p":1}'; Write-F (Join-Path $sh 'app\phone\package.json') '{"n":"x"}'
        Write-F (Join-Path $sh 'app\server.log') 'log'; Write-F (Join-Path $sh 'index.html') '<html/>'; Write-F (Join-Path $sh 'FINISH-SETUP.md') '# x'; Write-F (Join-Path $sh 'README-FOR-HERE.txt') 'r'
        Write-F (Join-Path $sh 'data\data\tracker\t1.json') '{"t":1}'; Write-F (Join-Path $sh 'assets\pc\a.png') 'png'
        Write-F (Join-Path $home_ 'Developer\Game Mode\GameMode.ps1') 'code'; Write-F (Join-Path $home_ 'Developer\Game Mode\Game Mode.vbs') 'code'; Write-F (Join-Path $home_ 'Developer\Game Mode\keep.json') '{"keep":["a"]}'
        Write-F (Join-Path $home_ 'Developer\AI\AILife\Vault\note1.md') '# note'; Write-F (Join-Path $home_ 'Developer\AI\AILife\Voice\voice.json') '{}'; Write-F (Join-Path $home_ 'Developer\AI\AILife\Life-Importers\state\s.json') '{}'
        Write-F (Join-Path $pf 'HarisGift\telemetry\collector.ps1'); Write-F (Join-Path $pd 'HarisGift\telemetry\data.csv')
        $vbs = Join-Path $sh 'app\Start-HarisGift.vbs'
        New-Lnk (Join-Path $w.Desk "Hari's Gift.lnk") 'C:\Windows\System32\wscript.exe' ('"' + $vbs + '"'); New-Lnk (Join-Path $w.Desk 'Game Mode.lnk') 'C:\Windows\System32\wscript.exe' ('"' + (Join-Path $home_ 'Developer\Game Mode\Game Mode.vbs') + '"')
        New-Lnk (Join-Path $w.SM "Hari's Gift.lnk") 'C:\Windows\System32\wscript.exe' ('"' + $vbs + '"')
        New-ItemProperty -Path $w.RunKey -Name 'HarisGift' -Value ('wscript.exe "' + $vbs + '"') | Out-Null
        New-ItemProperty -Path $w.ApprovedKey -Name 'HarisGift' -Value ([byte[]](2, 0, 0, 0)) -PropertyType Binary | Out-Null
        $w.Tasks['HarisGift-Sensors'] = 'conhost.exe --headless cmd.exe /c pwsh collector.ps1'
        $w.Tasks['HarisGift-Helper'] = ('wscript.exe "' + $vbs + '" /helper'); $w.Tasks['HarisGift-Phone'] = 'wscript.exe phone'
        $w.Fw = @('HarisGiftPhone')
        $w.Procs += @(
            [pscustomobject]@{ ProcessId = 7001; Name = 'powershell.exe'; CommandLine = ('powershell.exe -NoProfile -File "' + $sh + '\app\server.ps1"'); Title = '' }
            [pscustomobject]@{ ProcessId = 7002; Name = 'msedge.exe'; CommandLine = 'msedge.exe --app=http://127.0.0.1:48777/ --window-size=1500,950'; Title = "Hari's Gift" }
            [pscustomobject]@{ ProcessId = 7003; Name = 'wscript.exe'; CommandLine = ('wscript.exe "' + $vbs + '" /helper'); Title = '' })
    }
    $w.Stick = New-OcStick $base $Tamper
    $w.Roots = @{ User = $home_; Pf = $pf; Pd = $pd; ShortcutDirs = @($w.Desk); StartMenuPrograms = $w.SM; StartupDir = $w.Startup; RunKey = $w.RunKey; ApprovedKey = $w.ApprovedKey; Docs = $w.Docs }
    $ww = [pscustomobject]$w
    $ww | Add-Member -NotePropertyName P -NotePropertyValue @{
        Tasks = { @($script:W.Tasks.Keys | ForEach-Object { [pscustomobject]@{ Name = $_; Action = $script:W.Tasks[$_] } }) }
        TaskXml = { param($n) "<Task><Name>$n</Name></Task>" }
        RemoveTask = { param($n) [void]$script:ev.Add("removetask:$n"); if ($script:W.UserDenied -contains $n) { return 5 }; $script:W.Tasks.Remove($n); 0 }
        Procs = { @($script:W.Procs) }
        StopProc = { param($id, $mode) [void]$script:ev.Add("stop:$id"); $script:W.Procs = @($script:W.Procs | Where-Object { $_.ProcessId -ne $id }); $true }
        StartProc = { param($e, $a) [void]$script:ev.Add('restart-old') }
        Firewall = { param($n) $script:W.Fw -contains $n }
        HklmRunNames = { param($rx) @() }
    }
    $ww | Add-Member -NotePropertyName Entries -NotePropertyValue ({ $o = @(); foreach ($id in 'pc-manager', 'hariai') { if (Test-Path -LiteralPath (Join-Path $script:W.Marker "$id.txt")) { $o += [pscustomobject]@{ Key = $KEYS[$id]; Hive = 'user'; DisplayName = $(if ($id -eq 'hariai') { 'HariAI' } else { 'PC Manager' }); DisplayVersion = $(if ($id -eq 'hariai') { '0.5.0' } else { '0.2.0' }); Publisher = 'Built by Hari'; InstallLocation = ''; UninstallString = ''; DisplayIcon = '' } } }; $o })
    $ww | Add-Member -NotePropertyName Runner -NotePropertyValue ({ param($path) $id = $(if ($path -match 'PC-Manager') { 'pc-manager' } else { 'hariai' }); [void]$script:ev.Add("install:$id"); $script:backupAtInstall = [bool](Get-ChildItem -LiteralPath $script:W.Docs -Directory -Filter "Hari's Gift backup*" -ErrorAction SilentlyContinue); Write-F (Join-Path $script:W.Marker "$id.txt") 'ok'; 0 })
    $ww | Add-Member -NotePropertyName Post -NotePropertyValue @{
        ExeResolver = { param($id) "C:\fake\$id.exe" }; SupportProbe = { param($e) $true }; Elevated = $false
        SensorRunner = { param($e) [void]$script:ev.Add('sensors'); [pscustomobject]@{ Outcome = 'on'; ExitCode = 0 } }
        Opener = { param($e) [void]$script:ev.Add("open:$e") }; Centerer = { param($n) [void]$script:ev.Add('center'); [pscustomobject]@{ Ok = $true; Detail = '' } } }
    # the elevation shim: runs the script's BODY in-process against the fake PC (the header is checked separately)
    $ww | Add-Member -NotePropertyName Elev -NotePropertyValue ({ param($scriptText)
        [void]$script:ev.Add('elevated'); $script:elevScripts += , $scriptText
        $script:backupAtElev = [bool](Test-Path -LiteralPath (Join-Path (Get-ChildItem -LiteralPath $script:W.Docs -Directory -Filter "Hari's Gift backup*" | Select-Object -First 1).FullName 'Start Here\app\settings.json'))
        if ($script:W.ElevMode -eq 'declined') { return [pscustomobject]@{ Outcome = 'declined'; ExitCode = 1223; Detail = '' } }
        if ($script:W.ElevMode -eq 'failed') { return [pscustomobject]@{ Outcome = 'failed'; ExitCode = 4; Detail = '' } }
        $json = [regex]::Match($scriptText, "-PlanJson '(.*)'").Groups[1].Value.Replace("''", "'")
        . $bodyPath
        $fp = @{ Pf = $script:W.Pf; Pd = $script:W.Pd
            Task = { param($n) [void]$script:ev.Add("elev-task:$n"); $script:W.Tasks.Remove($n); 0 }
            Fw = { param($n) [void]$script:ev.Add("elev-fw:$n"); $script:W.Fw = @($script:W.Fw | Where-Object { $_ -ne $n }); 0 }
            Acl = { param($u) [void]$script:W.AclCalls.Add($u); 0 }; Collector = { [void]$script:ev.Add('elev-collector') }
            Link = { param($p) Test-HariIsLink $p }; Del = { param($p) Remove-Item -LiteralPath $p -Recurse -Force -ErrorAction Stop }; RunKey = { param($n) } }
        $r = Invoke-HariLegacyElevated -PlanJson $json -P $fp
        $script:lastElevResult = $r
        [pscustomobject]@{ Outcome = $(if ($r.Code -eq 0) { 'ok' } elseif ($r.Code -eq 3) { 'refused' } else { 'failed' }); ExitCode = $r.Code; Detail = '' } })
    $script:W = $ww; $ww
}
function Invoke-OcFlow($w, [string]$Name = '', [switch]$DryRun, [switch]$NoElev) {
    $script:W = $w; $script:ev.Clear(); $script:elevScripts = @(); $script:backupAtInstall = $false; $script:backupAtElev = $false
    $a = @{ StickRoot = $w.Stick; Entries = $w.Entries; Roots = $w.Roots; P = $w.P; Post = $w.Post; Runner = $w.Runner; ElevatedRunner = $w.Elev; DocsDir = $w.Docs; PointerDir = $w.Ptr; TempRoot = $w.Temp
            LegacyDir = $legacyDir; Stamp = '2026-01-02'; AllowUnsigned = $true; WelcomeName = $Name; WelcomeDir = $w.Welcome
            LockName = ('LocalHariOcTest' + [guid]::NewGuid().ToString('N')); InstallLockName = ('LocalHariOcTestI' + [guid]::NewGuid().ToString('N')) }
    if ($DryRun) { $a.DryRun = $true }
    Invoke-HariOneClick @a
}
function Evi([string]$Pat) { $i = 0; foreach ($e in $script:ev) { if ($e -match $Pat) { return $i }; $i++ }; return -1 }
function Count-Ev([string]$Pat) { @($script:ev | Where-Object { $_ -match $Pat }).Count }

# ======================= 1. the inventory and the pinned script =======================
$inv = Read-HariLegacyInventory $legacyDir
Check 'inventory: loads, schema 1, lists the tasks, ports, firewall rule and folders' ($inv -and $inv.schema -eq 1 -and @($inv.tasks).Count -ge 6 -and (@($inv.ports | ForEach-Object { $_.port }) -contains 48777) -and (@($inv.firewall)[0].name -eq 'HarisGiftPhone') -and $inv.folders.programFiles -match 'HarisGift')
$tn = @($inv.tasks | ForEach-Object { $_.name })
Check 'inventory: every HarisGift task matches the elevated script''s own name rule' (@($tn | Where-Object { $_ -like 'HarisGift-*' -and $_ -cnotmatch $inv.taskNameRegex }).Count -eq 0 -and $tn -contains 'HarisGift-Sensors' -and $tn -contains 'HarisGift-Helper')
$body = [IO.File]::ReadAllText($bodyPath)
Check 'inventory and elevated script agree on the firewall rule, the URL ACL and the task rule' ($body.Contains($inv.firewall[0].name) -and $body.Contains($inv.urlAcl[0]) -and $body.Contains('^HarisGift-[A-Za-z0-9._-]{1,40}$') -and $inv.taskNameRegex -eq '^HarisGift-[A-Za-z0-9._-]{1,40}$')
Check 'inventory: no person''s name or PC name' ((Get-Content -LiteralPath (Join-Path $legacyDir 'harisgift-inventory.json') -Raw) -notmatch ('Said' + 'arsh'))
Check 'inventory: names the apps it never touches (Ollama, ComfyUI, games)' ((Get-Content -LiteralPath (Join-Path $legacyDir 'harisgift-inventory.json') -Raw) -match 'Ollama' -and (Get-Content -LiteralPath (Join-Path $legacyDir 'harisgift-inventory.json') -Raw) -match 'ComfyUI')
$gx = ConvertTo-HariGlobRegex 'app\telemetry\history\**'
Check 'glob: ** crosses folders, * does not' (('app\telemetry\history\a\b.json' -match $gx) -and ('app\telemetry\x.json' -notmatch $gx) -and ('app\x\y.log' -notmatch (ConvertTo-HariGlobRegex 'app\*.log')) -and ('app\y.log' -match (ConvertTo-HariGlobRegex 'app\*.log')))

# ======================= 2. detection is precise =======================
$w = New-OcWorld 'detect'
$st = Get-HariLegacyState -Inv $inv -Roots $w.Roots -P $w.P
Check 'detect: finds the old app' ($st.Found -and $st.StartHere.Count -eq 1)
$tnames = @($st.Tasks | ForEach-Object { $_.Name })
Check 'detect: the three old tasks, and NOT the new PCManager-Sensors or another vendor''s task' ($tnames.Count -eq 3 -and $tnames -contains 'HarisGift-Sensors' -and $tnames -contains 'HarisGift-Helper' -and $tnames -contains 'HarisGift-Phone' -and $tnames -notcontains 'PCManager-Sensors' -and $tnames -notcontains 'OtherVendorTask')
$pids = @($st.Procs | ForEach-Object { $_.ProcessId })
Check 'detect: the old server, its Edge app window and its helper are matched by command line' ($pids -contains 7001 -and $pids -contains 7002 -and $pids -contains 7003)
Check 'detect: other Edge windows, other PowerShell and other chrome are NOT matched' ($pids -notcontains 9001 -and $pids -notcontains 9002 -and $pids -notcontains 9003)
Check 'detect: the elevated collector is flagged (stopped only inside the admin step)' (@($st.Procs | Where-Object { $_.ProcessId -eq 9004 }).Count -eq 0)
Check 'detect: shortcuts by what they open (Hari''s Gift, Game Mode, Start menu), not Notes.lnk' ($st.Shortcuts.Count -eq 3 -and (@($st.Shortcuts | Where-Object { $_ -match 'Notes' }).Count -eq 0))
Check 'detect: the old Run entry, not Spotify' ($st.RunValues.Count -eq 1 -and $st.RunValues[0] -eq 'HarisGift')
Check 'detect: Program Files and ProgramData folders, and the firewall rule' ($st.PfDir -match 'HarisGift$' -and $st.PdDir -match 'HarisGift$' -and $st.Firewall -contains 'HarisGiftPhone' -and $st.NeedsElevation)
$rels = @($st.Files | ForEach-Object { $_.Rel })
Check 'detect: data is listed (settings, history, crashes, phone pairing, log, data folder, Game Mode keep-list, vault, voice, importer state)' (($rels -contains 'Start Here\app\settings.json') -and ($rels -contains 'Start Here\app\telemetry\history\2026-01.json') -and ($rels -contains 'Start Here\app\telemetry\crashes\c1.json') -and ($rels -contains 'Start Here\app\phone\paired-phones.json') -and ($rels -contains 'Start Here\app\server.log') -and ($rels -contains 'Start Here\data\data\tracker\t1.json') -and ($rels -contains 'Game Mode\keep.json') -and ($rels -contains 'AI\AILife\Vault\note1.md') -and ($rels -contains 'AI\AILife\Voice\voice.json') -and ($rels -contains 'AI\AILife\Life-Importers\state\s.json'))
Check 'detect: code is NOT listed for backup (scripts, dlls, html, images, js)' (@($rels | Where-Object { $_ -match '\.(ps1|dll|html|png|js|vbs)$' }).Count -eq 0 -and $st.CodeFiles -ge 8)
Check 'detect: things the old app did not make are not listed (my-own-notes.txt, AI\OtherThing, Documents)' (@($rels | Where-Object { $_ -match 'my-own-notes|OtherThing|letter' }).Count -eq 0 -and @($st.RemoveTargets | Where-Object { $_ -match 'my-own-notes|OtherThing' }).Count -eq 0)
$none = New-OcWorld 'detect-none' -NoOld
$st0 = Get-HariLegacyState -Inv $inv -Roots $none.Roots -P $none.P
Check 'detect: a PC without the old app reports Found = false and no elevation' (-not $st0.Found -and -not $st0.NeedsElevation -and $st0.Files.Count -eq 0)
# a "Start Here" folder without the old app's marker is somebody else's folder
$other = New-OcWorld 'detect-other' -NoOld; Write-F (Join-Path $other.StartHere 'app\readme.txt') 'mine'
Check 'detect: a Start Here folder without the old server is not the old app' (-not (Get-HariLegacyState -Inv $inv -Roots $other.Roots -P $other.P).Found)

# ======================= 3. the backup =======================
$w = New-OcWorld 'backup'; $st = Get-HariLegacyState -Inv $inv -Roots $w.Roots -P $w.P
$bk = Invoke-HariLegacyBackup -State $st -DocsDir $w.Docs -Stamp '2026-01-02' -PointerDir $w.Ptr -P $w.P
Check 'backup: ok, in Documents, named by date' ($bk.Ok -and (Split-Path -Leaf $bk.Dir) -eq "Hari's Gift backup 2026-01-02" -and $bk.Count -eq $st.Files.Count)
Check 'backup: every listed file is there with the same bytes' (@($st.Files | Where-Object { (Get-FileSha256 $_.Src) -ne (Get-FileSha256 (Join-Path $bk.Dir $_.Rel)) }).Count -eq 0)
$readme = Get-Content -LiteralPath (Join-Path $bk.Dir 'README.txt') -Raw
Check 'backup: README says what was saved and how to delete it later' ($readme -match 'What was saved' -and $readme -match 'Start Here\\' -and $readme -match 'How to delete this later' -and $readme -match 'Delete')
Check 'backup: task XML and startup entries are kept too' ((Test-Path -LiteralPath (Join-Path $bk.Dir 'tasks\HarisGift-Helper.xml')) -and (Test-Path -LiteralPath (Join-Path $bk.Dir 'startup-entries.txt')))
$ptr = Get-Content -LiteralPath (Join-Path $w.Ptr 'legacy-import.json') -Raw | ConvertFrom-Json
Check 'backup: the pointer file for the PC Manager import has the folders in the old layout' ($ptr.backupDir -eq $bk.Dir -and @($ptr.startHereDirs).Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $ptr.startHereDirs[0] 'app\settings.json')) -and @($ptr.aiRoots).Count -eq 1 -and (Test-Path -LiteralPath (Join-Path $ptr.aiRoots[0] 'AILife\Vault')))
$bk2 = Invoke-HariLegacyBackup -State $st -DocsDir $w.Docs -Stamp '2026-01-02' -PointerDir $w.Ptr -P $w.P
Check 'backup: a second backup the same day gets its own folder, never overwrites' ($bk2.Ok -and $bk2.Dir -ne $bk.Dir -and $bk2.Dir -match '\(2\)$' -and (Test-Path -LiteralPath (Join-Path $bk.Dir 'README.txt')))
$stBad = $st.PSObject.Copy(); $stBad.Files = @($st.Files) + @([pscustomobject]@{ Src = (Join-Path $w.Base 'does-not-exist.json'); Rel = 'Start Here\app\x.json'; Bytes = 1 })
$bk3 = Invoke-HariLegacyBackup -State $stBad -DocsDir $w.Docs -Stamp '2026-01-03' -PointerDir (Join-Path $w.Base 'ptr3') -P $w.P
Check 'backup: a file that cannot be copied fails the backup (and writes no pointer file)' (-not $bk3.Ok -and $bk3.Error -and -not (Test-Path -LiteralPath (Join-Path $w.Base 'ptr3\legacy-import.json')))

# ======================= 4. the whole flow, old app present =======================
$w = New-OcWorld 'full'
$treeBefore = Get-TreeSig $w.Base
$r = Invoke-OcFlow $w 'Testy'
Check 'flow: exit 0 and the final line says All set. Your apps are open.' ($r.ExitCode -eq 0 -and ($r.Lines -join "`n") -match 'All set\. Your apps are open\.' -and $r.Lines[-1] -match 'RESULT: OK') ($r.Lines -join ' | ')
Check 'flow: the old processes (and only those) were closed' ((Count-Ev '^stop:') -eq 3 -and (Evi '^stop:7001') -ge 0 -and (Evi '^stop:7002') -ge 0 -and (Evi '^stop:7003') -ge 0 -and (Evi '^stop:900') -eq -1)
Check 'flow: the backup was complete before the installers ran and before anything was removed' ($script:backupAtInstall -and $script:backupAtElev -and (Evi '^stop:') -lt (Evi '^install:') -and (Evi '^install:') -lt (Evi '^elevated'))
Check 'flow: both apps installed from the stick' ((Evi '^install:pc-manager') -ge 0 -and (Evi '^install:hariai') -ge 0)
Check 'flow: ONE elevated run did the admin parts (tasks, firewall, URL ACL, Program Files, ProgramData)' ((Count-Ev '^elevated$') -eq 1 -and $r.ElevatedRuns -eq 1 -and (Count-Ev '^elev-task:') -eq 3 -and (Evi '^elev-fw:HarisGiftPhone') -ge 0 -and $w.AclCalls.Count -eq 1 -and -not (Test-Path -LiteralPath (Join-Path $w.Pf 'HarisGift')) -and -not (Test-Path -LiteralPath (Join-Path $w.Pd 'HarisGift')))
Check 'flow: the order is stop, install, admin cleanup, sensors, centre, open' ((Evi '^elevated$') -lt (Evi '^sensors$') -and (Evi '^sensors$') -lt (Evi '^center$') -and (Evi '^center$') -lt (Evi '^open:'))
Check 'flow: both apps are opened' ((Count-Ev '^open:') -eq 2)
Check 'flow: old tasks gone; the new PCManager-Sensors and another vendor''s task are untouched' (@($w.Tasks.Keys | Where-Object { $_ -like 'HarisGift-*' }).Count -eq 0 -and $w.Tasks.ContainsKey('PCManager-Sensors') -and $w.Tasks.ContainsKey('OtherVendorTask'))
Check 'flow: old code, page, assets, data folder, shortcuts and the Run entry are gone' (-not (Test-Path -LiteralPath (Join-Path $w.StartHere 'app')) -and -not (Test-Path -LiteralPath (Join-Path $w.StartHere 'index.html')) -and -not (Test-Path -LiteralPath (Join-Path $w.StartHere 'assets')) -and -not (Test-Path -LiteralPath (Join-Path $w.StartHere 'data')) -and -not (Test-Path -LiteralPath (Join-Path $w.Desk "Hari's Gift.lnk")) -and -not (Test-Path -LiteralPath (Join-Path $w.Desk 'Game Mode.lnk')) -and -not (Test-Path -LiteralPath (Join-Path $w.SM "Hari's Gift.lnk")) -and $null -eq (Get-ItemProperty -Path $w.RunKey -Name 'HarisGift' -ErrorAction SilentlyContinue) -and $null -eq (Get-ItemProperty -Path $w.ApprovedKey -Name 'HarisGift' -ErrorAction SilentlyContinue))
Check 'flow: Game Mode scripts removed, its keep-list stays' (-not (Test-Path -LiteralPath (Join-Path $w.Home 'Developer\Game Mode\GameMode.ps1')) -and -not (Test-Path -LiteralPath (Join-Path $w.Home 'Developer\Game Mode\Game Mode.vbs')) -and (Test-Path -LiteralPath (Join-Path $w.Home 'Developer\Game Mode\keep.json')))
Check 'flow: unrelated files, shortcuts, Run entries, folders and the AI vault are untouched' ((Test-Path -LiteralPath (Join-Path $w.StartHere 'my-own-notes.txt')) -and (Test-Path -LiteralPath (Join-Path $w.Desk 'Notes.lnk')) -and (Test-Path -LiteralPath (Join-Path $w.Home 'Documents\my letter.txt')) -and (Test-Path -LiteralPath (Join-Path $w.Pf 'SomethingElse\keep.txt')) -and (Test-Path -LiteralPath (Join-Path $w.Pd 'SomethingElse\keep.txt')) -and (Test-Path -LiteralPath (Join-Path $w.Home 'Developer\AI\OtherThing\keep.txt')) -and (Test-Path -LiteralPath (Join-Path $w.Home 'Developer\AI\AILife\Vault\note1.md')) -and $null -ne (Get-ItemProperty -Path $w.RunKey -Name 'Spotify' -ErrorAction SilentlyContinue))
Check 'flow: the backup holds the person''s data' ((Test-Path -LiteralPath (Join-Path $r.BackupDir 'Start Here\app\settings.json')) -and (Test-Path -LiteralPath (Join-Path $r.BackupDir 'Start Here\app\phone\paired-phones.json')) -and (Test-Path -LiteralPath (Join-Path $r.BackupDir 'AI\AILife\Vault\note1.md')) -and (Test-Path -LiteralPath (Join-Path $r.BackupDir 'README.txt')))
Check 'flow: the welcome knows the profile name' ((Get-Content -LiteralPath (Join-Path $w.Welcome 'welcome.json') -Raw) -match '"name":"Testy"')
$w2 = New-OcWorld 'noname' ; $r2 = Invoke-OcFlow $w2 ''
Check 'flow: any-PC setup (no name) writes no welcome.json, so the welcome asks the name' ($r2.ExitCode -eq 0 -and -not (Test-Path -LiteralPath (Join-Path $w2.Welcome 'welcome.json')))

# ======================= 5. a PC without the old app =======================
$w = New-OcWorld 'clean' -NoOld; $before = Get-TreeSig $w.Base
$r = Invoke-OcFlow $w ''
Check 'clean PC: installs, no backup folder, no elevation, no removal, apps opened' ($r.ExitCode -eq 0 -and (Count-Ev '^elevated') -eq 0 -and (Count-Ev '^stop:') -eq 0 -and -not (Get-ChildItem -LiteralPath $w.Docs -Directory -Filter "Hari's Gift backup*" -ErrorAction SilentlyContinue) -and (Count-Ev '^open:') -eq 2 -and (Evi '^sensors$') -ge 0)

# ======================= 6. dry run changes nothing =======================
$w = New-OcWorld 'dry'; $before = Get-TreeSig $w.Base; $tasksBefore = ($w.Tasks.Keys | Sort-Object) -join ','; $regBefore = (Get-Item -Path $w.RunKey).GetValueNames() -join ','
$r = Invoke-OcFlow $w 'Testy' -DryRun
$txt = $r.Lines -join "`n"
Check 'dry run: exit 0 and prints the plan (close, save, install, remove, admin, prompts, after-steps)' ($r.ExitCode -eq 0 -and $txt -match 'will close' -and $txt -match 'will save a copy' -and $txt -match 'will install' -and $txt -match 'will remove: background tasks' -and $txt -match 'program files \(admin\)' -and $txt -match 'firewall rule \(admin\)' -and $txt -match 'Windows approval prompts: 2' -and $txt -match 'open both apps' -and $txt -match 'DRY RUN') $txt
Check 'dry run: not one file, task, process, installer, elevation or registry value changed' ((Get-TreeSig $w.Base) -eq $before -and (($w.Tasks.Keys | Sort-Object) -join ',') -eq $tasksBefore -and ((Get-Item -Path $w.RunKey).GetValueNames() -join ',') -eq $regBefore -and $script:ev.Count -eq 0)

# ======================= 7. partial failures: the PC always keeps a working app =======================
# a) an installer that cannot be verified: nothing is touched at all
$w = New-OcWorld 'bad-installer' -Tamper 'installer'; $before = Get-TreeSig $w.Base
$r = Invoke-OcFlow $w ''
Check 'tampered installer: refused (exit 2) BEFORE the old app is touched' ($r.ExitCode -eq 2 -and $script:ev.Count -eq 0 -and (Get-TreeSig $w.Base) -eq $before)
# b) the installer fails: old app stays and is restarted; nothing removed; no admin prompt
$w = New-OcWorld 'inst-fail'; $w.Runner = { param($path) [void]$script:ev.Add('install-failed'); 7 }
$r = Invoke-OcFlow $w ''
Check 'installer fails: exit 1, old app left in place and restarted, nothing removed, no admin step' ($r.ExitCode -eq 1 -and (Evi '^restart-old') -ge 0 -and (Count-Ev '^elevated') -eq 0 -and (Count-Ev '^removetask') -eq 0 -and (Test-Path -LiteralPath (Join-Path $w.StartHere 'app\server.ps1')) -and (Test-Path -LiteralPath (Join-Path $w.Desk "Hari's Gift.lnk")) -and $w.Tasks.ContainsKey('HarisGift-Helper') -and (Test-Path -LiteralPath (Join-Path $w.Pf 'HarisGift')))
# c) the installer says 0 but the app is not there afterwards
$w = New-OcWorld 'inst-ghost'; $w.Runner = { param($path) [void]$script:ev.Add('install-ghost'); 0 }
$r = Invoke-OcFlow $w ''
Check 'installer exits 0 but PC Manager is not installed: stops, old app kept and restarted' ($r.ExitCode -eq 1 -and (Evi '^restart-old') -ge 0 -and (Test-Path -LiteralPath (Join-Path $w.StartHere 'app\server.ps1')) -and (Count-Ev '^elevated') -eq 0)
# d) the backup fails (a locked file): nothing installed, nothing removed, old app restarted
$w = New-OcWorld 'bk-fail'; $lock = [IO.File]::Open((Join-Path $w.StartHere 'app\settings.json'), 'Open', 'Read', 'None')
try { $r = Invoke-OcFlow $w '' } finally { $lock.Dispose() }
Check 'backup fails: exit 8, no installer ran, nothing removed, old app restarted' ($r.ExitCode -eq 8 -and (Count-Ev '^install:') -eq 0 -and (Count-Ev '^elevated') -eq 0 -and (Evi '^restart-old') -ge 0 -and (Test-Path -LiteralPath (Join-Path $w.StartHere 'app\settings.json')) -and $w.Tasks.ContainsKey('HarisGift-Sensors') -and -not (Test-Path -LiteralPath (Join-Path $w.Docs 'x')))
# e) the person says No to the Windows prompt: new apps work, old app left whole, clear message
$w = New-OcWorld 'declined'; $w.ElevMode = 'declined'
$r = Invoke-OcFlow $w ''
Check 'admin prompt declined: new apps installed and opened, exit 9, the old app is left whole (nothing half-removed)' ($r.ExitCode -eq 9 -and (Evi '^install:pc-manager') -ge 0 -and (Count-Ev '^open:') -eq 2 -and $r.Leftovers.Count -gt 0 -and (Test-Path -LiteralPath (Join-Path $w.StartHere 'app\server.ps1')) -and (Test-Path -LiteralPath (Join-Path $w.Desk "Hari's Gift.lnk")) -and $w.Tasks.ContainsKey('HarisGift-Sensors') -and (Test-Path -LiteralPath (Join-Path $w.Pf 'HarisGift')) -and ($r.Lines -join ' ') -match 'declined' -and ($r.Lines -join ' ') -match 'again')
$r = $null; $w.ElevMode = 'run'
$r = Invoke-OcFlow $w ''
Check 'run the same file again after declining: it finishes the job (exit 0)' ($r.ExitCode -eq 0 -and -not (Test-Path -LiteralPath (Join-Path $w.StartHere 'app')) -and @($w.Tasks.Keys | Where-Object { $_ -like 'HarisGift-*' }).Count -eq 0)
# f) the admin step fails
$w = New-OcWorld 'elev-fail'; $w.ElevMode = 'failed'
$r = Invoke-OcFlow $w ''
Check 'admin step fails: exit 9, new apps installed, old user-level parts left in place' ($r.ExitCode -eq 9 -and (Test-Path -LiteralPath (Join-Path $w.StartHere 'app\server.ps1')) -and (Count-Ev '^open:') -eq 2)
# g) the pinned elevated script was changed on the stick: it is never run
$w = New-OcWorld 'bad-script' -Tamper 'script'
$r = Invoke-OcFlow $w ''
Check 'changed elevated script: not run as administrator (hash mismatch), exit 9, old app kept' ($r.ExitCode -eq 9 -and (Count-Ev '^elevated$') -eq 0 -and ($r.Lines -join ' ') -match 'pinned SHA-256' -and (Test-Path -LiteralPath (Join-Path $w.Pf 'HarisGift')))
# h) the installed apps were already current and only the old app is there
$w = New-OcWorld 'current'; foreach ($id in 'pc-manager', 'hariai') { Write-F (Join-Path $w.Marker "$id.txt") 'ok' }
$r = Invoke-OcFlow $w ''
Check 'apps already current: no installer runs, the old app is still saved and removed' ($r.ExitCode -eq 0 -and (Count-Ev '^install:') -eq 0 -and -not (Test-Path -LiteralPath (Join-Path $w.StartHere 'app')) -and (Count-Ev '^open:') -eq 2)

# ======================= 8. one elevation, at most =======================
$w = New-OcWorld 'user-only'; foreach ($n in 'HarisGift-Sensors') { $w.Tasks.Remove($n) }; $w.Fw = @(); Remove-Item -LiteralPath (Join-Path $w.Pf 'HarisGift'), (Join-Path $w.Pd 'HarisGift') -Recurse -Force
$r = Invoke-OcFlow $w ''
Check 'only user-level leftovers (no admin parts): NO elevated run at all (one Windows prompt in total, for the sensors)' ($r.ExitCode -eq 0 -and (Count-Ev '^elevated$') -eq 0 -and $r.ElevatedRuns -eq 0 -and @($w.Tasks.Keys | Where-Object { $_ -like 'HarisGift-*' }).Count -eq 0)
$w = New-OcWorld 'user-denied'; $w.Tasks.Remove('HarisGift-Sensors'); $w.Fw = @(); Remove-Item -LiteralPath (Join-Path $w.Pf 'HarisGift'), (Join-Path $w.Pd 'HarisGift') -Recurse -Force; $w.UserDenied = @('HarisGift-Helper')
$r = Invoke-OcFlow $w ''
Check 'a task the user cannot delete: exactly ONE elevated run, for just that task' ($r.ExitCode -eq 0 -and (Count-Ev '^elevated$') -eq 1 -and (Evi '^elev-task:HarisGift-Helper') -ge 0 -and -not $w.Tasks.ContainsKey('HarisGift-Helper'))
$w = New-OcWorld 'one-elev'; $r = Invoke-OcFlow $w ''
$tot = (Count-Ev '^elevated$') + (Count-Ev '^sensors$')
Check 'with admin parts: at most 2 Windows prompts in total (1 cleanup + PC Manager''s own sensors one), and the plan says so' ($tot -eq 2 -and (Count-Ev '^elevated$') -eq 1)
$w = New-OcWorld 'nosens'; $r = Invoke-OcFlow $w '' ; Check 'cleanup runs before the sensors so two collectors never fight' ((Evi '^elevated$') -lt (Evi '^sensors$'))

# ======================= 9. the elevated script =======================
$w = New-OcWorld 'script'; $r = Invoke-OcFlow $w ''
$full = $script:elevScripts[0]
$tokens = $null; $perr = $null; $ast = [Management.Automation.Language.Parser]::ParseInput($full, [ref]$tokens, [ref]$perr)
Check 'elevated script: parses' ($perr.Count -eq 0) ($perr | Out-String)
$cmds = @($ast.FindAll({ param($n) $n -is [Management.Automation.Language.CommandAst] }, $true))
Check 'elevated script: the very first cmdlet is Import-Module of an absolute System32 path (nothing runs before the modules are pinned)' ($cmds[0].GetCommandName() -eq 'Import-Module' -and $full.IndexOf('PSModulePath') -lt $full.IndexOf('Import-Module') -and $full.IndexOf('PSModuleAutoLoadingPreference') -lt $full.IndexOf('Import-Module') -and $full -match "GetFolderPath\('System'\) \+ '\\WindowsPowerShell\\v1\.0\\Modules'")
$firstJoin = $full.IndexOf('Join-Path'); $firstImp = $full.IndexOf('Import-Module')
Check 'elevated script: Join-Path is never used before Microsoft.PowerShell.Management is imported (it would auto-load a user module)' ($firstJoin -eq -1 -or $firstJoin -gt $firstImp)
Check 'elevated script: Management, Utility and CimCmdlets imported by absolute path, autoload switched off' ($full -match 'Microsoft\.PowerShell\.Management' -and $full -match 'Microsoft\.PowerShell\.Utility' -and $full -match 'CimCmdlets' -and $full -match "PSModuleAutoLoadingPreference = 'None'")
Check 'elevated script: system tools only by absolute System32 path (schtasks, netsh), never a PATH lookup' ($body -match '\$sys\\schtasks\.exe' -and $body -match '\$sys\\netsh\.exe' -and $body -notmatch '(?m)^\s*&\s*(schtasks|netsh|reg|icacls)(\.exe)?\s' -and $body -notmatch '(?i)Start-Process|Invoke-Expression|\biex\b|DownloadString|Invoke-WebRequest')
Check 'elevated script: passed in memory (-EncodedCommand), small enough, and no path from a user-writable place is in it' ($full.Length -lt 14000 -and ([Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($full)).Length -lt 30000) -and $full -notmatch [regex]::Escape($w.Base))
$plan = ([regex]::Match($full, "-PlanJson '(.*)'").Groups[1].Value | ConvertFrom-Json)
Check 'elevated script: the plan only names fixed things (HarisGift-* tasks, the one rule, the one URL ACL, two folder keys)' (@($plan.tasks | Where-Object { $_ -notmatch '^HarisGift-' }).Count -eq 0 -and @($plan.firewall) -contains 'HarisGiftPhone' -and (@($plan.folders) -join ',') -eq 'programFiles,programData' -and @($plan.urlAcl).Count -eq 1)
# the body refuses anything outside its allow-list, whatever the plan says
. $bodyPath
$fw = $w.Base; $recorded = New-Object System.Collections.ArrayList
$fp = @{ Pf = (Join-Path $w.Base 'pf2'); Pd = (Join-Path $w.Base 'pd2')
    Task = { param($n) [void]$recorded.Add("task:$n"); 0 }; Fw = { param($n) [void]$recorded.Add("fw:$n"); 0 }; Acl = { param($u) [void]$recorded.Add("acl:$u"); 0 }; Collector = { }
    Link = { param($p) Test-HariIsLink $p }; Del = { param($p) Remove-Item -LiteralPath $p -Recurse -Force }; RunKey = { param($n) [void]$recorded.Add("run:$n") } }
New-Item -ItemType Directory -Path (Join-Path $w.Base 'pf2\HarisGift'), (Join-Path $w.Base 'pd2\SomethingElse') -Force | Out-Null
$evil = '{"tasks":["HarisGift-Ok","Microsoft\\Windows\\Defrag","PCManager-Sensors","HarisGift-x; calc"],"firewall":["HarisGiftPhone","Core Networking"],"urlAcl":["http://+:48778/","http://+:80/"],"folders":["programFiles","C:\\Windows","programData"],"hklmRun":["HarisGift","Spotify"],"collector":false}'
$er = Invoke-HariLegacyElevated -PlanJson $evil -P $fp
Check 'elevated body: only the allowed names are acted on' (($recorded -join ',') -eq 'task:HarisGift-Ok,fw:HarisGiftPhone,acl:http://+:48778/,run:HarisGift' -and $er.Code -eq 3 -and @($er.Refused).Count -ge 6)
Check 'elevated body: deleted only <Program Files>\HarisGift; <ProgramData> had nothing of ours, so nothing there was touched' (-not (Test-Path -LiteralPath (Join-Path $w.Base 'pf2\HarisGift')) -and (Test-Path -LiteralPath (Join-Path $w.Base 'pd2\SomethingElse')))
$junc = Join-Path $w.Base 'real-target'; New-Item -ItemType Directory -Path $junc | Out-Null; Write-F (Join-Path $junc 'precious.txt')
New-Item -ItemType Directory -Path (Join-Path $w.Base 'pf3') | Out-Null; cmd.exe /c mklink /J "$(Join-Path $w.Base 'pf3\HarisGift')" "$junc" | Out-Null
$fp2 = $fp.Clone(); $fp2.Pf = (Join-Path $w.Base 'pf3')
$er = Invoke-HariLegacyElevated -PlanJson '{"tasks":[],"firewall":[],"urlAcl":[],"folders":["programFiles"],"hklmRun":[],"collector":false}' -P $fp2
Check 'elevated body: a HarisGift folder that is a junction is refused, and what it points to is untouched' ($er.Code -eq 3 -and (Test-Path -LiteralPath (Join-Path $junc 'precious.txt')))
$er = Invoke-HariLegacyElevated -PlanJson '{"tasks":["HarisGift-A"],"firewall":[],"urlAcl":[],"folders":[],"hklmRun":[],"collector":false}' -P @{ Pf = ''; Pd = ''; Task = { param($n) 5 }; Collector = { } }
Check 'elevated body: a failing step is reported (exit 4), not hidden' ($er.Code -eq 4 -and @($er.Failed).Count -eq 1)
# the stick check itself
$wsc = New-OcWorld 'sc'; $sc = Get-HariLegacyElevatedScript -StickRoot $w.Stick -Plan (New-HariLegacyElevatedPlan (Get-HariLegacyState -Inv $inv -Roots $wsc.Roots -P $wsc.P)) -TempRoot $w.Temp
Check 'pin: a matching script is accepted and the private copy is cleaned up' ($sc.Ok -and -not (Get-ChildItem -LiteralPath $w.Temp -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^[0-9a-f]{32}$' }))
$wt = New-OcWorld 'pin-tamper' -Tamper 'script'
$sc2 = Get-HariLegacyElevatedScript -StickRoot $wt.Stick -Plan @{ tasks = @(); firewall = @(); urlAcl = @(); folders = @(); hklmRun = @(); collector = $false } -TempRoot $wt.Temp
Check 'pin: a changed script is refused with a clear reason' (-not $sc2.Ok -and $sc2.Reason -match 'SHA-256')
$noLegacy = New-OcWorld 'pin-none'; $mj = Get-Content -LiteralPath (Join-Path $noLegacy.Stick 'manifest.json') -Raw | ConvertFrom-Json; $mj.PSObject.Properties.Remove('legacy'); ($mj | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath (Join-Path $noLegacy.Stick 'manifest.json')
Check 'pin: a manifest with no pinned script means no admin step at all' (-not (Get-HariLegacyElevatedScript -StickRoot $noLegacy.Stick -Plan @{ tasks = @() } -TempRoot $noLegacy.Temp).Ok)

# ======================= 10. the stick, the root files, the launcher =======================
$dist = Join-Path $tmp 'dist'; New-Item -ItemType Directory -Path $dist | Out-Null
Set-Content -LiteralPath (Join-Path $dist 'PC-Manager-Setup-0.2.0.exe') -Value 'stub'; Set-Content -LiteralPath (Join-Path $dist 'HariAI-Setup-0.5.0.exe') -Value 'stub'
$profOc = Join-Path $tmp 'oc-prof.json'; '{"name":"Testy","computerName":"TESTPC-9","oneClick":true}' | Set-Content -LiteralPath $profOc
$profOld = Join-Path $tmp 'old-prof.json'; '{"name":"Olive","computerName":"OLIVEPC-1"}' | Set-Content -LiteralPath $profOld
$ps51 = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
function Make-Stick([string]$T, [string[]]$Extra) { New-Item -ItemType Directory -Path $T -Force | Out-Null; & $ps51 -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'scripts\make-usb.ps1') -Target $T -AllowUnsigned -PcmDist $dist -HariAiDist $dist -PcmGuides (Join-Path $tmp 'none') -HariAiGuides (Join-Path $tmp 'none') -IconFile (Join-Path $tmp 'none.ico') @Extra 2>&1 | Out-String }
$T1 = Join-Path $tmp 'stick1'; $mk = Make-Stick $T1 @('-Profile', $profOc)
$T4 = Join-Path $tmp 'stick4'; $mk4 = Make-Stick $T4 @('-Profile', $profOld)
$rootFiles = @(Get-ChildItem -LiteralPath $T1 -File | ForEach-Object Name | Sort-Object)
Check 'make-usb: oneClick profile gives "Click me - <Name>''s PC.cmd"; the any-PC file is "New PC - Click me.cmd"; no "Install Hari Apps.cmd"' ((Test-Path -LiteralPath (Join-Path $T1 "Click me - Testy's PC.cmd")) -and (Test-Path -LiteralPath (Join-Path $T1 'New PC - Click me.cmd')) -and -not (Test-Path -LiteralPath (Join-Path $T1 'Install Hari Apps.cmd'))) $mk
Check 'make-usb: a profile without oneClick keeps "Install for <Name>.cmd"; INSTALL-WITH-AI.md is still at the root' ((Test-Path -LiteralPath (Join-Path $T4 'Install for Olive.cmd')) -and -not (Test-Path -LiteralPath (Join-Path $T4 "Click me - Olive's PC.cmd")) -and (Test-Path -LiteralPath (Join-Path $T4 'INSTALL-WITH-AI.md')) -and (Test-Path -LiteralPath (Join-Path $T4 'New PC - Click me.cmd'))) $mk4
$T2 = Join-Path $tmp 'stick2'; $null = Make-Stick $T2 @('-Profile', $profOc)
Check 'make-usb: with one oneClick profile the stick root is exactly two .cmd files plus the AI doc' ((@(Get-ChildItem -LiteralPath $T2 -File -Filter *.cmd).Count -eq 2) -and (@(Get-ChildItem -LiteralPath $T2 -File).Count -eq 3))
$clickCmd = Get-Content -LiteralPath (Join-Path $T2 "Click me - Testy's PC.cmd") -Raw; $newCmd = Get-Content -LiteralPath (Join-Path $T2 'New PC - Click me.cmd') -Raw
Check 'make-usb: both Click me files start the 5.1 launcher by full path with -OneClick; only the profile one carries -Profile' ($clickCmd -match '-OneClick' -and $clickCmd -match '-Profile testy\.json' -and $newCmd -match '-OneClick' -and $newCmd -notmatch '-Profile' -and $newCmd -notmatch 'COMPUTERNAME' -and $clickCmd -match 'WindowsPowerShell\\v1\.0\\powershell\.exe' -and $newCmd -match 'WindowStyle Hidden')
$prof2 = Get-Content -LiteralPath (Join-Path $T2 'Hari Apps\profiles\testy.json') -Raw | ConvertFrom-Json
Check 'make-usb: the profile data on the stick keeps the oneClick flag' ($prof2.oneClick -eq $true -and $prof2.computerName -eq 'TESTPC-9')
$mani = Get-Content -LiteralPath (Join-Path $T2 'Hari Apps\manifest.json') -Raw | ConvertFrom-Json
$lp = Join-Path $T2 'Hari Apps\Launcher\legacy\Remove-HarisGift-Elevated.ps1'
Check 'make-usb: the inventory and the elevated script are on the stick and the manifest pins the script''s SHA-256' ((Test-Path -LiteralPath (Join-Path $T2 'Hari Apps\Launcher\legacy\harisgift-inventory.json')) -and (Test-Path -LiteralPath $lp) -and $mani.legacy.sha256 -eq (Get-FileSha256 $lp) -and $mani.legacy.file -eq 'Launcher/legacy/Remove-HarisGift-Elevated.ps1')
Check 'make-usb: the launcher scripts (OneClick, window) are copied' ((Test-Path -LiteralPath (Join-Path $T2 'Hari Apps\Launcher\HariApps.OneClick.ps1')) -and (Test-Path -LiteralPath (Join-Path $T2 'Hari Apps\Launcher\OneClick-Window.ps1')))
$T3 = Join-Path $tmp 'stick3'; New-Item -ItemType Directory -Path $T3 | Out-Null; Set-Content -LiteralPath (Join-Path $T3 'Install Hari Apps.cmd') -Value "@echo off`r`nrem old copy`r`n`"%~dp0Hari Apps\Launcher\Launcher.ps1`""
$mk3 = Make-Stick $T3 @()
Check 'make-usb: an older Install Hari Apps.cmd on the stick is left alone (never deleted) with a note' ((Test-Path -LiteralPath (Join-Path $T3 'Install Hari Apps.cmd')) -and $mk3 -match 'older ''Install Hari Apps\.cmd''')

# the launcher, headless, on a hermetic fake PC
$stick = Join-Path $T2 'Hari Apps'; $launcher = Join-Path $stick 'Launcher\Launcher.ps1'
$emptyRoots = Join-Path $tmp 'e-roots.json'; $eh = Join-Path $tmp 'e-home'; New-Item -ItemType Directory -Path $eh, (Join-Path $tmp 'e-pf'), (Join-Path $tmp 'e-pd') -Force | Out-Null
(@{ User = $eh; Pf = (Join-Path $tmp 'e-pf'); Pd = (Join-Path $tmp 'e-pd'); ShortcutDirs = @(); StartMenuPrograms = ''; StartupDir = ''; RunKey = ''; ApprovedKey = ''; Docs = (Join-Path $tmp 'e-docs') } | ConvertTo-Json) | Set-Content -LiteralPath $emptyRoots
$emptyList = Join-Path $tmp 'e-list.json'; '[]' | Set-Content -LiteralPath $emptyList
function Run-Launcher([string[]]$A, [hashtable]$E = @{}) {
    $ErrorActionPreference = 'Continue'
    $all = @{ HARI_APPS_TEST_ROOTS = $emptyRoots; HARI_APPS_TEST_TASKS = $emptyList; HARI_APPS_TEST_PROCS = $emptyList; HARI_APPS_FAKE_UNINSTALL = $emptyList } + $E
    foreach ($k in $all.Keys) { Set-Item -LiteralPath "Env:\$k" -Value $all[$k] }
    $o = & $ps51 -NoProfile -ExecutionPolicy Bypass @A 2>&1 | Out-String; $c = $LASTEXITCODE
    foreach ($k in $all.Keys) { Remove-Item -LiteralPath "Env:\$k" -ErrorAction SilentlyContinue }
    [pscustomobject]@{ Code = $c; Out = $o }
}
$r = Run-Launcher @('-File', $launcher, '-OneClick', '-Profile', 'testy.json', '/quiet', '/dryrun') @{ HARI_APPS_FAKE_COMPUTERNAME = 'SOME-OTHER-PC' }
Check 'wrong computer: the Click me file for one PC stops with exit 7 and a plain message before anything else' ($r.Code -eq 7 -and $r.Out -match "This setup is for Testy's PC; use ""New PC - Click me\.cmd"" instead" -and $r.Out -notmatch 'found the old') $r.Out
$clickQ = (Join-Path $T2 "Click me - Testy's PC.cmd").Replace("'", "''")
$r = Run-Launcher @('-Command', "& '$clickQ' /quiet /dryrun; exit `$LASTEXITCODE") @{ HARI_APPS_FAKE_COMPUTERNAME = 'SOME-OTHER-PC' }
Check 'wrong computer: the real root .cmd file also exits 7' ($r.Code -eq 7) $r.Out
$r = Run-Launcher @('-File', $launcher, '-OneClick', '-Profile', 'testy.json', '/quiet', '/dryrun') @{ HARI_APPS_FAKE_COMPUTERNAME = 'testpc-9' }
Check 'right computer (any letter case): gets past the name check and goes on to verify the installers' ($r.Code -ne 7 -and $r.Out -match 'found|REFUSED|stopped before') $r.Out
$r = Run-Launcher @('-File', $launcher, '-OneClick', '/quiet', '/dryrun') @{ HARI_APPS_FAKE_COMPUTERNAME = 'ANY-PC' }
Check 'any-PC file: no computer-name check (never exit 7)' ($r.Code -ne 7 -and $r.Out -match 'no old Hari''s Gift found|REFUSED') $r.Out
$r = Run-Launcher @('-File', $launcher, '-OneClick', '/quiet', '-AllowUnsigned')
Check 'one-click refuses -AllowUnsigned (exit 3)' ($r.Code -eq 3)
$r = Run-Launcher @('-File', $launcher, '-OneClick', '/quiet', '/only', 'pcm')
Check 'one-click refuses /only (exit 3): it always sets up both apps' ($r.Code -eq 3)
$r = Run-Launcher @('-File', $launcher, '-OneClick', '/quiet', '/dryrun', '/bogus')
Check 'one-click: an unknown argument is exit 3' ($r.Code -eq 3)
$r = Run-Launcher @('-File', $launcher, '-OneClick', '/quiet', '/dryrun', '/nosensors', '/noopen', '/nocenter')
Check '/quiet /dryrun prints the plan lines and the log path, and the unsigned stick is refused before anything changes (exit 2)' ($r.Code -eq 2 -and $r.Out -match 'Log: ' -and $r.Out -match 'stopped before changing anything')

# ======================= 11. the window and the code hygiene =======================
foreach ($f in 'HariApps.OneClick.ps1', 'OneClick-Window.ps1', 'Launcher.ps1', 'HariApps.Core.ps1') {
    $pe = $null; [void][Management.Automation.Language.Parser]::ParseFile((Join-Path $usb "launcher\$f"), [ref]$null, [ref]$pe)
    Check "parses on Windows PowerShell 5.1: launcher\$f" ($pe.Count -eq 0) ($pe | Out-String)
}
$pe = $null; [void][Management.Automation.Language.Parser]::ParseFile($bodyPath, [ref]$null, [ref]$pe); Check 'parses: legacy\Remove-HarisGift-Elevated.ps1' ($pe.Count -eq 0)
$win = Get-Content -LiteralPath (Join-Path $usb 'launcher\OneClick-Window.ps1') -Raw
Check 'window: small, not topmost, not full screen, closing is blocked while it runs, has Show details and the final message' ($win -match 'TopMost = \$false' -and $win -notmatch 'TopMost = \$true' -and $win -notmatch 'WindowState|FullScreen|Maximized' -and $win -match 'ClientSize = New-Object System.Drawing.Size\(500, \$small\)' -and $win -match 'Show details' -and $win -match 'All set\. Your apps are open\.' -and $win -match 'FormClosing')
$ocSrc = Get-Content -LiteralPath (Join-Path $usb 'launcher\HariApps.OneClick.ps1') -Raw
Check 'one-click code never kills by name alone and never touches Edge except to ask its window to close' ($ocSrc -notmatch 'Stop-Process -Name|taskkill|Get-Process -Name (msedge|powershell)(?!.*MainWindowTitle)' -and $ocSrc -match "close-window")
$allText = (Get-ChildItem -LiteralPath $usb -Recurse -File -Include *.ps1, *.md, *.js, *.json, *.cmd | Where-Object { $_.FullName -notmatch 'node_modules|\\test\\' } | ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) -join "`n"
Check 'repo hygiene: no person''s name, no credit line for an AI tool' ($allText -notmatch ('Said' + 'arsh') -and $allText -notmatch ('Co-Authored' + '-By') -and $allText -notmatch ('Clau' + 'de'))

# ---- clean up the test registry key and the temp tree ----
try { Remove-Item -Path $regRoot -Recurse -Force -ErrorAction SilentlyContinue } catch { }
try { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } catch { }
''
"$($script:pass) passed, $($script:fail) failed"
if ($script:fail -gt 0) { exit 1 } else { exit 0 }
