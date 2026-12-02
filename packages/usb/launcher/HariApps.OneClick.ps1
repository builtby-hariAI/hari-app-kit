# Built by Hari - MIT License
# The one-click setup: find the old Hari's Gift, save a safe copy of the person's things, install the new apps, remove the old app,
# turn on the sensors, centre the icons and open both apps. Windows PowerShell 5.1, dot-sourced AFTER HariApps.Core.ps1.
# Everything that touches the machine (tasks, processes, shortcuts, registry, firewall, elevation) goes through a provider scriptblock in
# a hashtable, so the tests run the whole flow against a fake tree and shims and never change the real PC.
#
# Order (stop safely: the PC is never left with neither the old nor the new app working):
#   check -> verify the installers on private copies (nothing touched yet) -> close the old app -> back up (and verify) -> install the new apps
#   -> confirm they are installed -> remove the old app (ONE elevated step for the admin-only parts) -> sensors -> centre icons -> open.
# Exit codes (the Core ones plus): 8 = the backup failed, nothing was removed | 9 = installed and working, but part of the old app is still there.

# ---------- the data file and the pinned elevated script ----------
function Get-HariLegacyDir {
    foreach ($d in (Join-Path $script:HariCoreDir 'legacy'), (Join-Path (Split-Path -Parent $script:HariCoreDir) 'legacy')) {
        if (Test-Path -LiteralPath (Join-Path $d 'harisgift-inventory.json')) { return $d }
    }
    return $null
}
function Read-HariLegacyInventory([string]$Dir) {
    if (-not $Dir) { $Dir = Get-HariLegacyDir }
    if (-not $Dir) { return $null }
    try { return (Get-Content -LiteralPath (Join-Path $Dir 'harisgift-inventory.json') -Raw -Encoding UTF8 | ConvertFrom-Json) } catch { return $null }
}

