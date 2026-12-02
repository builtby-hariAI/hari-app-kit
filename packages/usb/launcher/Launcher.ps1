# Built by Hari - MIT License
# Hari Apps launcher: a small Hari Signature window (WinForms, fully offline) that installs or updates PC Manager (and HariAI, optional).
#   -DryRun   : show what would happen, install nothing (window shows a dry-run; with -NoGui prints a text report; with /quiet verifies
#                every installer and prints the plan)
#   -NoGui    : same plan without a window (use with -DryRun, or to install unattended)
#   -WithHariAI : also select HariAI in -NoGui mode (off by default)
#   -Offline  : skip the optional GitHub check
#   -Quiet (or /quiet): no window, no prompts, stick only (never the network). Installs PC Manager + HariAI per user, verifies
#                every signature (refuses and exits non-zero on any mismatch), skips apps already current, prints one line per
#                app, writes a short log. Exit: 0 ok, 1 failed, 2 refused, 3 bad args, 4 stick problem, 5 another install running,
#                6 launcher error (anything unexpected, or PowerShell 7).
#   -Only pcm|hariai (or /only pcm): with quiet mode, install just that app.
#   After a successful install: PC Manager sensors (one Windows approval prompt, the person clicks Yes), the PC Manager and HariAI
#   desktop icons are centred, and the installed apps are opened. -NoSensors / -NoCenter / -NoOpen (or /nosensors /nocenter /noopen) skip each.
#   -OneClick (the "Click me" files pass it): the whole flow in one go with a small progress window: find the old Hari's Gift, save a safe copy of the
#                person's things, install the new apps, remove the old app, sensors, centre the icons, open both apps. /dryrun prints the plan and changes
#                nothing; /quiet runs it without a window (same exit codes, plus 8 = the backup failed, 9 = installed but part of the old app is still there).
# Windows PowerShell 5.1 only (the .cmd starts it by its full path). StickRoot defaults to the folder that holds Launcher\ (computed in the
# body: $PSScriptRoot is empty while the param defaults of an advanced script are evaluated in 5.1). A drive root such as E:\ works too.
# Test hook: HARI_APPS_FAKE_UNINSTALL=<json file> replaces the registry reader.
[CmdletBinding(PositionalBinding = $false)]
param(
    [string]$StickRoot = '',
    [switch]$DryRun, [switch]$NoGui, [switch]$WithHariAI, [switch]$Offline, [switch]$AllowUnsigned,
    [string]$LogPath,
    [switch]$Quiet, [string]$Only = '',
    [switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter, [string]$Profile = '', [switch]$OneClick,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest = @()   # cmd-style: /quiet, /only pcm, /dryrun
)
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 only: the Ed25519 verifier is compiled against System.Numerics of .NET Framework. Refuse PowerShell 7 plainly.
$edition = $(if ($env:HARI_APPS_FAKE_EDITION) { $env:HARI_APPS_FAKE_EDITION } else { [string]$PSVersionTable.PSEdition })
if ($edition -eq 'Core') {
    Write-Output 'RESULT: FAILED (exit 6) - launcher error: this launcher needs Windows PowerShell 5.1 (powershell.exe), not PowerShell 7 (pwsh). Run it with %SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe, or double-click the Click me file on the stick.'
    exit 6
}
$here = $(if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path })
if (-not $StickRoot) { $StickRoot = Split-Path -Parent $here }
$StickRoot = [IO.Path]::GetFullPath($StickRoot)
$rootOfStick = [IO.Path]::GetPathRoot($StickRoot)
if ($StickRoot.TrimEnd('\', '/') -ne $rootOfStick.TrimEnd('\', '/')) { $StickRoot = $StickRoot.TrimEnd('\', '/') }   # E:\ stays E:\ ; "E:\Hari Apps\" loses the slash
$requestedLog = $LogPath   # Core is dot-sourced and has its own $script:LogPath, which would overwrite this parameter
try { . (Join-Path $here 'HariApps.Core.ps1') }
catch { Write-Output "RESULT: FAILED (exit 6) - launcher error: could not load HariApps.Core.ps1 ($($_.Exception.Message -replace '[\p{C}]+', ' '))"; exit 6 }
if ($requestedLog) { Set-HariLogPath $requestedLog }

$entries = { Get-UninstallEntries }
if ($env:HARI_APPS_FAKE_UNINSTALL -and (Test-Path -LiteralPath $env:HARI_APPS_FAKE_UNINSTALL)) {
    $fake = @(Get-Content -LiteralPath $env:HARI_APPS_FAKE_UNINSTALL -Raw | ConvertFrom-Json | Where-Object { $_ })
    $entries = { $fake }.GetNewClosure()
}
# ---------------- quiet mode: no window, no prompts ----------------
$qo = Get-HariQuietOptions -Quiet:$Quiet -Only $Only -Rest $Rest
if ($qo.Error) { Write-Output "RESULT: FAILED (exit 3) - $($qo.Error)"; exit 3 }
$optDry = ($DryRun -or $qo.DryRun); $optNoSensors = ($NoSensors -or $qo.NoSensors); $optNoOpen = ($NoOpen -or $qo.NoOpen); $optNoCenter = ($NoCenter -or $qo.NoCenter)
# per-person setup ("Install for <Name>.cmd" passes -Profile <file>): only on the PC it was made for, unless /force
$welcomeName = ''
if ($Profile) {
    $pr = Read-HariProfile $StickRoot $Profile
    if (-not $pr.Ok) { Write-Output "RESULT: FAILED (exit 4) - $($pr.Error)"; exit 4 }
    $pcName = $(if ($env:HARI_APPS_FAKE_COMPUTERNAME) { $env:HARI_APPS_FAKE_COMPUTERNAME } else { $env:COMPUTERNAME })
    if (-not $qo.Force -and -not (Test-HariProfileComputer $pr $pcName)) {
        Write-Output "RESULT: FAILED (exit 7) - This setup is for $($pr.Name)'s PC; use ""New PC - Click me.cmd"" instead"
        exit 7
    }
    $welcomeName = $pr.Name
}
$welcomeDir = $env:HARI_APPS_WELCOME_DIR   # test hook

# ---------------- one click: the whole flow, with a small progress window (or none with /quiet) ----------------
if ($OneClick) {
    try { . (Join-Path $here 'HariApps.OneClick.ps1') }
    catch { Write-Output "RESULT: FAILED (exit 6) - launcher error: could not load HariApps.OneClick.ps1 ($($_.Exception.Message -replace '[\p{C}]+', ' '))"; exit 6 }
    if ($AllowUnsigned) { Write-Output 'RESULT: FAILED (exit 3) - -AllowUnsigned is not allowed in the one-click setup; signatures are always checked'; exit 3 }
    if ($qo.Only.Count) { Write-Output 'RESULT: FAILED (exit 3) - /only is not used by the one-click setup (it always sets up both apps); use the quiet install instead'; exit 3 }
    $LogPath = $(if ($requestedLog) { $requestedLog } else { Resolve-HariQuietLogPath $StickRoot })
    Set-HariLogPath $LogPath
    $ocP = @{}; $ocRoots = $null
    # test hooks: a roots file, fake tasks and fake processes, so a test never reads or changes the real PC
    if ($env:HARI_APPS_TEST_ROOTS -and (Test-Path -LiteralPath $env:HARI_APPS_TEST_ROOTS)) {
        $rj = Get-Content -LiteralPath $env:HARI_APPS_TEST_ROOTS -Raw | ConvertFrom-Json
        $ocRoots = @{}; foreach ($k in $rj.PSObject.Properties.Name) { $ocRoots[$k] = $(if ($rj.$k -is [array]) { @($rj.$k) } else { [string]$rj.$k }) }
        $ocP.Firewall = { param($n) $false }; $ocP.HklmRunNames = { param($rx) @() }
    }
    if ($env:HARI_APPS_TEST_TASKS -and (Test-Path -LiteralPath $env:HARI_APPS_TEST_TASKS)) { $tj = @(Get-Content -LiteralPath $env:HARI_APPS_TEST_TASKS -Raw | ConvertFrom-Json | ForEach-Object { $_ }); $ocP.Tasks = { $tj }.GetNewClosure() }
    if ($env:HARI_APPS_TEST_PROCS -and (Test-Path -LiteralPath $env:HARI_APPS_TEST_PROCS)) { $pj = @(Get-Content -LiteralPath $env:HARI_APPS_TEST_PROCS -Raw | ConvertFrom-Json | ForEach-Object { $_ }); $ocP.Procs = { $pj }.GetNewClosure() }
    $ocArgs = @{ StickRoot = $StickRoot; Entries = $entries; DryRun = $optDry; NoSensors = $optNoSensors; NoOpen = $optNoOpen; NoCenter = $optNoCenter; WelcomeName = $welcomeName; WelcomeDir = $welcomeDir; P = $ocP }
    if ($ocRoots) { $ocArgs.Roots = $ocRoots }
    if ($qo.Quiet -or $NoGui) {
        try {
            Write-HariLog ('--- one click ' + $(if ($optDry) { 'dry run' } else { 'run' }))
            $oc = Invoke-HariOneClick @ocArgs
            foreach ($ln in $oc.Lines) { Write-Output $ln }
            Write-Output "Log: $LogPath"
            exit $oc.ExitCode
        } catch { try { Write-HariLog ('stack: ' + ($_.ScriptStackTrace -replace '\r?\n', ' | ')) } catch { }; Write-Output "RESULT: FAILED (exit 6) - launcher error: $(ConvertTo-HariSafeText $_.Exception.Message 300)"; exit 6 }
    }
    . (Join-Path $here 'OneClick-Window.ps1')
    exit (Show-HariOneClickWindow -FlowArgs $ocArgs -LogPath $LogPath -StickRoot $StickRoot -ProfileName $welcomeName -DryRun:$optDry)
}
if ($qo.Quiet) {
    try {
        if ($env:HARI_APPS_FAKE_ERROR) { throw $env:HARI_APPS_FAKE_ERROR }   # test hook: proves an unexpected error is exit 6, not 1
        if ($AllowUnsigned) { Write-Output 'RESULT: FAILED (exit 3) - -AllowUnsigned is not allowed in quiet mode; signatures are always checked'; exit 3 }
        $guiOnly = @(); if ($NoGui) { $guiOnly += '-NoGui' }; if ($WithHariAI) { $guiOnly += '-WithHariAI' }; if ($Offline) { $guiOnly += '-Offline' }
        if ($guiOnly.Count) { Write-Output "RESULT: FAILED (exit 3) - $($guiOnly -join ', ') only apply to the window and are not allowed in quiet mode (quiet mode is always stick-only)"; exit 3 }
        $LogPath = $(if ($requestedLog) { $requestedLog } else { Resolve-HariQuietLogPath $StickRoot })
        Set-HariLogPath $LogPath
        Write-HariLog ('--- quiet ' + $(if ($optDry) { 'dry run' } else { 'install' }) + ', apps: ' + $(if ($qo.Only.Count) { $qo.Only -join ', ' } else { 'all' }))
        $q = Invoke-HariQuiet -StickRoot $StickRoot -Only $qo.Only -Entries $entries -DryRun:$optDry -NoSensors:$optNoSensors -NoOpen:$optNoOpen -NoCenter:$optNoCenter -WelcomeName $welcomeName -WelcomeDir $welcomeDir
        foreach ($ln in $q.Lines) { Write-Output $ln }
        Write-Output "Log: $LogPath"
        exit $q.ExitCode
    } catch {
        # anything unexpected is a launcher error (6), never reported as "an installer failed" (1)
        $msg = ConvertTo-HariSafeText $_.Exception.Message 300
        try { Write-HariLog "launcher error: $msg" } catch { }
        Write-Output "RESULT: FAILED (exit 6) - launcher error: $msg"
        exit 6
    }
}

# Sensors / centred icons / open the apps, after a successful install. Never fails the install; returns the lines to show.
function Invoke-LauncherPost($results, [scriptblock]$Pump = { }) {
    $ids = @($results | Where-Object { $_.Result -eq 'installed' } | ForEach-Object { $_.Id })
    if (-not $ids.Count) { return @() }
    $pi = Invoke-HariPostInstall -InstalledIds $ids -Entries $entries -NoSensors:$optNoSensors -NoOpen:$optNoOpen -NoCenter:$optNoCenter -Pump $Pump -WelcomeName $welcomeName -WelcomeDir $welcomeDir
    return @($pi.Lines)
}
function Show-Report($state, $results) {
    Write-Output '=== Hari Apps (dry run) ==='
    Write-Output ("Stick folder : {0}" -f $StickRoot)
    foreach ($a in $state.Actions) { Write-Output ('{0,-12} {1,-15} installed={2,-14} stick={3,-14} online={4,-8} -> {5}' -f $a.Name, $a.Status, $a.InstalledVersion, $a.StickVersion, $a.OnlineVersion, $a.Message) }
    Write-Output ("Old Hari's Gift found: {0}" -f $state.OldGift.Found)
    foreach ($r in $results) { Write-Output ('  {0}: {1} {2}' -f $r.Name, $r.Result, $r.Detail) }
}

$state = Get-HariAppsState -StickRoot $StickRoot -Entries $entries -Online:(-not $Offline)
$manifest = $state.Manifest

# ---------------- no window ----------------
if ($NoGui) {
    try {
        $sel = @($state.Actions | Where-Object { $_.Id -eq 'pc-manager' -or ($WithHariAI -and $_.Id -eq 'hariai') } | ForEach-Object { $_.Id })
        $results = Invoke-InstallPlan -Actions $state.Actions -Manifest $manifest -StickRoot $StickRoot -Select $sel -DryRun:$optDry -AllowUnsigned:$AllowUnsigned -Say { param($t) Write-Host $t }
        if ($optDry) { Show-Report $state $results } else { $results | Format-Table -AutoSize | Out-String | Write-Output }
        if ($results | Where-Object { $_.Result -in 'REFUSED', 'FAILED' }) { exit 1 }
        if (-not $optDry) { foreach ($l in (Invoke-LauncherPost $results)) { Write-Output $l } }
        exit 0
    } catch { Write-Output "RESULT: FAILED (exit 6) - launcher error: $(ConvertTo-HariSafeText $_.Exception.Message 300)"; exit 6 }
}

# ---------------- Hari Signature window ----------------
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
try { Add-Type -TypeDefinition 'public class HariDpi { [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'; [void][HariDpi]::SetProcessDPIAware() } catch { }
[System.Windows.Forms.Application]::EnableVisualStyles()

function C($hex) { [System.Drawing.ColorTranslator]::FromHtml($hex) }
$dark = $false
try { $dark = ((Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction Stop).AppsUseLightTheme -eq 0) } catch { }
if ($dark) { $T = @{ bg = '#181c3c'; sf = '#20254b'; bd = '#363d70'; tx = '#eceefb'; mu = '#a5aace'; a = '#86b4e8'; on = '#06182a'; up = '#4fd08a'; dn = '#ff7b6e' } }
else       { $T = @{ bg = '#eef1fb'; sf = '#ffffff'; bd = '#c9d1ee'; tx = '#141a3a'; mu = '#565f8a'; a = '#4257b3'; on = '#ffffff'; up = '#0e7a4b'; dn = '#c0362d' } }
$font = 'Segoe UI'

$form = New-Object System.Windows.Forms.Form
$form.Text = $(if ($optDry) { 'Hari Apps (dry run)' } else { 'Hari Apps' }); $form.StartPosition = 'CenterScreen'; $form.ClientSize = New-Object System.Drawing.Size(560, 520)
$form.FormBorderStyle = 'FixedSingle'; $form.MaximizeBox = $false; $form.BackColor = C $T.bg; $form.ForeColor = C $T.tx
$form.Font = New-Object System.Drawing.Font($font, 10)
$ico = Join-Path $StickRoot 'hari-apps.ico'; if (Test-Path -LiteralPath $ico) { try { $form.Icon = New-Object System.Drawing.Icon($ico) } catch { } }
[void]$form.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'Instance,NonPublic').SetValue($form, $true, $null)

# soft grid + haze, always on (Hari Signature rule)
$form.Add_Paint({
    param($s, $e)
    $g = $e.Graphics; $w = $form.ClientSize.Width; $h = $form.ClientSize.Height
    $grid = [System.Drawing.Color]::FromArgb(22, (C $T.a))
    $pen = New-Object System.Drawing.Pen($grid)
    for ($x = -1; $x -lt $w; $x += 26) { $g.DrawLine($pen, $x, 0, $x, $h) }
    for ($y = -1; $y -lt $h; $y += 26) { $g.DrawLine($pen, 0, $y, $w, $y) }
    $pen.Dispose()
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath; $path.AddEllipse([int]($w * 0.3), -[int]($h * 0.45), [int]($w * 1.0), [int]($h * 0.8))
    $br = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
    $br.CenterColor = [System.Drawing.Color]::FromArgb(70, 75, 93, 170); $br.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 75, 93, 170))
    $g.FillPath($br, $path); $br.Dispose(); $path.Dispose()
})

