# Built by Hari - MIT License
# Builds the Hari Apps USB stick. ADDITIVE ONLY: creates <Target>\Hari Apps\ and these files at the root: "New PC - Click me.cmd" (any PC, the one-click setup),
# one "Click me - <Name>'s PC.cmd" per profile that has "oneClick": true (only runs on that PC), and "INSTALL-WITH-AI.md".
# The launcher folder is copied whole (Launcher.ps1, HariApps.Core.ps1, HariApps.OneClick.ps1, OneClick-Window.ps1, Center-DesktopIcons.ps1) plus legacy\
# (the old-app inventory and the pinned elevated cleanup script, whose SHA-256 goes into manifest.json).
# It never deletes, renames or edits anything else on the stick.
#   scripts\make-usb.ps1 -Target D:\ -DryRun     show the planned tree, write nothing
#   scripts\make-usb.ps1 -Target D:\             write it
param(
    [Parameter(Mandatory)][string]$Target,
    [switch]$DryRun,
    # Where the built installers and guides are. No machine-specific defaults: pass them, or leave one out to skip it.
    [string]$PcmDist = '',
    [string[]]$HariAiDist = @(),
    [string]$PcmGuides = '',
    [string]$HariAiGuides = '',
    [string]$IconFile = '',
    [string[]]$Profile = @(),   # path(s) of a profile JSON {name, computerName, oneClick?}: one root "Click me - <Name>'s PC.cmd" per profile with oneClick true (else "Install for <Name>.cmd"), only for that PC
    [switch]$IncludePortable,
    [switch]$IncludeHariBuild,   # also keep a copy of HariAI-Hari-Setup-<ver>.exe (Hari's own flavour) in "Hari Apps\Hari's own build\" ; NOT for a friend's stick. The launcher, manifest.json and SHA256SUMS never mention it.
    [switch]$AllowUnsigned,   # development only: allow a build without a verified .sig (the launcher will still refuse it)
    [int]$HeadroomMB = 50
)
$ErrorActionPreference = 'Stop'
$usbDir = Split-Path -Parent $PSScriptRoot
. (Join-Path $usbDir 'launcher\HariApps.Core.ps1')

$rootCmdName = 'New PC - Click me.cmd'
$folderName = 'Hari Apps'
$targetRoot = [IO.Path]::GetFullPath($Target)
if (-not (Test-Path -LiteralPath $targetRoot)) { throw "Target $targetRoot does not exist" }
$home_ = Join-Path $targetRoot $folderName

# ---- what goes in: newest Setup per app ----
function Find-Build([string[]]$Dirs, [string]$Pattern) {
    $best = $null
    foreach ($d in $Dirs) {
        if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }
        foreach ($f in Get-ChildItem -LiteralPath $d -File -Filter '*.exe' -ErrorAction SilentlyContinue) {
            $m = [regex]::Match($f.Name, $Pattern)
            if (-not $m.Success) { continue }
            $v = $m.Groups[1].Value
            if (-not (ConvertTo-HariVersion $v)) { continue }
            if (-not $best -or (Compare-HariVersion $v $best.Version) -eq 1) { $best = [pscustomobject]@{ File = $f; Version = $v; Dir = $d } }
        }
    }
    $best
}
$apps = @(
    @{ id = 'pc-manager'; name = 'PC Manager'; uninstallName = 'PC Manager'; exe = 'PC Manager.exe'; repo = 'builtby-hariAI/PC-Manager'
       build = (Find-Build @($PcmDist) '^PC-Manager-Setup-(.+)\.exe$'); optional = $false; signature = $null }
    @{ id = 'hariai'; name = 'HariAI'; uninstallName = 'HariAI'; exe = 'HariAI.exe'; repo = 'builtby-hariAI/HariAI'
       build = (Find-Build $HariAiDist '^HariAI-Setup-(\d.*)\.exe$'); optional = $true; signature = $null }   # the friend build; HariAI-Hari-Setup-* never matches
)
$hariBuild = $null
$hariFolder = "Hari's own build"   # its own folder, away from Windows\ : nothing the launcher reads lives there
if ($IncludeHariBuild) { $hariBuild = Find-Build $HariAiDist '^HariAI-Hari-Setup-(\d.*)\.exe$' }