# ---------- small helpers ----------
function ConvertTo-HariGlobRegex([string]$Glob) {
    $r = [regex]::Escape($Glob.Replace('/', '\'))
    $r = $r.Replace('\*\*', '.*').Replace('\*', '[^\\]*').Replace('\?', '[^\\]')
    return ('(?i)^' + $r + '$')
}
# Every file under a folder, as @{ Path; Rel }, never following a link (junction or symlink) out of the tree.
function Get-HariFilesUnder([string]$Dir) {
    $out = New-Object System.Collections.ArrayList
    if (-not (Test-Path -LiteralPath $Dir -PathType Container)) { return @() }
    $root = (New-Object IO.DirectoryInfo $Dir).FullName.TrimEnd('\')
    $stack = New-Object System.Collections.Stack; $stack.Push($root)
    while ($stack.Count) {
        $d = [string]$stack.Pop()
        try { $items = (New-Object IO.DirectoryInfo $d).GetFileSystemInfos() } catch { continue }
        foreach ($i in $items) {
            if ($i.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            if ($i.Attributes -band [IO.FileAttributes]::Directory) { $stack.Push($i.FullName) }
            else { [void]$out.Add([pscustomobject]@{ Path = $i.FullName; Rel = $i.FullName.Substring($root.Length + 1); Bytes = [int64]$i.Length }) }
        }
    }
    return @($out)
}
function Test-HariIsLink([string]$Path) {
    try { return ((Test-Path -LiteralPath $Path) -and (((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) } catch { return $true }
}
function Format-HariBytes([int64]$B) { if ($B -ge 1MB) { '{0:N1} MB' -f ($B / 1MB) } elseif ($B -ge 1KB) { '{0:N0} KB' -f ($B / 1KB) } else { "$B bytes" } }

# ---------- real providers (tests replace any of them) ----------
function Get-HariLegacyRealRoots {
    $sf = { param($n) try { [Environment]::GetFolderPath($n) } catch { '' } }
    $desk = @((& $sf 'Desktop'), (& $sf 'CommonDesktopDirectory')) | Where-Object { $_ }
    @{
        User = (& $sf 'UserProfile'); Pf = (& $sf 'ProgramFiles'); Pd = (& $sf 'CommonApplicationData')
        ShortcutDirs = @($desk); StartMenuPrograms = (& $sf 'Programs'); StartupDir = (& $sf 'Startup')
        RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
        ApprovedKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
        Docs = (& $sf 'MyDocuments')
    }
}
function Get-HariLegacyProviders([hashtable]$Override = @{}) {
    $sys = [Environment]::GetFolderPath('System')
    $p = @{
        Tasks = {
            try { @(Get-ScheduledTask -ErrorAction Stop | Where-Object { $_.TaskPath -eq '\' } | ForEach-Object { [pscustomobject]@{ Name = $_.TaskName; Action = (($_.Actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join ' ') } }) } catch { @() } }
        TaskXml = { param($n) $o = & (Join-Path ([Environment]::GetFolderPath('System')) 'schtasks.exe') /Query /TN $n /XML 2>$null; ($o -join "`r`n") }
        RemoveTask = { param($n) & (Join-Path ([Environment]::GetFolderPath('System')) 'schtasks.exe') /End /TN $n *> $null; & (Join-Path ([Environment]::GetFolderPath('System')) 'schtasks.exe') /Delete /TN $n /F *> $null; $LASTEXITCODE }
        Procs = {
            try {
                $titles = @{}; foreach ($g in @(Get-Process -Name msedge -ErrorAction SilentlyContinue)) { if ($g.MainWindowTitle) { $titles[[int]$g.Id] = $g.MainWindowTitle } }
                @(Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object { [pscustomobject]@{ ProcessId = [int]$_.ProcessId; Name = [string]$_.Name; CommandLine = [string]$_.CommandLine; Title = $(if ($titles.ContainsKey([int]$_.ProcessId)) { $titles[[int]$_.ProcessId] } else { '' }) } })
            } catch { @() } }
        # mode 'close-window': ask the window to close and wait; never kill (Edge). Anything else: a script process, ended.
        StopProc = { param($id, $mode)
            try {
                $pr = Get-Process -Id $id -ErrorAction Stop
                if ($mode -eq 'close-window') { if ($pr.MainWindowHandle -ne 0) { [void]$pr.CloseMainWindow(); return [bool]$pr.WaitForExit(6000) } else { return $false } }
                if ($pr.MainWindowHandle -ne 0) { [void]$pr.CloseMainWindow(); if ($pr.WaitForExit(2000)) { return $true } }
                Stop-Process -Id $id -Force -ErrorAction Stop; return $true
            } catch { return (-not (Get-Process -Id $id -ErrorAction SilentlyContinue)) } }
        StartProc = { param($exe, $argText) [void](Start-Process -FilePath (Join-Path ([Environment]::GetFolderPath('System')) 'wscript.exe') -ArgumentList $argText -WindowStyle Hidden) }
        ShortcutText = { param($lnk) try { $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk); "$($s.TargetPath) $($s.Arguments)" } catch { '' } }
        RunValues = { param($key) $o = @(); try { if (Test-Path -LiteralPath $key) { $k = Get-Item -LiteralPath $key; foreach ($n in $k.GetValueNames()) { $o += [pscustomobject]@{ Name = $n; Data = [string]$k.GetValue($n) } } } } catch { }; $o }
        RemoveRunValue = { param($key, $name) if (Get-ItemProperty -LiteralPath $key -Name $name -ErrorAction SilentlyContinue) { Remove-ItemProperty -LiteralPath $key -Name $name -ErrorAction Stop } }
        HklmRunNames = { param($rx) $o = @(); try { $k = Get-Item -LiteralPath 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction Stop; foreach ($n in $k.GetValueNames()) { if ($n -match $rx) { $o += $n } } } catch { }; $o }
        Firewall = { param($name) try { [bool](Get-NetFirewallRule -Name $name -ErrorAction Stop) } catch { $false } }
    }
    foreach ($k in @($Override.Keys)) { $p[$k] = $Override[$k] }
    return $p
}

# ---------- find the old Hari's Gift (read-only) ----------
# Roots: User, Pf (Program Files), Pd (ProgramData), ShortcutDirs[], StartMenuPrograms, StartupDir, RunKey, ApprovedKey (tests point these at a temp tree / a test registry key).
# An install folder only counts when it holds the old app's own marker (app\server.ps1 or app\Start-HarisGift.vbs).
function Get-HariLegacyState {
    param([Parameter(Mandatory)]$Inv, [Parameter(Mandatory)][hashtable]$Roots, [hashtable]$P = @{})
    $P = Get-HariLegacyProviders $P
    $st = [ordered]@{ Found = $false; StartHere = @(); GameMode = ''; AiRoot = ''; Tasks = @(); Procs = @(); Shortcuts = @(); StartMenuDirs = @(); RunValues = @(); PfDir = ''; PdDir = ''
                      Firewall = @(); HklmRun = @(); Files = @(); CodeFiles = 0; BackupBytes = [int64]0; NeedsElevation = $false; ElevatedItems = @(); RemoveTargets = @() }
    $userRoot = [string]$Roots.User
    $exp = { param($t) ([string]$t).Replace('%USERPROFILE%', $userRoot) }

    # tasks
    $all = @(& $P.Tasks | ForEach-Object { $_ } | Where-Object { $_ }); $tasks = @()
    foreach ($t in $all) {
        $nm = [string]$t.Name; $hit = $false
        foreach ($it in @($Inv.tasks)) {
            if ($nm -ieq [string]$it.name) {
                $rx = Get-HariProp $it 'onlyIfActionMatches'
                if (-not $rx -or ([string]$t.Action) -match $rx) { $hit = $true }
            }
        }
        if (-not $hit -and $nm -cmatch [string]$Inv.taskNameRegex) { $hit = $true }
        if ($hit) { $tasks += [pscustomobject]@{ Name = $nm; Action = [string]$t.Action; Elevated = ($nm -ieq 'HarisGift-Sensors') } }
    }
    $st.Tasks = @($tasks)

    # install folders
    $cands = New-Object System.Collections.ArrayList
    [void]$cands.Add((& $exp $Inv.folders.installRootFallback))
    $hp = @($all | Where-Object { [string]$_.Name -ieq [string]$Inv.folders.installRootFromTask.task })[0]
    if ($hp) { $m = [regex]::Match([string]$hp.Action, [string]$Inv.folders.installRootFromTask.actionRegex); if ($m.Success) { [void]$cands.Add($m.Groups[1].Value) } }
    $sh = @(); $seen = @{}
    foreach ($c in $cands) {
        if (-not $c) { continue }
        try { $full = [IO.Path]::GetFullPath($c).TrimEnd('\') } catch { continue }
        if ($seen.ContainsKey($full.ToLowerInvariant())) { continue }; $seen[$full.ToLowerInvariant()] = $true
        if (Test-HariIsLink $full) { continue }
        if ((Test-Path -LiteralPath (Join-Path $full 'app\server.ps1')) -or (Test-Path -LiteralPath (Join-Path $full 'app\Start-HarisGift.vbs'))) { $sh += $full }
    }
    $st.StartHere = @($sh)

    # files: code is replaced by the new apps, everything else under the removal targets is saved first
    $files = New-Object System.Collections.ArrayList; $codeN = 0; $seenSrc = @{}
    $codeExt = @($Inv.dataToBackup.startHere.codeExtensions | ForEach-Object { '.' + $_.ToLowerInvariant() })
    $dataRx = @($Inv.dataToBackup.startHere.alwaysData | ForEach-Object { ConvertTo-HariGlobRegex $_ })
    $targets = @($Inv.codeToRemove.startHere)
    $i = 0
    foreach ($root in $sh) {
        $i++; $lab = $(if ($i -eq 1) { 'Start Here' } else { "Start Here ($i)" })
        $rem = New-Object System.Collections.ArrayList
        foreach ($tg in $targets) {
            if ($tg -like '*[*?]*') { foreach ($f in @(Get-ChildItem -LiteralPath $root -File -Filter $tg -ErrorAction SilentlyContinue)) { [void]$rem.Add($f.FullName) } }
            elseif (Test-Path -LiteralPath (Join-Path $root $tg)) { [void]$rem.Add((Join-Path $root $tg)) }
        }
        foreach ($rt in $rem) {
            $st.RemoveTargets += $rt
            $list = $(if (Test-Path -LiteralPath $rt -PathType Container) { Get-HariFilesUnder $rt } else { @([pscustomobject]@{ Path = $rt; Rel = [IO.Path]::GetFileName($rt); Bytes = (Get-Item -LiteralPath $rt).Length }) })
            foreach ($f in $list) {
                $rel = $f.Path.Substring($root.Length + 1)
                $isData = $false; foreach ($rx in $dataRx) { if ($rel -match $rx) { $isData = $true } }
                if (-not $isData -and ($codeExt -contains [IO.Path]::GetExtension($f.Path).ToLowerInvariant())) { $codeN++; continue }
                if ($seenSrc.ContainsKey($f.Path)) { continue }; $seenSrc[$f.Path] = $true
                [void]$files.Add([pscustomobject]@{ Src = $f.Path; Rel = ($lab + '\' + $rel); Bytes = $f.Bytes })
            }
        }
    }
    if ($sh.Count) {
        $gm = & $exp $Inv.folders.gameMode
        if ((Test-Path -LiteralPath $gm -PathType Container) -and -not (Test-HariIsLink $gm) -and ((Test-Path -LiteralPath (Join-Path $gm 'GameMode.ps1')) -or (Test-Path -LiteralPath (Join-Path $gm 'Game Mode.vbs')))) {
            $st.GameMode = $gm
            foreach ($f in (Get-HariFilesUnder $gm)) {
                if ($f.Rel -ieq 'GameMode.ps1' -or $f.Rel -ieq 'Game Mode.vbs') { $codeN++; $st.RemoveTargets += $f.Path; continue }
                [void]$files.Add([pscustomobject]@{ Src = $f.Path; Rel = ('Game Mode\' + $f.Rel); Bytes = $f.Bytes })
            }
            foreach ($cf in 'GameMode.ps1', 'Game Mode.vbs') { if ((Test-Path -LiteralPath (Join-Path $gm $cf)) -and ($st.RemoveTargets -notcontains (Join-Path $gm $cf))) { $st.RemoveTargets += (Join-Path $gm $cf) } }
        }
        $ai = & $exp $Inv.folders.aiRoot
        if ((Test-Path -LiteralPath $ai -PathType Container) -and -not (Test-HariIsLink $ai)) {
            $st.AiRoot = $ai
            $rxs = @($Inv.dataToBackup.ai | ForEach-Object { [pscustomobject]@{ Rx = (ConvertTo-HariGlobRegex $_.glob); Ex = (Get-HariProp $_ 'exclude') } })
            foreach ($f in (Get-HariFilesUnder $ai)) {
                foreach ($r in $rxs) { if ($f.Rel -match $r.Rx -and (-not $r.Ex -or $f.Rel -notmatch $r.Ex)) { [void]$files.Add([pscustomobject]@{ Src = $f.Path; Rel = ('AI\' + $f.Rel); Bytes = $f.Bytes }); break } }
            }
        }
    }
    $st.Files = @($files); $st.CodeFiles = $codeN
    $sum = [int64]0; foreach ($f in $files) { $sum += [int64]$f.Bytes }; $st.BackupBytes = $sum

    # processes: by command line (or the old window's title), never by name alone
    $procs = @()
    foreach ($pr in @(& $P.Procs | ForEach-Object { $_ } | Where-Object { $_ })) {
        if ([int]$pr.ProcessId -eq $PID) { continue }
        foreach ($it in @($Inv.processes)) {
            if (@($it.image | ForEach-Object { $_.ToLowerInvariant() }) -notcontains ([string]$pr.Name).ToLowerInvariant()) { continue }
            $byCmd = ([string]$pr.CommandLine) -match [string]$it.commandLineRegex
            $trx = Get-HariProp $it 'windowTitleRegex'
            $byTitle = $trx -and (([string](Get-HariProp $pr 'Title')) -match $trx)
            if ($byCmd -or $byTitle) { $mode = Get-HariProp $it 'stop'; $procs += [pscustomobject]@{ ProcessId = [int]$pr.ProcessId; Name = [string]$pr.Name; Kind = [string]$it.id; Mode = $mode; Elevated = [bool](Get-HariProp $it 'elevated') }; break }
        }
    }
    $st.Procs = @($procs)

    # shortcuts (by what they open), Start menu folders, Run entries
    $lnkRx = [string]$Inv.shortcuts.targetRegex
    $dirs = @($Roots.ShortcutDirs) + @($Roots.StartMenuPrograms, $Roots.StartupDir) | Where-Object { $_ }
    $smFolders = @(); foreach ($fn in @($Inv.shortcuts.startMenuFolders)) { if ($Roots.StartMenuPrograms) { $d = Join-Path $Roots.StartMenuPrograms $fn; if (Test-Path -LiteralPath $d -PathType Container) { $smFolders += $d } } }
    $st.StartMenuDirs = @($smFolders)
    $lnks = @()
    foreach ($d in (@($dirs) + $smFolders | Select-Object -Unique)) {
        foreach ($f in @(Get-ChildItem -LiteralPath $d -Filter *.lnk -File -ErrorAction SilentlyContinue)) {
            if ((& $P.ShortcutText $f.FullName) -match $lnkRx) { $lnks += $f.FullName }
        }
    }
    $st.Shortcuts = @($lnks | Select-Object -Unique)
    $rv = @()
    if ($Roots.RunKey) {
        foreach ($v in @(& $P.RunValues $Roots.RunKey | ForEach-Object { $_ } | Where-Object { $_ })) { if (([string]$v.Name) -match [string]$Inv.runKeys.valueNameRegex -or ([string]$v.Data) -match [string]$Inv.runKeys.valueDataRegex) { $rv += [string]$v.Name } }
    }
    $st.RunValues = @($rv)

    # admin-only parts
    if ($Roots.Pf -and (Test-Path -LiteralPath (Join-Path $Roots.Pf 'HarisGift'))) { $st.PfDir = (Join-Path $Roots.Pf 'HarisGift') }
    if ($Roots.Pd -and (Test-Path -LiteralPath (Join-Path $Roots.Pd 'HarisGift'))) { $st.PdDir = (Join-Path $Roots.Pd 'HarisGift') }
    $st.Firewall = @(@($Inv.firewall) | Where-Object { & $P.Firewall ([string]$_.name) } | ForEach-Object { [string]$_.name })
    $st.HklmRun = @(& $P.HklmRunNames ([string]$Inv.runKeys.valueNameRegex))
    $el = @()
    foreach ($t in $tasks) { if ($t.Elevated) { $el += "task $($t.Name)" } }
    if ($st.PfDir) { $el += $st.PfDir }; if ($st.PdDir) { $el += $st.PdDir }
    foreach ($f in $st.Firewall) { $el += "firewall rule $f" }
    foreach ($h in $st.HklmRun) { $el += "startup entry $h (all users)" }
    $st.ElevatedItems = @($el); $st.NeedsElevation = ($el.Count -gt 0)

    $st.Found = [bool]($sh.Count -or $tasks.Count -or $st.Shortcuts.Count -or $rv.Count -or $st.PfDir -or $st.PdDir -or $st.Firewall.Count -or $st.HklmRun.Count -or $procs.Count -or $smFolders.Count)
    [pscustomobject]$st
}

# ---------- close the old app ----------
function Stop-HariLegacyProcesses($State, [hashtable]$P = @{}, [scriptblock]$Say = { param($t) }) {
    $P = Get-HariLegacyProviders $P
    $stopped = @(); $stuck = @()
    foreach ($pr in $State.Procs) {
        if ($pr.Elevated) { continue }   # the elevated collector is stopped inside the elevated step
        $ok = $false; try { $ok = [bool](& $P.StopProc $pr.ProcessId $pr.Mode) } catch { }
        if ($ok) { $stopped += $pr } else { $stuck += $pr; & $Say "could not close $($pr.Name) (pid $($pr.ProcessId), $($pr.Kind)); leaving it" }
    }
    [pscustomobject]@{ Stopped = @($stopped); Stuck = @($stuck) }
}
# Puts the old app back the way it was (used when something fails before it was removed): only its helper, through its own launcher.
function Restart-HariLegacy($State, [hashtable]$P = @{}) {
    $P = Get-HariLegacyProviders $P
    foreach ($root in $State.StartHere) {
        $vbs = Join-Path $root 'app\Start-HarisGift.vbs'
        if (Test-Path -LiteralPath $vbs) { try { & $P.StartProc $vbs ('"' + $vbs + '" /helper'); return $true } catch { } }
    }
    return $false
}

# ---------- the safe copy ----------
# Copies every file in State.Files into <Docs>\Hari's Gift backup <date>\ (old layout), verifies each copy by SHA-256, saves the tasks' XML and the
# startup entries, writes README.txt and the small pointer file the PC Manager first-launch import reads. Returns Ok, Dir, Count, Bytes, Error.
function Invoke-HariLegacyBackup {
    param([Parameter(Mandatory)]$State, [Parameter(Mandatory)][string]$DocsDir, [string]$Stamp = '', [string]$PointerDir = '', [hashtable]$P = @{}, [scriptblock]$Say = { param($t) })
    $P = Get-HariLegacyProviders $P
    if (-not $Stamp) { $Stamp = Get-Date -Format 'yyyy-MM-dd' }
    if (-not $PointerDir) { $PointerDir = Join-Path $env:LOCALAPPDATA 'HariApps' }
    $r = [pscustomobject]@{ Ok = $false; Dir = ''; Count = 0; Bytes = [int64]0; Error = '' }
    $base = Join-Path $DocsDir "Hari's Gift backup $Stamp"; $dir = $base; $n = 2
    while (Test-Path -LiteralPath $dir) { $dir = "$base ($n)"; $n++ }
    try {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
        $r.Dir = $dir
        $byFolder = @{}
        foreach ($f in $State.Files) {
            $dst = Join-Path $dir $f.Rel
            $pd = Split-Path -Parent $dst
            if (-not (Test-Path -LiteralPath $pd)) { New-Item -ItemType Directory -Path $pd -Force | Out-Null }
            [IO.File]::Copy($f.Src, $dst, $false)
            if ((Get-FileSha256 $f.Src) -ne (Get-FileSha256 $dst)) { throw "the copy of $($f.Rel) does not match the original" }
            $r.Count++; $r.Bytes += $f.Bytes
            $top = $f.Rel.Split('\')[0]; if ($byFolder.ContainsKey($top)) { $byFolder[$top]++ } else { $byFolder[$top] = 1 }
        }
        foreach ($t in $State.Tasks) {   # a way back for the background tasks (never fatal)
            try { $x = [string](& $P.TaskXml $t.Name); if ($x.Trim()) { $td = Join-Path $dir 'tasks'; New-Item -ItemType Directory -Path $td -Force | Out-Null; [IO.File]::WriteAllText((Join-Path $td ($t.Name + '.xml')), $x, (New-Object Text.UTF8Encoding($false))) } } catch { }
        }
        if ($State.RunValues.Count) { try { [IO.File]::WriteAllText((Join-Path $dir 'startup-entries.txt'), ((@($State.RunValues) | ForEach-Object { 'Run entry: ' + $_ }) -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false))) } catch { } }
        $lines = @("Hari's Gift backup", '', "Saved on $Stamp by the Hari Apps setup, just before it removed the old Hari's Gift from this PC.",
            'These are copies of the things the old app made for you (settings, history, notes, phone pairing, logs). Nothing here is needed to run the new apps.', '', 'What was saved:')
        foreach ($k in ($byFolder.Keys | Sort-Object)) { $lines += "  $k\   ($($byFolder[$k]) files)" }
        if (-not $byFolder.Count) { $lines += '  (the old app had no data files to save)' }
        $lines += @('', 'Not touched and not copied: Ollama and its models, ComfyUI, your games, and anything the old app did not make.', '',
            'How to delete this later:', "  Open PC Manager once and check your things are there. After that this whole folder can go:", "  right-click the folder '$([IO.Path]::GetFileName($dir))' in Documents and choose Delete. Nothing else depends on it.",
            '', 'Built by Hari - MIT License')
        [IO.File]::WriteAllText((Join-Path $dir 'README.txt'), ($lines -join "`r`n") + "`r`n", (New-Object Text.UTF8Encoding($false)))
        # the pointer the PC Manager first-launch import reads (see the report: PC Manager adds startHereDirs/aiRoots from it)
        $sh = @(); foreach ($d in (Get-ChildItem -LiteralPath $dir -Directory -Filter 'Start Here*' -ErrorAction SilentlyContinue)) { $sh += $d.FullName }
        $ptr = [ordered]@{ schema = 1; source = 'hari-apps-usb'; createdAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); backupDir = $dir; startHereDirs = @($sh)
            aiRoots = @($(if (Test-Path -LiteralPath (Join-Path $dir 'AI')) { Join-Path $dir 'AI' })); gameModeDir = $(if (Test-Path -LiteralPath (Join-Path $dir 'Game Mode')) { Join-Path $dir 'Game Mode' } else { '' }) }
        if (-not (Test-Path -LiteralPath $PointerDir)) { New-Item -ItemType Directory -Path $PointerDir -Force | Out-Null }
        [IO.File]::WriteAllText((Join-Path $PointerDir 'legacy-import.json'), (ConvertTo-Json -InputObject $ptr -Depth 4), (New-Object Text.UTF8Encoding($false)))
        $r.Ok = $true
    } catch { $r.Error = ConvertTo-HariSafeText $_.Exception.Message 200 }
    $r
}

# ---------- remove the old app (user level) ----------
# Only what detection found: shortcuts and Run entries it matched, the old code (app, assets, data, the page, the notes), the two old launcher
# scripts in Game Mode, and folders that are empty afterwards. Runs only after the backup was verified and the new app is installed.
function Remove-HariLegacyUser {
    param([Parameter(Mandatory)]$State, [Parameter(Mandatory)][hashtable]$Roots, [switch]$IncludeTasks, [hashtable]$P = @{}, [scriptblock]$Say = { param($t) })
    $P = Get-HariLegacyProviders $P
    $left = @(); $n = 0
    $try = { param($what, [scriptblock]$act) try { & $act; $script:__n++ } catch { $script:__left += $what; & $Say "could not remove $what ($(ConvertTo-HariSafeText $_.Exception.Message 80))" } }
    $script:__n = 0; $script:__left = @()
    if ($IncludeTasks) { foreach ($t in $State.Tasks) { & $try "task $($t.Name)" { $rc = & $P.RemoveTask $t.Name; if ($rc -ne 0 -and $rc -ne 1) { throw "exit $rc" } } } }
    foreach ($l in $State.Shortcuts) { & $try "shortcut $l" { Remove-Item -LiteralPath $l -Force -ErrorAction Stop } }
    foreach ($d in $State.StartMenuDirs) {
        if (Test-Path -LiteralPath $d) { & $try "Start menu folder $d" { if (-not @(Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue).Count) { Remove-Item -LiteralPath $d -Force -ErrorAction Stop } } }
    }
    foreach ($v in $State.RunValues) {
        & $try "startup entry $v" {
            & $P.RemoveRunValue $Roots.RunKey $v
            if ($Roots.ApprovedKey) { & $P.RemoveRunValue $Roots.ApprovedKey $v }
        }
    }
    foreach ($t in $State.RemoveTargets) {
        if (-not (Test-Path -LiteralPath $t)) { continue }
        if (Test-HariIsLink $t) { $script:__left += "$t (a link; left alone)"; continue }
        & $try $t { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction Stop }
    }
    foreach ($d in (@($State.StartHere) + @($State.GameMode) | Where-Object { $_ })) {   # only when nothing else is in them
        if ((Test-Path -LiteralPath $d -PathType Container) -and -not (Test-HariIsLink $d) -and -not @(Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue).Count) { try { Remove-Item -LiteralPath $d -Force -ErrorAction Stop } catch { } }
    }
    [pscustomobject]@{ Removed = $script:__n; Left = @($script:__left) }
}

# ---------- the one elevated step ----------
function Get-HariElevatedHeader {
    # No cmdlet runs before the modules are pinned: the elevated process inherits the USER's PSModulePath, so a user-writable module must not shadow a system cmdlet.
    @'
$env:PSModulePath = [Environment]::GetFolderPath('System') + '\WindowsPowerShell\v1.0\Modules'; $PSModuleAutoLoadingPreference = 'None'
$ErrorActionPreference = 'Stop'
foreach ($m in 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Utility', 'CimCmdlets') { Import-Module -Name ([Environment]::GetFolderPath('System') + '\WindowsPowerShell\v1.0\Modules\' + $m + '\' + $m + '.psd1') -ErrorAction Stop }
$ErrorActionPreference = 'Continue'
'@
}
function ConvertTo-HariCompactScript([string]$Text) {
    (($Text -split "`r?`n") | Where-Object { $_.Trim() -and $_.Trim() -notmatch '^#' } | ForEach-Object { $_.TrimEnd() }) -join "`n"
}
# The plan the elevated script gets: only subsets of the fixed names the script itself allows.
function New-HariLegacyElevatedPlan($State, [switch]$TasksOnly) {
    $plan = [ordered]@{ tasks = @($State.Tasks | ForEach-Object { $_.Name }); firewall = @(); urlAcl = @(); folders = @(); hklmRun = @(); collector = $false }
    if (-not $TasksOnly) {
        $plan.firewall = @($State.Firewall)
        if ($State.Firewall.Count -or @($State.Tasks | Where-Object { $_.Name -ieq 'HarisGift-Phone' }).Count) { $plan.urlAcl = @('http://+:48778/') }
        if ($State.PfDir) { $plan.folders += 'programFiles' }; if ($State.PdDir) { $plan.folders += 'programData' }
        $plan.hklmRun = @($State.HklmRun)
        $plan.collector = [bool](@($State.Tasks | Where-Object { $_.Name -ieq 'HarisGift-Sensors' }).Count -or $State.PfDir)
    }
    $plan
}
# Copies the body to a private run folder, checks its SHA-256 against the stick manifest THERE, and returns the whole script text
# (header + body + the call) ready to be passed in memory. Ok/Reason/Script.
function Get-HariLegacyElevatedScript {
    param([Parameter(Mandatory)][string]$StickRoot, [Parameter(Mandatory)]$Plan, [string]$LegacyDir = '', [string]$TempRoot = '')
    $r = [pscustomobject]@{ Ok = $false; Reason = ''; Script = ''; Sha256 = '' }
    $run = ''
    try {
        $m = Read-StickManifest $StickRoot
        $entry = $(if ($m.PSObject.Properties['legacy']) { $m.legacy } else { $null })
        if (-not $entry -or -not (Get-HariProp $entry 'sha256') -or -not (Get-HariProp $entry 'file')) { $r.Reason = 'the stick manifest has no pinned legacy cleanup script'; return $r }
        $src = Resolve-HariStickPath $StickRoot (Get-HariProp $entry 'file')
        if (-not $src -or -not (Test-Path -LiteralPath $src -PathType Leaf)) { $r.Reason = 'the legacy cleanup script is missing from the stick'; return $r }
        $run = New-HariRunDir -TempRoot $TempRoot
        $copy = Join-Path $run 'Remove-HarisGift-Elevated.ps1'
        [IO.File]::Copy($src, $copy, $false)
        $sha = Get-FileSha256 $copy
        if ($sha -ne (Get-HariProp $entry 'sha256')) { $r.Reason = 'the legacy cleanup script does not match its pinned SHA-256; nothing was run as administrator'; return $r }
        $body = ConvertTo-HariCompactScript ([IO.File]::ReadAllText($copy))
        $json = (ConvertTo-Json -InputObject $Plan -Compress -Depth 4).Replace("'", "''")
        $call = "`$r = Invoke-HariLegacyElevated -PlanJson '$json'`nexit `$r.Code"
        $r.Script = (Get-HariElevatedHeader).TrimEnd() + "`n" + $body + "`n" + $call + "`n"
        $r.Sha256 = $sha; $r.Ok = $true
    } catch { $r.Reason = ConvertTo-HariSafeText $_.Exception.Message 160 }
    finally { Remove-HariRunDir $run }
    $r
}
# Starts the script elevated (the ONE Windows prompt of the cleanup) and waits. Outcome: ok | declined | failed | refused | timeout.
function Invoke-HariElevatedRun {
    param([Parameter(Mandatory)][string]$Script, [int]$TimeoutSec = 180, [scriptblock]$Pump = { })
    $enc = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Script))
    if ($enc.Length -gt 30000) { return [pscustomobject]@{ Outcome = 'failed'; ExitCode = $null; Detail = 'the admin step is too large to pass safely' } }
    $ps = Join-Path ([Environment]::GetFolderPath('System')) 'WindowsPowerShell\v1.0\powershell.exe'
    try {
        $p = Start-Process -FilePath $ps -Verb RunAs -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', $enc)
        $null = $p.Handle
    } catch {
        $ne = $null; try { $ne = $_.Exception.NativeErrorCode } catch { }
        if ($ne -eq 1223) { return [pscustomobject]@{ Outcome = 'declined'; ExitCode = 1223; Detail = '' } }
        return [pscustomobject]@{ Outcome = 'failed'; ExitCode = $null; Detail = (ConvertTo-HariSafeText $_.Exception.Message 120) }
    }
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while (-not $p.HasExited) { if ($sw.Elapsed.TotalSeconds -ge $TimeoutSec) { return [pscustomobject]@{ Outcome = 'timeout'; ExitCode = $null; Detail = '' } }; & $Pump; Start-Sleep -Milliseconds 200 }
    $out = switch ($p.ExitCode) { 0 { 'ok' } 3 { 'refused' } 1223 { 'declined' } default { 'failed' } }
    [pscustomobject]@{ Outcome = $out; ExitCode = $p.ExitCode; Detail = '' }
}

# ---------- the plan, as plain lines ----------
function Get-HariOneClickPlanLines($State, [string]$DocsDir, [string]$Stamp = '', [switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter, [string]$WelcomeName = '') {
    if (-not $Stamp) { $Stamp = Get-Date -Format 'yyyy-MM-dd' }
    $l = New-Object System.Collections.ArrayList
    if (-not $State.Found) { [void]$l.Add("old Hari's Gift: not found on this PC (nothing to save or remove)") }
    else {
        [void]$l.Add("old Hari's Gift: found")
        if ($State.Procs.Count) { [void]$l.Add('will close: ' + (($State.Procs | ForEach-Object { "$($_.Name) ($($_.Kind))" }) -join ', ')) } else { [void]$l.Add('will close: nothing is running') }
        [void]$l.Add("will save a copy of your things first: $($State.Files.Count) files, $(Format-HariBytes $State.BackupBytes), to $(Join-Path $DocsDir "Hari's Gift backup $Stamp")\ (with a README.txt)")
    }
    [void]$l.Add('will install or update the apps from the stick (checked and signed), then confirm they are installed')
    if ($State.Found) {
        $rm = @()
        if ($State.Tasks.Count) { $rm += 'background tasks: ' + (($State.Tasks | ForEach-Object { $_.Name }) -join ', ') }
        if ($State.RunValues.Count) { $rm += 'startup entries: ' + ($State.RunValues -join ', ') }
        if ($State.Shortcuts.Count -or $State.StartMenuDirs.Count) { $rm += "shortcuts: $($State.Shortcuts.Count)" }
        if ($State.RemoveTargets.Count) { $rm += 'old app files: ' + (($State.RemoveTargets | ForEach-Object { $_ }) -join '; ') }
        if ($State.PfDir) { $rm += "program files (admin): $($State.PfDir)" }
        if ($State.PdDir) { $rm += "program data (admin): $($State.PdDir)" }
        foreach ($f in $State.Firewall) { $rm += "firewall rule (admin): $f" }
        foreach ($h in $State.HklmRun) { $rm += "startup entry for all users (admin): $h" }
        foreach ($x in $rm) { [void]$l.Add("will remove: $x") }
        if (-not $rm.Count) { [void]$l.Add('will remove: nothing left to remove') }
    }
    $prompts = @(); if ($State.NeedsElevation) { $prompts += 'removing the old app''s admin-only parts' }; if (-not $NoSensors) { $prompts += 'turning on PC Manager sensors' }
    [void]$l.Add("Windows approval prompts: $($prompts.Count)" + $(if ($prompts.Count) { ' (' + ($prompts -join ' and ') + ')' } else { '' }))
    [void]$l.Add($(if ($NoSensors) { 'after install: sensors skipped (/nosensors)' } else { 'after install: turn on PC Manager sensors' }))
    [void]$l.Add($(if ($NoCenter) { 'after install: desktop icons left alone (/nocenter)' } else { 'after install: centre the desktop icons' }))
    [void]$l.Add($(if ($NoOpen) { 'after install: apps not opened (/noopen)' } else { 'after install: open both apps on their welcome screens' + $(if ($WelcomeName) { " (the welcome knows the name $WelcomeName)" } else { ' (the welcome asks for the name)' }) }))
    @($l)
}

# ---------- the whole flow ----------
function Invoke-HariOneClick {
    param([Parameter(Mandatory)][string]$StickRoot, [scriptblock]$Entries = { Get-UninstallEntries }, [switch]$DryRun, [switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter,
          [string]$WelcomeName = '', [string]$WelcomeDir = '', [hashtable]$Roots, [hashtable]$P = @{}, [hashtable]$Post = @{}, [scriptblock]$Runner, [scriptblock]$ElevatedRunner,
          [string]$DocsDir = '', [string]$PointerDir = '', [string]$TempRoot = '', [string]$LegacyDir = '', [string]$Stamp = '', [switch]$AllowUnsigned,
          [string]$LockName = 'LocalHariAppsUsbOneClick', [string]$InstallLockName = 'LocalHariAppsUsbInstall',
          [scriptblock]$OnStep = { param($i, $n, $t) }, [scriptblock]$Pump = { })
    $lines = New-Object System.Collections.ArrayList
    $say = { param($t) $t = ConvertTo-HariSafeText ([string]$t) 400; [void]$lines.Add($t); Write-HariLog $t }
    $finish = { param([int]$code, $extra) $res = [ordered]@{ ExitCode = $code; Lines = @($lines); BackupDir = ''; Leftovers = @(); ElevatedRuns = 0; Found = $false }; if ($extra) { foreach ($k in $extra.Keys) { $res[$k] = $extra[$k] } }
        & $say $(if ($code -eq 0) { 'RESULT: OK (exit 0)' } else { "RESULT: FAILED (exit $code)" }); $res.Lines = @($lines); [pscustomobject]$res }
    if (-not $Roots) { $Roots = Get-HariLegacyRealRoots }
    if (-not $DocsDir) { $DocsDir = $(if ($Roots.ContainsKey('Docs') -and $Roots.Docs) { [string]$Roots.Docs } else { [Environment]::GetFolderPath('MyDocuments') }) }
    if (-not $Stamp) { $Stamp = Get-Date -Format 'yyyy-MM-dd' }
    $inv = Read-HariLegacyInventory $LegacyDir
    if (-not $inv) { & $say 'RESULT: FAILED (exit 4) - the old-app inventory (legacy\harisgift-inventory.json) is missing from the stick'; return [pscustomobject]@{ ExitCode = 4; Lines = @($lines); BackupDir = ''; Leftovers = @(); ElevatedRuns = 0; Found = $false } }

    $lock = $null
    if (-not $DryRun) {
        $lock = Enter-HariInstallLock -Name $LockName
        if (-not $lock) { & $say 'REFUSED - another Hari Apps setup is already running'; return (& $finish 5 @{}) }
    }
    $backupDir = ''; $elevRuns = 0; $leftovers = @(); $state = $null
    try {
        $state = Get-HariLegacyState -Inv $inv -Roots $Roots -P $P
        & $say $(if ($state.Found) { "found the old Hari's Gift on this PC" } else { "no old Hari's Gift found" })

        # 1. verify the installers on private copies BEFORE anything is touched (a refusal here changes nothing)
        $qp = @{ StickRoot = $StickRoot; Entries = $Entries; NoSensors = $true; NoOpen = $true; NoCenter = $true; LockName = $InstallLockName; DryRun = $true }
        if ($AllowUnsigned) { $qp.AllowUnsigned = $true }
        $pre = Invoke-HariQuiet @qp
        if ($pre.ExitCode -ne 0) { foreach ($x in $pre.Lines) { if ($x -notmatch '^RESULT:') { & $say $x } }; & $say 'stopped before changing anything: an installer could not be verified'; return (& $finish $pre.ExitCode @{ Found = $state.Found }) }

        if ($DryRun) {
            foreach ($x in (Get-HariOneClickPlanLines -State $state -DocsDir $DocsDir -Stamp $Stamp -NoSensors:$NoSensors -NoOpen:$NoOpen -NoCenter:$NoCenter -WelcomeName $WelcomeName)) { & $say $x }
            foreach ($x in $pre.Lines) { if ($x -notmatch '^RESULT:' -and $x -notmatch '^after install') { & $say $x } }
            & $say 'DRY RUN: nothing was stopped, saved, installed or removed'
            return (& $finish 0 @{ Found = $state.Found })
        }

        $total = 1 + $(if ($state.Found) { 3 } else { 0 }) + 1 + $(if ($NoSensors) { 0 } else { 1 }) + 1
        $i = 1; & $OnStep $i $total 'Checking this PC'
        & $Pump

        # 2. close the old app
        $stopped = $null
        if ($state.Found) {
            $i++; & $OnStep $i $total "Closing the old Hari's Gift"
            $stopped = Stop-HariLegacyProcesses $state $P $say
            & $say "closed $($stopped.Stopped.Count) old process(es)"
            # 3. save a copy of the person's things
            $i++; & $OnStep $i $total "Saving a copy of your things in Documents"
            $bk = Invoke-HariLegacyBackup -State $state -DocsDir $DocsDir -Stamp $Stamp -PointerDir $PointerDir -P $P -Say $say
            if (-not $bk.Ok) {
                & $say "the backup failed ($($bk.Error)); nothing was removed or installed. The old app is as it was"
                if ($stopped.Stopped.Count) { [void](Restart-HariLegacy $state $P) }
                return (& $finish 8 @{ BackupDir = $bk.Dir; Found = $true })
            }
            $backupDir = $bk.Dir
            & $say "saved $($bk.Count) files ($(Format-HariBytes $bk.Bytes)) to $backupDir and checked each copy"
        }

        # 4. install the new apps (already verified; verified again on the copies that run)
        $i++; & $OnStep $i $total 'Installing the new apps'
        $qr = @{ StickRoot = $StickRoot; Entries = $Entries; NoSensors = $true; NoOpen = $true; NoCenter = $true; LockName = $InstallLockName; TempRoot = $TempRoot }
        if ($AllowUnsigned) { $qr.AllowUnsigned = $true }; if ($Runner) { $qr.Runner = $Runner }
        $q = Invoke-HariQuiet @qr
        foreach ($x in $q.Lines) { if ($x -notmatch '^RESULT:') { & $say $x } }
        $stOk = ($q.ExitCode -eq 0)
        $stAfter = $null
        if ($stOk) {
            $stAfter = Get-HariAppsState -StickRoot $StickRoot -Entries $Entries
            $pcm = @($stAfter.Actions | Where-Object { $_.Id -eq 'pc-manager' })[0]
            if (-not $pcm -or -not $pcm.Installed) { $stOk = $false; & $say 'PC Manager is not installed after the installer ran'; $q = [pscustomobject]@{ ExitCode = 1 } }
        }
        if (-not $stOk) {
            if ($state.Found -and $stopped -and $stopped.Stopped.Count) { [void](Restart-HariLegacy $state $P); & $say "the new apps did not install, so the old Hari's Gift was left in place and restarted" }
            return (& $finish $(if ($q.ExitCode) { $q.ExitCode } else { 1 }) @{ BackupDir = $backupDir; Found = $state.Found })
        }
        $presentIds = @($stAfter.Actions | Where-Object { $_.Installed } | ForEach-Object { $_.Id })

        # 5. remove the old app: ONE elevated step for the admin-only parts, then the user-level parts
        if ($state.Found) {
            $i++; & $OnStep $i $total "Tidying up the old Hari's Gift"
            $elevOk = $true
            $runElev = {
                param($plan)
                $sc = Get-HariLegacyElevatedScript -StickRoot $StickRoot -Plan $plan -LegacyDir $LegacyDir -TempRoot $TempRoot
                if (-not $sc.Ok) { & $say "admin cleanup not run: $($sc.Reason)"; return [pscustomobject]@{ Outcome = 'refused'; ExitCode = $null; Detail = $sc.Reason } }
                $script:__elev = $script:__elev + 1
                if ($ElevatedRunner) { return (& $ElevatedRunner $sc.Script) }
                return (Invoke-HariElevatedRun -Script $sc.Script -Pump $Pump)
            }
            $script:__elev = 0
            if ($state.NeedsElevation) {
                & $say 'one Windows approval is needed to remove the old admin-only parts'
                $er = & $runElev (New-HariLegacyElevatedPlan $state)
                if ($er.Outcome -eq 'ok') { & $say 'admin cleanup: done' }
                else {
                    $elevOk = $false
                    & $say $(if ($er.Outcome -eq 'declined') { 'admin cleanup: the Windows approval was declined; the old app was left in place (the new apps are installed and work). Run the same file again to finish.' } else { "admin cleanup: $($er.Outcome) $($er.Detail); the old app was left in place (the new apps are installed and work)" })
                    $leftovers += $state.ElevatedItems; if (-not $state.ElevatedItems.Count) { $leftovers += 'old admin-only parts' }
                }
            }
            if ($elevOk) {
                $ur = Remove-HariLegacyUser -State $state -Roots $Roots -IncludeTasks:(-not $state.NeedsElevation) -P $P -Say $say
                # a task the user could not delete (it was made by an admin): one elevated step for just those, only if none ran yet
                if (-not $state.NeedsElevation -and $state.Tasks.Count) {
                    $still = @(& (Get-HariLegacyProviders $P).Tasks | Where-Object { $n = [string]$_.Name; @($state.Tasks | Where-Object { $_.Name -ieq $n }).Count })
                    if ($still.Count) {
                        & $say 'one Windows approval is needed to remove old background tasks'
                        $er2 = & $runElev (New-HariLegacyElevatedPlan ([pscustomobject]@{ Tasks = @($still | ForEach-Object { [pscustomobject]@{ Name = $_.Name } }); Firewall = @(); PfDir = ''; PdDir = ''; HklmRun = @() }) -TasksOnly)
                        if ($er2.Outcome -ne 'ok') { foreach ($s in $still) { $leftovers += "task $($s.Name)" } }
                    }
                }
                $chk = Get-HariLegacyState -Inv $inv -Roots $Roots -P $P
                foreach ($t in $chk.Tasks) { if ($leftovers -notcontains "task $($t.Name)") { $leftovers += "task $($t.Name)" } }
                if ($chk.PfDir) { $leftovers += $chk.PfDir }; if ($chk.PdDir) { $leftovers += $chk.PdDir }
                foreach ($f in $chk.Firewall) { $leftovers += "firewall rule $f" }
                foreach ($f in $chk.RemoveTargets) { if ($leftovers -notcontains $f) { $leftovers += $f } }
                foreach ($f in $chk.Shortcuts) { $leftovers += $f }
                foreach ($f in $chk.RunValues) { $leftovers += "startup entry $f" }
            }
            $elevRuns = [int]$script:__elev
            $leftovers = @($leftovers | Select-Object -Unique)
            & $say $(if ($leftovers.Count) { "part of the old app is still there: $($leftovers -join '; ')" } else { "the old Hari's Gift is gone" })
        }

        # 6. sensors, centred icons, open the apps (the welcome gets the profile name; none = it asks)
        if (-not $NoSensors) { $i++; & $OnStep $i $total 'Turning on PC Manager sensors (Windows may ask once)' }
        $i++; & $OnStep $i $total 'Opening your apps'
        $pi = Invoke-HariPostInstall -InstalledIds $presentIds -Entries $Entries -NoSensors:$NoSensors -NoOpen:$NoOpen -NoCenter:$NoCenter -Pump $Pump -WelcomeName $WelcomeName -WelcomeDir $WelcomeDir @Post
        foreach ($x in $pi.Lines) { & $say $x }
        & $OnStep $total $total $(if ($leftovers.Count) { 'Almost done' } else { 'All set' })
    } catch {
        $msg = ConvertTo-HariSafeText $_.Exception.Message 240
        & $say "launcher error: $msg"; try { Write-HariLog ('stack: ' + ($_.ScriptStackTrace -replace '\r?\n', ' | ')) } catch { }
        if ($state -and $state.Found -and -not $backupDir) { [void](Restart-HariLegacy $state $P) }
        return (& $finish 6 @{ BackupDir = $backupDir })
    } finally { Exit-HariInstallLock $lock }
    $code = $(if ($leftovers.Count) { 9 } else { 0 })
    if ($code -eq 0) { & $say $(if ($NoOpen) { 'All set.' } else { 'All set. Your apps are open.' }) }
    else { & $say 'The new apps are installed and working. Part of the old app is still on this PC (see above); run this same file again to finish.' }
    & $say $(if ($code -eq 0) { 'RESULT: OK (exit 0)' } else { "RESULT: FAILED (exit $code)" })
    [pscustomobject]@{ ExitCode = $code; Lines = @($lines); BackupDir = $backupDir; Leftovers = @($leftovers); ElevatedRuns = $elevRuns; Found = [bool]$state.Found }
}