function New-Label($text, $x, $y, $w, $h, $size, $bold, $color) {
    $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.Left = $x; $l.Top = $y; $l.Width = $w; $l.Height = $h
    $st = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    $l.Font = New-Object System.Drawing.Font($font, $size, $st); $l.ForeColor = C $color; $l.BackColor = [System.Drawing.Color]::Transparent
    $form.Controls.Add($l); $l
}
function New-Card($y, $h) {
    $p = New-Object System.Windows.Forms.Panel; $p.Left = 20; $p.Top = $y; $p.Width = 520; $p.Height = $h; $p.BackColor = C $T.sf
    $p.Add_Paint({ param($s, $e) $pen = New-Object System.Drawing.Pen((C $T.bd)); $e.Graphics.DrawRectangle($pen, 0, 0, $s.Width - 1, $s.Height - 1); $pen.Dispose() })
    $form.Controls.Add($p); $p
}
function New-CardLabel($card, $text, $x, $y, $w, $h, $size, $bold, $color) {
    $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.Left = $x; $l.Top = $y; $l.Width = $w; $l.Height = $h
    $st = if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }
    $l.Font = New-Object System.Drawing.Font($font, $size, $st); $l.ForeColor = C $color; $l.BackColor = [System.Drawing.Color]::Transparent
    $card.Controls.Add($l); $l
}