# ---- plan: list of (source, relative destination) ----
$copies = New-Object System.Collections.ArrayList
function Add-Copy($src, $rel) { [void]$copies.Add([pscustomobject]@{ Src = $src; Rel = $rel; Size = (Get-Item -LiteralPath $src).Length }) }
foreach ($a in $apps) {
    $b = $a.build
    if (-not $b) { continue }
    Add-Copy $b.File.FullName ('Windows\' + $b.File.Name)
    foreach ($extra in 'latest.yml', 'beta.yml') {
        # only a manifest that belongs to this app's version; its .sig travels with it (the signature is over the manifest bytes)
        $p = Join-Path $b.Dir $extra
        if ((Test-Path -LiteralPath $p) -and ((Get-Content -LiteralPath $p -Raw) -match [regex]::Escape($b.File.Name))) {
            Add-Copy $p ('Windows\' + $a.id + '-' + $extra)
            if (Test-Path -LiteralPath "$p.sig") {
                Add-Copy "$p.sig" ('Windows\' + $a.id + '-' + $extra + '.sig')
                if (-not $a.signature -and (Test-HariManifestSignature $p "$p.sig")) { $a.signature = @{ manifest = 'Windows/' + $a.id + '-' + $extra; sig = 'Windows/' + $a.id + '-' + $extra + '.sig' } }
                elseif (-not (Test-HariManifestSignature $p "$p.sig")) { Write-Warning "$extra.sig does not verify with the Hari public key; not listing it as signed" }
            }
        }
    }
    if ($IncludePortable) {
        foreach ($pt in Get-ChildItem -LiteralPath $b.Dir -File -Filter '*-portable.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match [regex]::Escape($b.Version) }) { Add-Copy $pt.FullName ('Windows\' + $pt.Name) }
    }
}
if ($hariBuild) { Add-Copy $hariBuild.File.FullName ($hariFolder + '\' + $hariBuild.File.Name) }
foreach ($f in Get-ChildItem -LiteralPath (Join-Path $usbDir 'launcher') -File -Filter '*.ps1') { Add-Copy $f.FullName ('Launcher\' + $f.Name) }
# the old-app inventory and the pinned elevated script (the launcher runs the script only if its SHA-256 matches manifest.json, and only from a private copy)
$legacySrc = Join-Path $usbDir 'legacy'
$legacyManifest = $null
foreach ($lf in 'harisgift-inventory.json', 'Remove-HarisGift-Elevated.ps1') {
    $lp = Join-Path $legacySrc $lf
    if (-not (Test-Path -LiteralPath $lp)) { throw "legacy\$lf is missing from the package" }
    Add-Copy $lp ('Launcher\legacy\' + $lf)
}
$legacyManifest = [ordered]@{ file = 'Launcher/legacy/Remove-HarisGift-Elevated.ps1'; sha256 = (Get-FileSha256 (Join-Path $legacySrc 'Remove-HarisGift-Elevated.ps1')) }
if ($IconFile -and (Test-Path -LiteralPath $IconFile)) { Add-Copy $IconFile 'hari-apps.ico' }

# ---- guides: Markdown -> Hari Signature HTML ----
$css = @'
:root{color-scheme:light;--bg:#eef1fb;--sf:#fff;--bd:#c9d1ee;--tx:#141a3a;--mu:#565f8a;--a:#4257b3}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#181c3c;--sf:#20254b;--bd:#363d70;--tx:#eceefb;--mu:#a5aace;--a:#86b4e8}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background-color:var(--bg);color:var(--tx);font:16px/1.6 "Segoe UI",system-ui,-apple-system,sans-serif;background-attachment:fixed;
background-size:26px 26px,26px 26px,auto,auto;background-position:-1px -1px,-1px -1px,0 0,0 0;
background-image:linear-gradient(color-mix(in srgb,var(--a) 6%,transparent) 1px,transparent 1px),linear-gradient(90deg,color-mix(in srgb,var(--a) 6%,transparent) 1px,transparent 1px),
radial-gradient(120% 70% at 85% -10%,color-mix(in srgb,#4b5daa 34%,transparent),transparent 62%),radial-gradient(90% 60% at 0% 105%,color-mix(in srgb,var(--a) 26%,transparent),transparent 62%)}
main{max-width:720px;margin:0 auto;padding:28px 16px 48px}
article{background:var(--sf);border:1px solid var(--bd);border-radius:10px;padding:20px 24px}
h1{font-size:26px;margin:0 0 8px;letter-spacing:-.01em}h2{font-size:19px;margin:22px 0 6px}h3{font-size:16px;margin:16px 0 4px}
a{color:var(--a)}code,pre{background:color-mix(in srgb,var(--a) 10%,var(--sf));border-radius:6px}code{padding:1px 5px}pre{padding:10px 12px;overflow:auto}
.nav{font-size:13px;color:var(--mu);margin-bottom:10px}footer{color:var(--mu);font-size:12px;margin-top:14px}
ul.guides{list-style:none;padding:0;margin:0}ul.guides li{padding:6px 0;border-bottom:1px solid var(--bd)}
'@
function ConvertTo-Html2([string]$s) {
    $s = [System.Net.WebUtility]::HtmlEncode($s)
    $s = [regex]::Replace($s, '`([^`]+)`', '<code>$1</code>')
    $s = [regex]::Replace($s, '\*\*([^*]+)\*\*', '<strong>$1</strong>')
    $s = [regex]::Replace($s, '\[([^\]]+)\]\(([^)\s]+)\)', { param($m) $u = $m.Groups[2].Value; if ($u -match '^[^:]+\.md(#.*)?$') { $u = $u -replace '\.md', '.html' }; '<a href="' + $u + '">' + $m.Groups[1].Value + '</a>' })
    $s
}
function ConvertFrom-GuideMarkdown([string]$Md) {
    $o = New-Object System.Text.StringBuilder; $list = ''; $fence = $false; $para = New-Object System.Collections.ArrayList
    $flush = { if ($para.Count) { [void]$o.AppendLine('<p>' + (ConvertTo-Html2 ($para -join ' ')) + '</p>'); $para.Clear() } }
    foreach ($ln in ($Md -split "\r?\n")) {
        if ($ln -match '^```') { & $flush; if ($list) { [void]$o.AppendLine("</$list>"); $list = '' }
            if ($fence) { [void]$o.AppendLine('</pre>') } else { [void]$o.AppendLine('<pre>') }; $fence = -not $fence; continue }
        if ($fence) { [void]$o.AppendLine([System.Net.WebUtility]::HtmlEncode($ln)); continue }
        if ($ln -match '^\s*<!--.*-->\s*$') { continue }
        if ($ln -match '^\s*$') { & $flush; if ($list) { [void]$o.AppendLine("</$list>"); $list = '' }; continue }
        if ($ln -match '^(#{1,3})\s+(.*)$') { & $flush; if ($list) { [void]$o.AppendLine("</$list>"); $list = '' }
            $n = $Matches[1].Length; [void]$o.AppendLine("<h$n>" + (ConvertTo-Html2 $Matches[2]) + "</h$n>"); continue }
        if ($ln -match '^\s*(?:(\d+)\.|[-*])\s+(.*)$') {
            & $flush; $want = $(if ($Matches[1]) { 'ol' } else { 'ul' })
            if ($list -ne $want) { if ($list) { [void]$o.AppendLine("</$list>") }; [void]$o.AppendLine("<$want>"); $list = $want }
            [void]$o.AppendLine('<li>' + (ConvertTo-Html2 $Matches[2]) + '</li>'); continue }
        [void]$para.Add($ln)
    }
    & $flush; if ($list) { [void]$o.AppendLine("</$list>") }; if ($fence) { [void]$o.AppendLine('</pre>') }
    $o.ToString()
}
function New-GuidePage([string]$Title, [string]$Body, [string]$Back) {
    $t = [System.Net.WebUtility]::HtmlEncode($Title)
    "<!doctype html>`n<!-- Built by Hari - MIT License -->`n<html lang=`"en`"><head><meta charset=`"utf-8`"><meta name=`"viewport`" content=`"width=device-width,initial-scale=1`"><title>$t</title><style>$css</style></head><body><main>`n" +
    "<div class=`"nav`"><a href=`"$Back`">Hari Apps guides</a></div><article>`n$Body</article><footer>Built by Hari - MIT License</footer></main></body></html>`n"
}
$guideFiles = New-Object System.Collections.ArrayList   # @{ Rel; Html }
$index = New-Object System.Text.StringBuilder
[void]$index.AppendLine('<h1>Hari Apps guides</h1><p>Plain-English help. Works offline.</p>')
foreach ($g in @(@{ name = 'PC Manager'; dir = $PcmGuides; sub = 'PC-Manager' }, @{ name = 'HariAI'; dir = $HariAiGuides; sub = 'HariAI' })) {
    if (-not $g.dir -or -not (Test-Path -LiteralPath $g.dir)) { continue }
    [void]$index.AppendLine('<h2>' + $g.name + '</h2><ul class="guides">')
    foreach ($f in Get-ChildItem -LiteralPath $g.dir -File -Filter '*.md' | Sort-Object { if ($_.Name -eq 'README.md') { '' } else { $_.Name } }) {
        $md = Get-Content -LiteralPath $f.FullName -Raw -Encoding UTF8
        $title = ([regex]::Match($md, '(?m)^#\s+(.+)$')).Groups[1].Value; if (-not $title) { $title = $f.BaseName }
        $htmlName = $f.BaseName + '.html'
        [void]$guideFiles.Add([pscustomobject]@{ Rel = "Guides\$($g.sub)\$htmlName"; Html = (New-GuidePage "$($g.name): $title" (ConvertFrom-GuideMarkdown $md) '../index.html') })
        [void]$index.AppendLine('<li><a href="' + $g.sub + '/' + $htmlName + '">' + [System.Net.WebUtility]::HtmlEncode($title) + '</a></li>')
    }
    [void]$index.AppendLine('</ul>')
}
[void]$guideFiles.Add([pscustomobject]@{ Rel = 'Guides\index.html'; Html = (New-GuidePage 'Hari Apps guides' $index.ToString() '../index.html') })

# ---- small generated files ----
$rootCmd = @'
@echo off
rem Built by Hari - MIT License
rem Double-click: the one-click setup (a small progress window). With arguments (/quiet, /dryrun, /nosensors, /noopen): no window, waits, exit code = result.
if not exist "%~dp0Hari Apps\Launcher\Launcher.ps1" (
  echo Hari Apps folder not found next to this file.
  if "%~1"=="" pause
  exit /b 4
)
if "%~1"=="" (
  start "" "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0Hari Apps\Launcher\Launcher.ps1" -OneClick
  exit /b 0
)
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0Hari Apps\Launcher\Launcher.ps1" -OneClick %*
exit /b %ERRORLEVEL%
'@ -replace "`r?`n", "`r`n"
# the AI-agent instructions at the stick root (same rule as the .cmd: create, or already identical; one of ours is refreshed)
$aiDocName = 'INSTALL-WITH-AI.md'
$aiDocSrc = Join-Path $usbDir $aiDocName
$aiDoc = $null
if (Test-Path -LiteralPath $aiDocSrc) { $aiDoc = ([IO.File]::ReadAllText($aiDocSrc) -replace "`r?`n", "`r`n") }
# ---- per-person setups: one profile file + one root .cmd each (names come from the data files, never from these scripts) ----
$profiles = @()
foreach ($pp in @($Profile | Where-Object { $_ })) {
    if (-not (Test-Path -LiteralPath $pp -PathType Leaf)) { throw "Profile file $pp not found" }
    $j = Get-Content -LiteralPath $pp -Raw -Encoding UTF8 | ConvertFrom-Json
    $pn = ([string]$j.name).Trim(); $pc = ([string]$j.computerName).Trim()
    if ($pn -notmatch '^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,38}$') { throw "Profile ${pp}: name must be 1-39 letters, digits, spaces, dots, dashes or underscores" }
    if ($pc -notmatch '^[A-Za-z0-9-]{1,15}$') { throw "Profile ${pp}: computerName must be 1-15 letters, digits or dashes" }
    $slug = ($pn.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-'); if (-not $slug) { throw "Profile ${pp}: name has no usable letters" }
    $oc = [bool]($j.PSObject.Properties['oneClick'] -and $j.oneClick -eq $true)
    $base = $(if ($oc) { $rootCmd } else { $rootCmd.Replace(' -OneClick', '') })   # without oneClick the old picker window is kept
    $profiles += [pscustomobject]@{ Name = $pn; Computer = $pc; Slug = $slug; File = "$slug.json"; OneClick = $oc
        CmdName = $(if ($oc) { "Click me - $pn's PC.cmd" } else { "Install for $pn.cmd" })
        Json = (ConvertTo-Json -InputObject ([ordered]@{ name = $pn; computerName = $pc; oneClick = $oc }) -Compress)
        Cmd = ($base.Replace('-File "%~dp0Hari Apps\Launcher\Launcher.ps1"', '-File "%~dp0Hari Apps\Launcher\Launcher.ps1" -Profile ' + $slug + '.json') -replace "rem Double-click:", "rem Setup for one person's PC (it stops on any other PC unless /force). Double-click:") }
}
$macReadme = "Built by Hari - MIT License`r`n`r`nMac builds (.dmg) will be copied here from the Mac mini later.`r`nFor now use the Windows installer on a Windows PC, or download the Mac app from the GitHub Releases page.`r`n"
$hariReadme = "Hari's personal build. Not for installing on this PC.`r`n"
$desktopIni = "[.ShellClassInfo]`r`nIconResource=hari-apps.ico,0`r`nInfoTip=Hari Apps: install and update`r`n"

$manifestApps = @()
$sumLines = @()
foreach ($a in $apps) {
    $b = $a.build; $entry = [ordered]@{ id = $a.id; name = $a.name; uninstallName = $a.uninstallName; exe = $a.exe; repo = $a.repo; optional = $a.optional; minWindows = '10.0' }
    if ($b) {
        $sha = Get-FileSha256 $b.File.FullName
        $entry.version = $b.Version; $entry.file = 'Windows/' + $b.File.Name; $entry.sha256 = $sha; $entry.size = $b.File.Length
        $sumLines += ('{0}  {1}' -f $sha, $b.File.Name)
        if ($a.signature) { $entry.signature = [ordered]@{ manifest = $a.signature.manifest; sig = $a.signature.sig; publicKey = $script:HariUpdatePublicKey } }
        elseif (-not $AllowUnsigned) { throw "$($a.name) $($b.Version) has no verified update signature (beta.yml.sig / latest.yml.sig). Sign the release first, or pass -AllowUnsigned for a development stick." }
    } else { $entry.version = $null; $entry.file = $null; $entry.sha256 = $null; $entry.size = 0 }
    $manifestApps += [pscustomobject]$entry
}
$manifestJson = ([ordered]@{ schema = 1; generated = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); apps = $manifestApps; legacy = $legacyManifest } | ConvertTo-Json -Depth 5)
# Hari's own build is a private keepsake: it must never be listed where the launcher (or an AI agent) could read it as an installer.
if ($manifestJson -match "Hari-Setup|own build" -or ($sumLines -join "`n") -match "Hari-Setup|own build") { throw "Hari's own build leaked into manifest.json or SHA256SUMS; refusing to write the stick" }

# ---- space check ----
$need = ($copies | Measure-Object Size -Sum).Sum + ($guideFiles | ForEach-Object { $_.Html.Length } | Measure-Object -Sum).Sum + ($HeadroomMB * 1MB)
$drive = New-Object IO.DriveInfo ([IO.Path]::GetPathRoot($targetRoot))
$free = $drive.AvailableFreeSpace
'Target {0}  ({1}, {2})  free {3:N0} MB, need about {4:N0} MB' -f $targetRoot, $drive.DriveFormat, $drive.VolumeLabel, ($free / 1MB), ($need / 1MB)
if ($drive.DriveFormat -match 'FAT32') { foreach ($c in $copies) { if ($c.Size -ge 4GB) { throw "$($c.Rel) is over 4 GB and FAT32 cannot hold it" } } }
if ($need -gt $free) { throw ('Not enough free space: need {0:N0} MB, have {1:N0} MB' -f ($need / 1MB), ($free / 1MB)) }

# root cmd must be new, or already identical (never overwrite something of Hari's)
$rootCmdPath = Join-Path $targetRoot $rootCmdName
$rootCmdState = 'create'
if (Test-Path -LiteralPath $rootCmdPath) {
    if ((Get-Content -LiteralPath $rootCmdPath -Raw) -eq $rootCmd) { $rootCmdState = 'already there (identical)' }
    elseif ((Get-Content -LiteralPath $rootCmdPath -Raw) -match 'Hari Apps\\Launcher\\Launcher\.ps1') { $rootCmdState = 'refresh (an older copy of ours)' }
    else { throw "$rootCmdPath already exists with different content; refusing to overwrite it" }
}

foreach ($pf in $profiles) {
    $pf | Add-Member -NotePropertyName Path -NotePropertyValue (Join-Path $targetRoot $pf.CmdName)
    $pf | Add-Member -NotePropertyName State -NotePropertyValue 'create'
    if (Test-Path -LiteralPath $pf.Path) {
        $cur = Get-Content -LiteralPath $pf.Path -Raw
        if ($cur -eq $pf.Cmd) { $pf.State = 'already there (identical)' }
        elseif ($cur -match 'Hari Apps\\Launcher\\Launcher\.ps1') { $pf.State = 'refresh (an older copy of ours)' }
        else { throw "$($pf.Path) already exists with different content; refusing to overwrite it" }
    }
}
$aiDocPath = Join-Path $targetRoot $aiDocName
$aiDocState = 'skip (INSTALL-WITH-AI.md not found in the package)'
if ($aiDoc) {
    $aiDocState = 'create'
    if (Test-Path -LiteralPath $aiDocPath) {
        $cur = [IO.File]::ReadAllText($aiDocPath)
        if ($cur -eq $aiDoc) { $aiDocState = 'already there (identical)' }
        elseif ($cur -match 'hari-apps-install-with-ai') { $aiDocState = 'refresh (an older copy of ours)' }
        else { throw "$aiDocPath already exists and is not ours; refusing to overwrite it" }
    }
}

# ---- show the tree ----
''
'Planned tree (additive only; nothing existing is touched):'
"  $rootCmdName   [$rootCmdState]"
"  $aiDocName   [$aiDocState]"
foreach ($pf in $profiles) { "  $($pf.CmdName)   [$($pf.State)]  (only for PC $($pf.Computer))" }
"  $folderName\"
$all = @($copies | ForEach-Object { $_.Rel }) + @($guideFiles | ForEach-Object { $_.Rel }) + 'manifest.json', 'Windows\SHA256SUMS.txt', 'Mac\README.txt', 'desktop.ini'
if ($hariBuild) { $all += ($hariFolder + '\README.txt') }
foreach ($pf in $profiles) { $all += ('profiles\' + $pf.File) }
$all | Sort-Object | ForEach-Object { '    ' + $_ }
foreach ($stale in 'Install Hari Apps.cmd') { if (Test-Path -LiteralPath (Join-Path $targetRoot $stale)) { "  (note) an older '$stale' is still on this stick; this script never deletes anything, so remove it by hand to leave just the Click me files" } }
if ($IncludeHariBuild -and -not $hariBuild) { '  (note) -IncludeHariBuild given but no HariAI-Hari-Setup-<ver>.exe found' }
elseif ($hariBuild) { "  (note) Hari's own HariAI build $($hariBuild.File.Name) is kept in $folderName\$hariFolder\ with a README (the launcher, manifest and SHA256SUMS never mention it)" }
elseif (@($HariAiDist | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | ForEach-Object { Get-ChildItem -LiteralPath $_ -File -Filter 'HariAI-Hari-Setup-*.exe' -ErrorAction SilentlyContinue }).Count) { '  (note) HariAI-Hari-Setup-* found and left OFF the stick (pass -IncludeHariBuild to copy it)' }
foreach ($a in $apps) { if (-not $a.build) { "  (note) no $($a.name) installer found yet: it is listed as 'not on this stick yet'" } }
if ($DryRun) { ''; 'DRY RUN: nothing was written.'; return }

# ---- write (only inside "Hari Apps", plus the one root cmd) ----
function Save-Text([string]$Path, [string]$Text) {
    $dir = Split-Path -Parent $Path; if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding($false)))
}
New-Item -ItemType Directory -Path $home_ -Force | Out-Null
foreach ($c in $copies) {
    $dst = Join-Path $home_ $c.Rel; $dir = Split-Path -Parent $dst
    if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
    Copy-Item -LiteralPath $c.Src -Destination $dst -Force
    if ((Get-FileSha256 $c.Src) -ne (Get-FileSha256 $dst)) { throw "Copy verification failed for $($c.Rel)" }
}
foreach ($g in $guideFiles) { Save-Text (Join-Path $home_ $g.Rel) $g.Html }
New-Item -ItemType Directory -Path (Join-Path $home_ 'Windows'), (Join-Path $home_ 'Mac'), (Join-Path $home_ 'Guides') -Force | Out-Null
Save-Text (Join-Path $home_ 'manifest.json') $manifestJson
Save-Text (Join-Path $home_ 'Windows\SHA256SUMS.txt') (($sumLines -join "`r`n") + "`r`n")
Save-Text (Join-Path $home_ 'Mac\README.txt') $macReadme
if ($hariBuild) { Save-Text (Join-Path $home_ ($hariFolder + '\README.txt')) $hariReadme }
foreach ($pf in $profiles) { Save-Text (Join-Path $home_ ('profiles\' + $pf.File)) $pf.Json; if ($pf.State -ne 'already there (identical)') { Save-Text $pf.Path $pf.Cmd } }
if (Test-Path -LiteralPath (Join-Path $home_ 'hari-apps.ico')) {
    Save-Text (Join-Path $home_ 'desktop.ini') $desktopIni
    try { & attrib.exe +s +h (Join-Path $home_ 'desktop.ini') | Out-Null; & attrib.exe +s $home_ | Out-Null } catch { }
}
if ($rootCmdState -ne 'already there (identical)') { Save-Text $rootCmdPath $rootCmd }
if ($aiDoc -and $aiDocState -ne 'already there (identical)') { Save-Text $aiDocPath $aiDoc }
''
"Written to $home_ . Double-click '$rootCmdName' at the root of the stick."