[void](New-Label 'Hari Apps' 20 16 520 34 20 $true $T.tx)
[void](New-Label 'Install or update everything from this stick. No internet needed.' 20 52 520 22 10 $false $T.mu)

$cards = @{}
$y = 88
foreach ($a in $state.Actions) {
    $card = New-Card $y 96
    $nameL = New-CardLabel $card $a.Name 16 10 300 26 13 $true $T.tx
    $statL = New-CardLabel $card '' 16 38 488 22 10 $false $T.mu
    $verL = New-CardLabel $card '' 16 62 488 22 9 $false $T.mu
    $chk = $null
    if ($a.Id -eq 'hariai') {
        $chk = New-Object System.Windows.Forms.CheckBox; $chk.Text = 'Also install HariAI'; $chk.Left = 330; $chk.Top = 12; $chk.Width = 180; $chk.Height = 24
        $chk.ForeColor = C $T.tx; $chk.BackColor = [System.Drawing.Color]::Transparent; $chk.Checked = $false; $card.Controls.Add($chk)
    }
    $cards[$a.Id] = @{ Stat = $statL; Ver = $verL; Check = $chk }
    $y += 106
}
$giftL = New-Label '' 20 $y 520 40 9 $false $T.mu; $y += 44
$netL = New-Label '' 20 $y 520 22 9 $false $T.mu; $y += 28
$msgL = New-Label '' 20 $y 520 44 10 $true $T.tx

function Update-Cards {
    foreach ($a in $state.Actions) {
        $c = $cards[$a.Id]
        $c.Stat.Text = $a.Message
        $col = switch ($a.Status) { 'UpToDate' { $T.up } 'NewerInstalled' { $T.up } 'NoBuild' { $T.mu } default { $T.a } }
        $c.Stat.ForeColor = C $col
        $inst = if ($a.Installed) { "installed $($a.InstalledVersion)" } else { 'not installed' }
        $offer = if ($a.OfferVersion) { "offer $($a.OfferVersion) from $($a.Source)" } else { 'no installer yet' }
        $c.Ver.Text = "$inst   |   $offer"
        if ($c.Check) { $c.Check.Enabled = ($a.Status -in 'Install', 'Update') }
    }
    $giftL.Text = $(if ($state.OldGift.Found) { "Old Hari's Gift found on this PC. PC Manager moves your things over by itself the first time it opens. Nothing is deleted without asking." } else { '' })
}
Update-Cards

$btn = New-Object System.Windows.Forms.Button; $btn.Text = 'Install'; $btn.Width = 140; $btn.Height = 36; $btn.Left = 270; $btn.Top = 470
$btn.FlatStyle = 'Flat'; $btn.FlatAppearance.BorderSize = 0; $btn.BackColor = C $T.a; $btn.ForeColor = C $T.on
$btn.Font = New-Object System.Drawing.Font($font, 10, [System.Drawing.FontStyle]::Bold)
$close = New-Object System.Windows.Forms.Button; $close.Text = 'Close'; $close.Width = 110; $close.Height = 36; $close.Left = 430; $close.Top = 470
$close.FlatStyle = 'Flat'; $close.FlatAppearance.BorderColor = C $T.bd; $close.BackColor = C $T.sf; $close.ForeColor = C $T.tx
$form.Controls.Add($btn); $form.Controls.Add($close); $form.AcceptButton = $btn; $form.CancelButton = $close
$close.Add_Click({ $form.Close() })

$script:Installing = $false
function Update-Button {
    $any = $false
    foreach ($a in $state.Actions) {
        $on = ($a.Id -eq 'pc-manager') -or ($cards[$a.Id].Check -and $cards[$a.Id].Check.Checked)
        if ($on -and $a.Status -in 'Install', 'Update') { $any = $true }
    }
    $btn.Enabled = ($any -and -not $script:Installing)   # never re-enabled while an install is running
    $pc = @($state.Actions | Where-Object { $_.Id -eq 'pc-manager' })[0]
    $btn.Text = $(if ($pc -and $pc.Status -eq 'Update') { 'Update' } else { 'Install' })
    if (-not $any) { $msgL.Text = 'Everything selected is already up to date.'; $msgL.ForeColor = C $T.up } else { $msgL.Text = ''; }
}
foreach ($k in $cards.Keys) { if ($cards[$k].Check) { $cards[$k].Check.Add_CheckedChanged({ Update-Button }) } }
Update-Button

$btn.Add_Click({
    if ($script:Installing) { return }   # a second click (or Enter) while running does nothing
    $script:Installing = $true
    $btn.Enabled = $false; $close.Enabled = $false
    $msgL.ForeColor = C $T.tx
    $sel = @($state.Actions | Where-Object { $_.Id -eq 'pc-manager' -or ($cards[$_.Id].Check -and $cards[$_.Id].Check.Checked) } | ForEach-Object { $_.Id })
    $say = { param($t) $msgL.Text = $t; [System.Windows.Forms.Application]::DoEvents() }
    Write-HariLog ('--- GUI install, selected: ' + ($sel -join ', '))
    $results = Invoke-InstallPlan -Actions $state.Actions -Manifest $manifest -StickRoot $StickRoot -Select $sel -DryRun:$optDry -AllowUnsigned:$AllowUnsigned `
        -Pump { [System.Windows.Forms.Application]::DoEvents() } -Say $say
    $bad = @($results | Where-Object { $_.Result -in 'REFUSED', 'FAILED' })
    if ($bad.Count) {
        $msgL.ForeColor = C $T.dn
        $msgL.Text = ($bad | ForEach-Object { "$($_.Name): $($_.Result). $($_.Detail)" }) -join "`n"
    } else {
        $done = @($results | Where-Object { $_.Result -eq 'installed' })
        $msgL.ForeColor = C $T.up
        $post = @()
        if ($done.Count -and -not $optDry) {
            $msgL.Text = 'Finishing up. If Windows asks, say Yes so PC Manager can turn on its sensors.'; [System.Windows.Forms.Application]::DoEvents()
            $post = @(Invoke-LauncherPost $results { [System.Windows.Forms.Application]::DoEvents() })
        }
        $msgL.Text = $(if ($done.Count) { 'Done. ' + (($done | ForEach-Object { $_.Name }) -join ' and ') + ' installed. You can close this window.' + $(if ($post.Count) { "`n" + ($post -join '; ') } else { '' }) } else { $(if ($optDry) { 'Dry run finished. Nothing was installed.' } else { 'Nothing needed installing.' }) })
    }
    $script:state = Get-HariAppsState -StickRoot $StickRoot -Entries $entries -Online:$false
    $script:Installing = $false
    Update-Cards; $close.Enabled = $true; $close.Text = 'Close'
})

# optional online check, after the window is up; never blocks the offline flow
$form.Add_Shown({
    if ($script:Installing) { return }
    if ($Offline) { $netL.Text = 'Offline mode: using what is on this stick.'; return }
    $netL.Text = 'Checking online for newer versions...'; [System.Windows.Forms.Application]::DoEvents()
    $on = Get-HariAppsState -StickRoot $StickRoot -Entries $entries -Online
    $reach = @($on.Actions | Where-Object { $_.OnlineVersion }).Count -gt 0
    if ($reach) {
        $script:state = $on; $netL.Text = 'Online check done.'; Update-Cards; Update-Button
    } else { $netL.Text = 'No internet or no newer release found: using what is on this stick.' }
})

[void]$form.ShowDialog()
Write-HariLog 'launcher closed'
