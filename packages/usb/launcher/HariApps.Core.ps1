# Built by Hari - MIT License
# Core logic of the Hari Apps USB launcher. PowerShell 5.1 compatible, no admin needed.
# Pure functions with injectable providers (registry, folders, network, installer runner) so tests use fakes.
# Nothing here autostarts, downloads silently, or downgrades an app.

Set-StrictMode -Version 2
$script:HariCoreDir = $PSScriptRoot
$script:LogPath = Join-Path $env:LOCALAPPDATA 'HariApps\usb-install.log'

function Set-HariLogPath([string]$Path) { $script:LogPath = $Path }
$script:HariLogSink = $null   # the one-click window shows each log line live through this

function Write-HariLog([string]$Message) {
    try {
        $dir = Split-Path -Parent $script:LogPath
        if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
        Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8
        if ($script:HariLogSink) { try { & $script:HariLogSink $line } catch { } }
    } catch { }   # logging must never break an install
}

# ---------- versions (semver with pre-release; 0.2.0-beta.1 < 0.2.0) ----------
# Digit strings are compared as text: a 30-digit version number is just a number, never an exception (no [int] casts).
function ConvertTo-HariNumText([string]$Digits) { $d = $Digits.TrimStart('0'); if ($d) { $d } else { '0' } }
function Compare-HariNumText([string]$A, [string]$B) {
    $a = ConvertTo-HariNumText $A; $b = ConvertTo-HariNumText $B
    if ($a.Length -ne $b.Length) { return $(if ($a.Length -lt $b.Length) { -1 } else { 1 }) }
    $c = [string]::CompareOrdinal($a, $b)
    if ($c -lt 0) { return -1 } elseif ($c -gt 0) { return 1 } else { return 0 }
}
function ConvertTo-HariVersion([string]$Text) {
    if (-not $Text) { return $null }
    $m = [regex]::Match($Text.Trim(), '^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.\d+)?(?:-([0-9A-Za-z.\-]+))?(?:\+.*)?$')
    if (-not $m.Success) { return $null }
    $n = { param($g) if ($g.Success) { ConvertTo-HariNumText $g.Value } else { '0' } }
    $pre = @()
    if ($m.Groups[4].Success) { $pre = $m.Groups[4].Value.Split('.') }
    [pscustomobject]@{ Major = (& $n $m.Groups[1]); Minor = (& $n $m.Groups[2]); Patch = (& $n $m.Groups[3]); Pre = $pre }
}

# returns -1, 0, 1 (A older, same, newer than B); $null if either is unparseable
function Compare-HariVersion([string]$A, [string]$B) {
    $x = ConvertTo-HariVersion $A; $y = ConvertTo-HariVersion $B
    if (-not $x -or -not $y) { return $null }
    foreach ($k in 'Major', 'Minor', 'Patch') {
        $c = Compare-HariNumText $x.$k $y.$k
        if ($c -ne 0) { return $c }
    }
    $px = @($x.Pre); $py = @($y.Pre)
    if ($px.Count -eq 0 -and $py.Count -eq 0) { return 0 }
    if ($px.Count -eq 0) { return 1 }      # release beats pre-release
    if ($py.Count -eq 0) { return -1 }
    for ($i = 0; $i -lt [Math]::Max($px.Count, $py.Count); $i++) {
        if ($i -ge $px.Count) { return -1 }
        if ($i -ge $py.Count) { return 1 }
        $a = $px[$i]; $b = $py[$i]
        $an = $a -match '^\d+$'; $bn = $b -match '^\d+$'
        if ($an -and $bn) { $c = Compare-HariNumText $a $b; if ($c -ne 0) { return $c } }
        elseif ($an) { return -1 }
        elseif ($bn) { return 1 }
        else { $c = [string]::CompareOrdinal($a, $b); if ($c -ne 0) { return $(if ($c -lt 0) { -1 } else { 1 }) } }
    }
    return 0
}

# ---------- text safety: nothing from manifest.json (or an error) is printed raw ----------
# Strips control characters, newlines, tabs and bidi/format characters, collapses spaces and caps the length.
function ConvertTo-HariSafeText([string]$Text, [int]$Max = 80) {
    if ($null -eq $Text) { return '' }
    $s = [regex]::Replace($Text, '[\p{C}\u2028\u2029]+', ' ')
    $s = ([regex]::Replace($s, '\s{2,}', ' ')).Trim()
    if ($s.Length -gt $Max) { $s = $s.Substring(0, $Max) + '...' }
    $s
}
function Get-HariProp($Obj, [string]$Name) { if ($null -ne $Obj -and $Obj.PSObject.Properties[$Name] -and $null -ne $Obj.$Name) { [string]$Obj.$Name } else { '' } }

# ---------- who counts as "our" app ----------
# Hardcoded on purpose, like the repositories below: manifest.json on the stick is unsigned, so it must never decide what
# "installed" means. electron-builder's per-user installer writes its uninstall key under HKCU, named after a GUID that is the
# v5 UUID of the appId, with Publisher = the package author. A display name alone is NOT enough: Huawei's "PC Manager" has the
# same name, and any program can write a key called "HariAI".
$script:HariAppIdentity = @{
    'pc-manager' = @{ Name = 'PC Manager'; Exe = 'PC Manager.exe'; AppId = 'com.builtbyhari.pcmanager'; Publisher = 'Built by Hari'; Guid = 'f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193' }
    'hariai'     = @{ Name = 'HariAI';     Exe = 'HariAI.exe';     AppId = 'com.builtbyhari.hariai';     Publisher = 'Built by Hari'; Guid = '9537b5d6-c4e0-51b8-8bc3-48879930aeb8' }
}
function Get-HariIdentity($App) {
    $id = if ($App -is [string]) { $App } else { Get-HariProp $App 'id' }
    if ($id -and $script:HariAppIdentity.ContainsKey($id)) { return $script:HariAppIdentity[$id] }
    return $null
}
# electron-builder: uninstall key = UUID v5 (SHA-1) of the appId in the electron-builder namespace.
function ConvertTo-HariAppGuid([string]$AppId) {
    $nsb = ([guid]'50e065bc-3134-11e6-9bab-38c9862bdaf3').ToByteArray()
    [Array]::Reverse($nsb, 0, 4); [Array]::Reverse($nsb, 4, 2); [Array]::Reverse($nsb, 6, 2)   # to network byte order
    $sha = [System.Security.Cryptography.SHA1]::Create()
    try { $h = $sha.ComputeHash([byte[]]($nsb + [Text.Encoding]::UTF8.GetBytes($AppId))) } finally { $sha.Dispose() }
    $b = New-Object byte[] 16; [Array]::Copy($h, $b, 16)
    $b[6] = ($b[6] -band 0x0f) -bor 0x50; $b[8] = ($b[8] -band 0x3f) -bor 0x80
    [Array]::Reverse($b, 0, 4); [Array]::Reverse($b, 4, 2); [Array]::Reverse($b, 6, 2)
    (New-Object System.Guid (, $b)).ToString()
}

# ---------- installed-app detection ----------
# Default provider: per-user (HKCU) and machine uninstall keys. Returns objects with Key, Hive, DisplayName, DisplayVersion, Publisher, InstallLocation, UninstallString, DisplayIcon.
function Get-UninstallEntries {
    $roots = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
               'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
               'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall')
    foreach ($r in $roots) {
        if (-not (Test-Path -LiteralPath $r)) { continue }
        foreach ($k in Get-ChildItem -LiteralPath $r -ErrorAction SilentlyContinue) {
            try {
                $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction Stop
                if ($p.PSObject.Properties['DisplayName']) {
                    [pscustomobject]@{
                        Key = $k.PSChildName; Hive = $(if ($r -like 'HKCU*') { 'user' } else { 'machine' })
                        DisplayName = [string]$p.DisplayName
                        DisplayVersion = (Get-HariProp $p 'DisplayVersion')
                        Publisher = (Get-HariProp $p 'Publisher')
                        InstallLocation = (Get-HariProp $p 'InstallLocation')
                        UninstallString = (Get-HariProp $p 'UninstallString')
                        DisplayIcon = (Get-HariProp $p 'DisplayIcon')
                    }
                }
            } catch { }
        }
    }
}

function Get-FileVersionText([string]$ExePath) {
    try { if ($ExePath -and (Test-Path -LiteralPath $ExePath)) { return ([System.Diagnostics.FileVersionInfo]::GetVersionInfo($ExePath)).ProductVersion } } catch { }
    return ''
}

# electron-builder writes no InstallLocation for a per-user install, so the folder comes from the uninstaller or the icon path.
function Resolve-HariInstallDir($Entry) {
    $loc = Get-HariProp $Entry 'InstallLocation'
    if ($loc) { return $loc.Trim('"') }
    $cands = @()
    $u = (Get-HariProp $Entry 'UninstallString').Trim()
    if ($u) { $m = [regex]::Match($u, '^"([^"]+)"'); if (-not $m.Success) { $m = [regex]::Match($u, '^(.+?\.exe)', 'IgnoreCase') }; if ($m.Success) { $cands += $m.Groups[1].Value } }
    $ic = (Get-HariProp $Entry 'DisplayIcon').Trim()
    if ($ic) { $cands += ($ic -replace '^"?([^"]+?)"?(,-?\d+)?$', '$1') }
    foreach ($c in $cands) { try { if ([IO.Path]::IsPathRooted($c)) { return (Split-Path -Parent $c) } } catch { } }
    return ''
}

# Finds one app by ITS OWN per-user uninstall key (HKCU, key name = the appId's GUID) AND publisher AND display name.
# -Entries: injectable provider (scriptblock returning uninstall entries). Version: the uninstall DisplayVersion; when that
# is missing or unparseable the product version of the app exe is tried. VersionKnown says whether a usable version was found.
function Get-InstalledApp {
    param([Parameter(Mandatory)][string]$DisplayName, [string]$ExeName, [Parameter(Mandatory)][string]$UninstallKey, [string]$Publisher = '',
          [scriptblock]$Entries = { Get-UninstallEntries })
    $none = [pscustomobject]@{ Installed = $false; Version = ''; VersionKnown = $false; Location = ''; Exe = ''; Hive = '' }
    $want = $UninstallKey.Trim('{', '}')
    # electron-builder registers "<Product> <version>" (e.g. "PC Manager 0.2.0-beta.2"), so accept the bare name or the name
    # followed by a version. Not a prefix match: "PC Manager Pro" or "PC Manager Helper" must not count.
    $vRe = '^' + [regex]::Escape($DisplayName) + ' v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$'
    $hit = @(& $Entries | ForEach-Object { $_ }) | Where-Object {
        $_ -and (Get-HariProp $_ 'Hive') -eq 'user' -and (Get-HariProp $_ 'Key').Trim('{', '}') -ieq $want -and
        ((Get-HariProp $_ 'DisplayName') -eq $DisplayName -or (Get-HariProp $_ 'DisplayName') -match $vRe) -and
        (-not $Publisher -or (Get-HariProp $_ 'Publisher') -eq $Publisher) } | Select-Object -First 1
    if (-not $hit) { return $none }
    $loc = Resolve-HariInstallDir $hit
    $exe = ''
    if ($loc -and $ExeName) { $exe = Join-Path $loc $ExeName }
    $ver = Get-HariProp $hit 'DisplayVersion'
    $known = [bool](ConvertTo-HariVersion $ver)
    if (-not $known -and $exe) { $fv = Get-FileVersionText $exe; if (ConvertTo-HariVersion $fv) { $ver = $fv; $known = $true } }
    [pscustomobject]@{ Installed = $true; Version = [string]$ver; VersionKnown = $known; Location = $loc; Exe = $exe; Hive = (Get-HariProp $hit 'Hive') }
}

# Same lookup, but the identity (name, key, publisher, exe) comes from the hardcoded table, never from manifest.json.
function Find-HariApp($App, [scriptblock]$Entries = { Get-UninstallEntries }) {
    $idn = Get-HariIdentity $App
    if (-not $idn) { return [pscustomobject]@{ Installed = $false; Version = ''; VersionKnown = $false; Location = ''; Exe = ''; Hive = '' } }
    Get-InstalledApp -DisplayName $idn.Name -ExeName $idn.Exe -UninstallKey $idn.Guid -Publisher $idn.Publisher -Entries $Entries
}
# Old "Hari's Gift" (read-only look). Roots are injectable for tests.
function Get-OldHarisGift {
    param([string]$UserHome = $env:USERPROFILE, [string]$ProgramFiles = $env:ProgramFiles, [string[]]$ExtraDirs = @(),
          [scriptblock]$Entries = { Get-UninstallEntries })
    $found = @()
    foreach ($d in 'HarisGift', 'PCManager') {
        $p = Join-Path $ProgramFiles $d
        if ($ProgramFiles -and (Test-Path -LiteralPath $p -PathType Container)) { $found += $p }
    }
    $sh = Join-Path (Join-Path $UserHome 'Developer') 'Start Here\app'
    if ($UserHome -and (Test-Path -LiteralPath $sh -PathType Container)) { $found += $sh }
    foreach ($e in $ExtraDirs) { if (Test-Path -LiteralPath $e -PathType Container) { $found += $e } }
    foreach ($u in @(& $Entries)) { if ($u -and (Get-HariProp $u 'DisplayName') -match "^Hari'?s Gift") { $found += ('uninstall entry: ' + $u.DisplayName) } }
    [pscustomobject]@{ Found = ($found.Count -gt 0); Where = $found }
}

# ---------- stick contents ----------
function Read-StickManifest([string]$StickRoot) {
    $mp = Join-Path $StickRoot 'manifest.json'
    if (-not (Test-Path -LiteralPath $mp)) { throw "manifest.json not found in $StickRoot" }
    $m = Get-Content -LiteralPath $mp -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $m.apps) { throw 'manifest.json has no apps' }
    # manifest.json is NOT signed: whatever it says is printed to people and agents, so strip control characters and cap the length now.
    foreach ($app in @($m.apps)) {
        foreach ($k in 'id', 'name', 'version') { if ($app.PSObject.Properties[$k] -and $null -ne $app.$k) { $app.$k = ConvertTo-HariSafeText ([string]$app.$k) 40 } }
    }
    $m
}

function Get-FileSha256([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($Path)
    try { ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '').ToLowerInvariant() }
    finally { $fs.Dispose(); $sha.Dispose() }
}

# Verifies a file against an expected sha256. Also cross-checks SHA256SUMS when it lists the file (-SumsPath: where that
# list is, default next to the file; -Leaf: the name to look for, default the file's own name; the staged copy lives elsewhere).
function Test-InstallerHash {
    param([Parameter(Mandatory)][string]$Path, [string]$ExpectedSha256 = '', [string]$SumsPath = '', [string]$Leaf = '')
    if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Ok = $false; Reason = 'file missing'; Actual = '' } }
    if (-not $ExpectedSha256) { return [pscustomobject]@{ Ok = $false; Reason = 'the manifest has no sha256 for this installer'; Actual = '' } }
    $actual = Get-FileSha256 $Path
    if ($actual -ne $ExpectedSha256.Trim().ToLowerInvariant()) {
        return [pscustomobject]@{ Ok = $false; Reason = 'sha256 does not match the manifest'; Actual = $actual }
    }
    if (-not $SumsPath) { $SumsPath = Join-Path (Split-Path -Parent $Path) 'SHA256SUMS.txt' }
    if (-not $Leaf) { $Leaf = Split-Path -Leaf $Path }
    if (Test-Path -LiteralPath $SumsPath) {
        foreach ($ln in Get-Content -LiteralPath $SumsPath -Encoding UTF8) {
            $m = [regex]::Match($ln, '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$')
            if ($m.Success -and $m.Groups[2].Value -eq $Leaf -and $m.Groups[1].Value.ToLowerInvariant() -ne $actual) {
                return [pscustomobject]@{ Ok = $false; Reason = 'sha256 does not match SHA256SUMS'; Actual = $actual }
            }
        }
    }
    [pscustomobject]@{ Ok = $true; Reason = ''; Actual = $actual }
}
# ---------- the decision: what to offer per app ----------
# Status: Install | Update | UpToDate | NewerInstalled | NoBuild | (with Source stick|online)
function Get-AppAction {
    param([Parameter(Mandatory)]$App, $Installed, [string]$OnlineVersion = '', [string]$StickRoot)
    $stickVer = ''
    $hasFile = $false
    if ($App.PSObject.Properties['file'] -and $App.file -and $App.version) {
        $hasFile = $StickRoot -and (Test-Path -LiteralPath (Join-Path $StickRoot $App.file))
        if ($hasFile) { $stickVer = [string]$App.version }
    }
    $best = $stickVer; $source = 'stick'
    if ($OnlineVersion) {
        $c = if ($best) { Compare-HariVersion $OnlineVersion $best } else { 1 }
        if ($c -eq 1) { $best = $OnlineVersion; $source = 'online' }
    }
    $r = [ordered]@{ Id = $App.id; Name = $App.name; InstalledVersion = $Installed.Version; Installed = [bool]$Installed.Installed
                     StickVersion = $stickVer; OnlineVersion = $OnlineVersion; OfferVersion = $best; Source = $source; Status = ''; Message = ''; VersionUnknown = $false }
    if (-not $best) {
        $r.Status = 'NoBuild'; $r.Source = ''
        $r.Message = 'No installer on this stick yet'
    } elseif (-not $Installed.Installed) {
        $r.Status = 'Install'; $r.Message = "Install $best"
    } else {
        $c = Compare-HariVersion $best $Installed.Version
        # Unreadable version: we only get here for the entry that matched OUR app's own uninstall key + publisher (never a
        # look-alike by name), so it is replaced, but loudly: VersionUnknown is carried into the output.
        if ($null -eq $c) { $r.Status = 'Update'; $r.VersionUnknown = $true; $r.Message = "Update to $best (the installed version could not be read; it is our own app's entry)" }
        elseif ($c -gt 0) { $r.Status = 'Update'; $r.Message = "Update $($Installed.Version) to $best" }
        elseif ($c -eq 0) { $r.Status = 'UpToDate'; $r.Message = "Up to date ($($Installed.Version))" }
        else { $r.Status = 'NewerInstalled'; $r.Message = "Newer already installed ($($Installed.Version)), nothing to do" }
    }
    [pscustomobject]$r
}

# ---------- the only repositories this launcher will ever install from ----------
# Hardcoded on purpose: manifest.json on the stick is NOT signed, so a repo name taken from it could point the
# launcher at an attacker's repository. Unknown app ids have no online source at all.
$script:HariRepos = @{ 'pc-manager' = 'builtby-hariAI/PC-Manager'; 'hariai' = 'builtby-hariAI/HariAI' }
function Get-HariRepo($App) {
    if ($App -and $App.PSObject.Properties['id'] -and $script:HariRepos.ContainsKey([string]$App.id)) { return $script:HariRepos[[string]$App.id] }
    return $null
}

# ---------- optional online check (never required) ----------
# Fetcher: scriptblock($url) -> parsed JSON (injectable). Default uses a short timeout and swallows every error.
function Get-OnlineLatest {
    param([Parameter(Mandatory)][string]$Repo, [scriptblock]$Fetcher)
    if (-not $Fetcher) {
        $Fetcher = {
            param($url)
            try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
            Invoke-RestMethod -Uri $url -TimeoutSec 4 -UseBasicParsing -Headers @{ 'User-Agent' = 'HariApps-USB'; 'Accept' = 'application/vnd.github+json' }
        }
    }
    try {
        # Windows PowerShell 5.1's Invoke-RestMethod emits a JSON array as ONE object; ForEach-Object unrolls it so each
        # release is filtered on its own (otherwise -not $array.draft is $false and every release is dropped).
        $rels = @(& $Fetcher "https://api.github.com/repos/$Repo/releases?per_page=5" | ForEach-Object { $_ }) | Where-Object { $_ -and -not $_.draft }
        $best = $null
        foreach ($r in $rels) {
            $v = ([string]$r.tag_name).TrimStart('v')
            if (-not (ConvertTo-HariVersion $v)) { continue }
            if (-not $best -or (Compare-HariVersion $v $best.Version) -eq 1) {
                $asset = @($r.assets) | Where-Object { $_.name -match 'Setup.*\.exe$' } | Select-Object -First 1
                $yml = @($r.assets) | Where-Object { $_.name -match '^(latest|beta)\.yml$' } | Select-Object -First 1
                $sig = if ($yml) { @($r.assets) | Where-Object { $_.name -eq ($yml.name + '.sig') } | Select-Object -First 1 } else { $null }
                $best = [pscustomobject]@{ Version = $v; Url = $(if ($asset) { $asset.browser_download_url } else { '' }); Name = $(if ($asset) { $asset.name } else { '' });
                                          YmlUrl = $(if ($yml) { $yml.browser_download_url } else { '' }); YmlName = $(if ($yml) { $yml.name } else { '' });
                                          SigUrl = $(if ($sig) { $sig.browser_download_url } else { '' }); Page = $r.html_url }
            }
        }
        return $best
    } catch { return $null }
}

# ---------- run an installer ----------
# Default runner: NSIS silent (/S /currentuser). Per-user, upgrades in place and keeps settings. No admin needed.
# /currentuser is required: electron-builder's assisted (oneClick:false) installer crashes in System.dll
# (0xC0000005) when run with /S alone while it probes for an all-users install.
function Invoke-HariInstaller {
    param([Parameter(Mandatory)][string]$Path, [scriptblock]$Runner, [scriptblock]$Pump = { })
    if ($Runner) { return (& $Runner $Path) }
    $p = Start-Process -FilePath $Path -ArgumentList '/S', '/currentuser' -WorkingDirectory (Split-Path -Parent $Path) -PassThru   # runs the private copy, never from the stick folder
    while (-not $p.HasExited) { & $Pump; Start-Sleep -Milliseconds 200 }
    return $p.ExitCode
}

# The identity/channel/expiry a SIGNED manifest must carry (written by scripts/sign-update.js), so a signature made
# for another app or channel, or an old one, cannot be replayed here. Returns $null when fine, else the reason.
function Test-HariSignedBinding([string]$Text, [string]$AppId, [string]$Channel, [switch]$RequireFresh) {
    $app = [regex]::Match($Text, "(?m)^hariAppId:[ `t]*['""]?([^ `t'""`r`n]+)").Groups[1].Value
    if (-not $app) { return 'the signed manifest does not name an app' }
    if ($app -ne $AppId) { return "the signed manifest is for a different app ($app)" }
    if ($Channel) {
        $ch = [regex]::Match($Text, "(?m)^hariChannel:[ `t]*['""]?([^ `t'""`r`n]+)").Groups[1].Value
        if ($ch -ne $Channel) { return "the signed manifest is for the '$ch' channel, not '$Channel'" }
    }
    if ($RequireFresh) {
        $e = [regex]::Match($Text, "(?m)^hariExpires:[ `t]*['""]?([^ `t'""`r`n]+)").Groups[1].Value
        $when = [datetime]::MinValue
        if (-not $e -or -not [datetime]::TryParse($e, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal -bor [Globalization.DateTimeStyles]::AssumeUniversal, [ref]$when)) { return 'the signed manifest has no valid expiry' }
        if ($when -lt [datetime]::UtcNow) { return 'the signed manifest has expired' }
    }
    return $null
}

# Downloads an online installer and refuses it unless the release manifest carries a valid Ed25519 signature (the SAME
# check as stick builds), is bound to this app + channel, names this version, is not expired, and lists the installer's
# sha512. -Repo is the hardcoded repository (never taken from the stick); the signed hariAppId must equal it.
function Get-OnlineInstaller {
    param([Parameter(Mandatory)]$Latest, [Parameter(Mandatory)][string]$Repo, [string]$TempDir = '', [scriptblock]$Downloader,
          [string]$PublicKey = $script:HariUpdatePublicKey)
    if (-not $Latest.Url -or -not $Latest.YmlUrl) { throw 'The online release has no Setup file or manifest' }
    if (-not $Latest.SigUrl) { throw 'The online release has no signature file (.sig), refusing it' }
    foreach ($u in $Latest.Url, $Latest.YmlUrl, $Latest.SigUrl) { if ($u -notmatch '^https://github[.]com/') { throw 'Only github.com downloads are allowed' } }
    if (-not $TempDir) { $TempDir = New-HariRunDir }   # a fresh current-user-only folder, never a shared fixed one
    if (-not (Test-Path -LiteralPath $TempDir)) { New-Item -ItemType Directory -Path $TempDir -Force | Out-Null }
    if (-not $Downloader) { $Downloader = { param($u, $f) Invoke-WebRequest -Uri $u -OutFile $f -UseBasicParsing -TimeoutSec 600 } }
    $exe = Join-Path $TempDir $Latest.Name; $yml = Join-Path $TempDir ($Latest.Name + '.yml'); $sigf = $yml + '.sig'
    # 1. the manifest and its signature first: nothing else is downloaded unless they verify
    & $Downloader $Latest.YmlUrl $yml
    & $Downloader $Latest.SigUrl $sigf
    # one read of the manifest bytes: they are verified AND parsed from the same buffer (no second read to swap)
    $vm = Read-HariVerifiedManifest $yml $sigf $PublicKey
    if (-not $vm.Ok) { throw 'The online release signature does not verify with the Hari public key, refusing it' }
    $txt = $vm.Text
    $ver = [regex]::Match($txt, "(?m)^version:[ `t]*['""]?([^ `t'""`r`n]+)").Groups[1].Value
    if ($ver -ne $Latest.Version) { throw "The signed version ($ver) differs from the offered version ($($Latest.Version)), refusing it" }
    $chan = $(if ($Latest.PSObject.Properties['YmlName'] -and $Latest.YmlName -like 'beta*') { 'beta' } else { 'stable' })
    $why = Test-HariSignedBinding -Text $txt -AppId $Repo -Channel $chan -RequireFresh
    if ($why) { throw "$why, refusing it" }
    # 2. only now the installer, which must be the one the signed manifest lists
    & $Downloader $Latest.Url $exe
    $sha = [System.Security.Cryptography.SHA512]::Create(); $fs = [System.IO.File]::OpenRead($exe)
    try { $got = [Convert]::ToBase64String($sha.ComputeHash($fs)) } finally { $fs.Dispose(); $sha.Dispose() }
    if ($txt -notmatch [regex]::Escape($got)) { Remove-Item -LiteralPath $exe -Force -ErrorAction SilentlyContinue; throw 'Downloaded installer is not the one in the signed manifest (sha512), refusing it' }
    $exe
}

# ---------- private per-run folder: installers are verified and run from HERE, never from the stick ----------
# Hashing a file on the stick and then running the stick copy leaves a gap (the stick can be changed in between, a DLL beside
# the installer can be side-loaded, a UNC path raises an Internet-zone prompt). So each run copies the installer into a fresh
# folder only this user can open, verifies the COPY (sha256 + sha512 in the signed manifest), runs the copy and deletes it.
function Get-HariTempBase { Join-Path $env:LOCALAPPDATA 'Temp\HariApps' }

function New-HariRunDir([string]$TempRoot = '') {
    if (-not $TempRoot) { $TempRoot = Get-HariTempBase }
    $d = Join-Path $TempRoot ([guid]::NewGuid().ToString('N'))
    try {
        $acl = New-Object System.Security.AccessControl.DirectorySecurity
        $acl.SetAccessRuleProtection($true, $false)   # no inherited entries
        $me = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
        $acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($me, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow')))
        [void][System.IO.Directory]::CreateDirectory($d, $acl)   # created with the restricted ACL in one step
    } catch {
        Write-HariLog "could not restrict the run folder ACL ($($_.Exception.Message)); using the user's own Temp folder as is"
        New-Item -ItemType Directory -Path $d -Force | Out-Null
    }
    $d
}

# Only ever deletes a folder named like one of ours (32 hex characters).
function Remove-HariRunDir([string]$Dir) {
    if (-not $Dir) { return }
    if ([IO.Path]::GetFileName($Dir.TrimEnd('\', '/')) -notmatch '^[0-9a-f]{32}$') { return }
    for ($i = 0; $i -lt 5; $i++) {
        try { if (Test-Path -LiteralPath $Dir) { Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction Stop }; return }
        catch { Start-Sleep -Milliseconds 300 }
    }
    Write-HariLog "could not delete the temporary folder $Dir"
}

# A path from manifest.json must stay inside the stick folder.
function Resolve-HariStickPath([string]$StickRoot, [string]$Relative) {
    if (-not $Relative) { return $null }
    try {
        $root = [IO.Path]::GetFullPath($StickRoot).TrimEnd('\', '/') + '\'
        $full = [IO.Path]::GetFullPath((Join-Path $StickRoot $Relative))
        if ($full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { return $full }
    } catch { }
    return $null
}

# Copies one stick installer into -RunDir and verifies THAT COPY: sha256 against the manifest (and SHA256SUMS on the stick),
# then the Ed25519-signed manifest with the copy's sha512. Returns Ok, Reason, Path (the copy to run), Sha256.
# -NoCopy verifies in place (a dry run runs nothing). -AfterCopy is a test hook called with the copy's path.
function Initialize-HariStagedInstaller {
    param([Parameter(Mandatory)][string]$StickRoot, [Parameter(Mandatory)]$App, [string]$RunDir = '', [switch]$AllowUnsigned, [switch]$NoCopy, [scriptblock]$AfterCopy)
    $name = ConvertTo-HariSafeText (Get-HariProp $App 'name') 40
    $r = [pscustomobject]@{ Ok = $false; Reason = ''; Path = ''; Sha256 = '' }
    $src = Resolve-HariStickPath $StickRoot (Get-HariProp $App 'file')
    if (-not $src) { $r.Reason = 'the installer path is not inside the stick folder'; Write-HariLog "${name}: REFUSED, $($r.Reason)"; return $r }
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { $r.Reason = 'file missing'; Write-HariLog "${name}: REFUSED, $($r.Reason)"; return $r }
    $path = $src
    if (-not $NoCopy) {
        if (-not $RunDir) { throw 'Initialize-HariStagedInstaller needs -RunDir' }
        $path = Join-Path $RunDir ([IO.Path]::GetFileName($src))
        try { [IO.File]::Copy($src, $path, $false) }
        catch { $r.Reason = "could not copy the installer to the private run folder ($($_.Exception.Message))"; Write-HariLog "${name}: REFUSED, $($r.Reason)"; return $r }
        if ($AfterCopy) { & $AfterCopy $path }
    }
    $sums = Join-Path (Split-Path -Parent $src) 'SHA256SUMS.txt'
    $h = Test-InstallerHash -Path $path -ExpectedSha256 (Get-HariProp $App 'sha256') -SumsPath $sums -Leaf ([IO.Path]::GetFileName($src))
    if (-not $h.Ok) { $r.Reason = $h.Reason; Write-HariLog "${name}: REFUSED, $($h.Reason)"; return $r }
    Write-HariLog "${name}: sha256 verified on the $(if ($NoCopy) { 'stick file' } else { 'private copy' }) ($($h.Actual.Substring(0,12))...)"
    if ($AllowUnsigned) { Write-HariLog "${name}: signature check SKIPPED (-AllowUnsigned, development only)" }
    else {
        $sg = Test-SignedRelease -StickRoot $StickRoot -App $App -InstallerPath $path
        if (-not $sg.Ok) { $r.Reason = $sg.Reason; Write-HariLog "${name}: REFUSED, $($sg.Reason)"; return $r }
        Write-HariLog "${name}: update signature verified"
    }
    $r.Ok = $true; $r.Path = $path; $r.Sha256 = $h.Actual
    $r
}

# ---------- one install run at a time ----------
# A named mutex: a second launcher window, a -NoGui run or a re-enabled button can never start a second installer.
function Enter-HariInstallLock([string]$Name = 'LocalHariAppsUsbInstall') {
    $m = New-Object System.Threading.Mutex($false, $Name)
    $got = $false
    try { $got = $m.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $got = $true }
    if ($got) { return $m }
    $m.Dispose(); return $null
}
function Exit-HariInstallLock($Lock) { if ($Lock) { try { $Lock.ReleaseMutex() } catch { }; $Lock.Dispose() } }

# ---------- the plan ----------
# Items: array of Get-AppAction results the user selected. Returns step results; -DryRun runs nothing.
# Public entry: takes the single-instance lock for a real run (a dry run changes nothing, so it needs none), then runs the plan.
# -Staged: id -> path of an installer copy the caller already verified (the quiet run does that for all apps before anything runs).
function Invoke-InstallPlan {
    param([Parameter(Mandatory)]$Actions, [Parameter(Mandatory)]$Manifest, [Parameter(Mandatory)][string]$StickRoot,
          [string[]]$Select = @(), [switch]$DryRun, [switch]$AllowUnsigned, [scriptblock]$Runner, [scriptblock]$Pump = { },
          [scriptblock]$OnlineGetter, [scriptblock]$AfterInstall, [scriptblock]$Say = { param($t) }, [string]$LockName = 'LocalHariAppsUsbInstall',
          [hashtable]$Staged = @{}, [string]$TempRoot = '')
    $lock = $null
    if (-not $DryRun) {
        $lock = Enter-HariInstallLock -Name $LockName
        if (-not $lock) {
            Write-HariLog 'install refused: another install run is already in progress'
            return @($Actions | ForEach-Object { [pscustomobject]@{ Id = $_.Id; Name = $_.Name; Status = $_.Status; Result = 'REFUSED'; ExitCode = $null; Detail = 'Another install is already running. Wait for it to finish.' } })
        }
    }
    try {
        $p = @{} + $PSBoundParameters; [void]$p.Remove('LockName')
        return @(Invoke-InstallPlanCore @p)
    } finally { Exit-HariInstallLock $lock }
}

function Invoke-InstallPlanCore {
    param([Parameter(Mandatory)]$Actions, [Parameter(Mandatory)]$Manifest, [Parameter(Mandatory)][string]$StickRoot,
          [string[]]$Select = @(), [switch]$DryRun, [switch]$AllowUnsigned, [scriptblock]$Runner, [scriptblock]$Pump = { },
          [scriptblock]$OnlineGetter, [scriptblock]$AfterInstall, [scriptblock]$Say = { param($t) },
          [hashtable]$Staged = @{}, [string]$TempRoot = '')
    $results = @()
    $runDir = ''
    try {
        foreach ($a in @($Actions)) {
            $res = [ordered]@{ Id = $a.Id; Name = $a.Name; Status = $a.Status; Result = ''; ExitCode = $null; Detail = '' }
            if ($Select -notcontains $a.Id) { $res.Result = 'skipped (not selected)'; $results += [pscustomobject]$res; continue }
            if ($a.Status -notin 'Install', 'Update') { $res.Result = "nothing to do ($($a.Status))"; $results += [pscustomobject]$res; continue }
            $app = @($Manifest.apps | Where-Object { $_.id -eq $a.Id })[0]
            $path = ''
            if ($a.Source -eq 'stick') {
                if ($Staged.ContainsKey($a.Id)) { $path = [string]$Staged[$a.Id] }   # already copied and verified by the caller
                else {
                    if (-not $DryRun -and -not $runDir) { $runDir = New-HariRunDir -TempRoot $TempRoot }
                    $stg = Initialize-HariStagedInstaller -StickRoot $StickRoot -App $app -RunDir $runDir -AllowUnsigned:$AllowUnsigned -NoCopy:$DryRun
                    if (-not $stg.Ok) {
                        $res.Result = 'REFUSED'; $res.Detail = $stg.Reason
                        & $Say "$($a.Name): refused, $($stg.Reason)"
                        $results += [pscustomobject]$res; continue
                    }
                    $path = $stg.Path
                }
            } else {
                if ($DryRun) { $path = '(would download ' + $a.OnlineVersion + ' from GitHub and verify sha512)' }
                else {
                    try {
                        $repo = Get-HariRepo $app
                        if (-not $repo) { throw 'No known online source for this app' }
                        $latest = if ($OnlineGetter) { & $OnlineGetter $app } else { Get-OnlineLatest -Repo $repo }
                        if (-not $runDir) { $runDir = New-HariRunDir -TempRoot $TempRoot }
                        $path = Get-OnlineInstaller -Latest $latest -Repo $repo -TempDir $runDir
                    }
                    catch { $res.Result = 'REFUSED'; $res.Detail = $_.Exception.Message; Write-HariLog "$($a.Name): online install refused, $($res.Detail)"; $results += [pscustomobject]$res; continue }
                }
            }
            if ($DryRun) {
                $res.Result = 'dry-run'; $res.Detail = "would run: $path /S /currentuser  ($($a.Message), source $($a.Source))"
                Write-HariLog "$($a.Name): DRY RUN, $($res.Detail)"; & $Say "$($a.Name): dry run, nothing installed"
                $results += [pscustomobject]$res; continue
            }
            Write-HariLog "$($a.Name): running installer ($($a.Message), source $($a.Source))"; & $Say "Installing $($a.Name) $($a.OfferVersion)..."
            try { $code = Invoke-HariInstaller -Path $path -Runner $Runner -Pump $Pump } catch { $code = -1; $res.Detail = $_.Exception.Message }
            $res.ExitCode = $code
            if ($code -eq 0) {
                $res.Result = 'installed'; Write-HariLog "$($a.Name): installer finished (exit 0)"
                if ($AfterInstall) { try { & $AfterInstall $a } catch { Write-HariLog "$($a.Name): after-install step failed, $($_.Exception.Message)" } }
            } else { $res.Result = 'FAILED'; Write-HariLog "$($a.Name): installer failed (exit $code) $($res.Detail)" }
            $results += [pscustomobject]$res
        }
    } finally { Remove-HariRunDir $runDir }   # the private installer copies are deleted whatever happened
    $results
}
# ---------- one call that reads everything (used by the GUI, -DryRun and tests) ----------
function Get-HariAppsState {
    param([Parameter(Mandatory)][string]$StickRoot, [scriptblock]$Entries = { Get-UninstallEntries }, [switch]$Online,
          [scriptblock]$Fetcher, [string]$UserHome = $env:USERPROFILE, [string]$ProgramFiles = $env:ProgramFiles)
    $m = Read-StickManifest $StickRoot
    $acts = @()
    foreach ($app in $m.apps) {
        $inst = Find-HariApp $app $Entries
        $ov = ''
        $repo = Get-HariRepo $app
        if ($Online -and $repo) { $o = Get-OnlineLatest -Repo $repo -Fetcher $Fetcher; if ($o) { $ov = $o.Version } }
        $acts += Get-AppAction -App $app -Installed $inst -OnlineVersion $ov -StickRoot $StickRoot
    }
    [pscustomobject]@{
        Manifest = $m; Actions = $acts
        OldGift = (Get-OldHarisGift -UserHome $UserHome -ProgramFiles $ProgramFiles -Entries $Entries)
    }
}


# ---------- signed update manifest (Ed25519, same scheme as hari-app-kit packages/updater) ----------
# PowerShell 5.1 has no Ed25519, so a small verify-only implementation (RFC 8032, BigInteger) is compiled on first use.
$script:HariUpdatePublicKey = 'Y/rJhgXZYdwZXlD61wkPaMfRUDy1VGqJLb4DP7NfGF4='
if (-not ('HariEd25519' -as [type])) {
Add-Type -TypeDefinition @'
using System; using System.Numerics; using System.Security.Cryptography;
public static class HariEd25519 {
  static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;
  static readonly BigInteger L = BigInteger.Pow(2, 252) + BigInteger.Parse("27742317777372353535851937790883648493");
  static BigInteger Mod(BigInteger a) { BigInteger r = a % P; return r.Sign < 0 ? r + P : r; }
  static BigInteger Inv(BigInteger a) { return BigInteger.ModPow(Mod(a), P - 2, P); }
  static readonly BigInteger D = Mod(-121665 * Inv(121666));
  static readonly BigInteger I = BigInteger.ModPow(2, (P - 1) / 4, P);
  static BigInteger FromLE(byte[] b) { byte[] t = new byte[b.Length + 1]; Array.Copy(b, t, b.Length); return new BigInteger(t); }
  static BigInteger[] Add(BigInteger[] a, BigInteger[] b) {
    BigInteger A = Mod((a[1] - a[0]) * (b[1] - b[0])), B = Mod((a[1] + a[0]) * (b[1] + b[0]));
    BigInteger C = Mod(2 * a[3] * b[3] * D), Dd = Mod(2 * a[2] * b[2]);
    BigInteger E = B - A, F = Dd - C, G = Dd + C, H = B + A;
    return new BigInteger[] { Mod(E * F), Mod(G * H), Mod(F * G), Mod(E * H) };
  }
  static BigInteger[] Mul(BigInteger s, BigInteger[] pt) {
    BigInteger[] q = new BigInteger[] { 0, 1, 1, 0 };
    while (s > 0) { if (!s.IsEven) q = Add(q, pt); pt = Add(pt, pt); s >>= 1; }
    return q;
  }
  static BigInteger[] Decode(byte[] s) {
    if (s.Length != 32) return null;
    byte[] yb = (byte[])s.Clone(); int sign = (yb[31] >> 7) & 1; yb[31] &= 0x7f;
    BigInteger y = FromLE(yb); if (y >= P) return null;
    BigInteger x2 = Mod((y * y - 1) * Inv(D * y * y + 1));
    BigInteger x = BigInteger.ModPow(x2, (P + 3) / 8, P);
    if (Mod(x * x - x2) != 0) x = Mod(x * I);
    if (Mod(x * x - x2) != 0) return null;
    if (x.IsZero && sign == 1) return null;
    if ((x.IsEven ? 0 : 1) != sign) x = P - x;
    return new BigInteger[] { x, y, 1, Mod(x * y) };
  }
  public static bool Verify(byte[] pub, byte[] msg, byte[] sig) {
    try {
      if (pub == null || sig == null || sig.Length != 64) return false;
      BigInteger[] A = Decode(pub); byte[] rb = new byte[32]; Array.Copy(sig, rb, 32); BigInteger[] R = Decode(rb);
      if (A == null || R == null) return false;
      byte[] sb = new byte[32]; Array.Copy(sig, 32, sb, 0, 32); BigInteger s = FromLE(sb); if (s >= L) return false;
      byte[] buf = new byte[64 + msg.Length]; Array.Copy(sig, buf, 32); Array.Copy(pub, 0, buf, 32, 32); Array.Copy(msg, 0, buf, 64, msg.Length);
      BigInteger h = FromLE(SHA512.Create().ComputeHash(buf)) % L;
      BigInteger[] By = Decode(new byte[] { 0x58,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66,0x66 });
      BigInteger[] lhs = Mul(s, By); BigInteger[] rhs = Add(R, Mul(h, A));
      return Mod(lhs[0] * rhs[2] - rhs[0] * lhs[2]) == 0 && Mod(lhs[1] * rhs[2] - rhs[1] * lhs[2]) == 0;
    } catch { return false; }
  }
}
'@ -ReferencedAssemblies System.Numerics
}

# Reads the manifest bytes ONCE, verifies the Ed25519 signature over exactly those bytes and decodes the SAME buffer (UTF-8).
# Whatever is parsed afterwards (version, appId, sha512) therefore comes from the bytes that were verified; there is no
# second read of the file to swap. Never throws. -OnVerified is a test hook that runs between verification and decoding.
function Read-HariVerifiedManifest([string]$ManifestPath, [string]$SigPath, [string]$PublicKey = $script:HariUpdatePublicKey, [scriptblock]$OnVerified) {
    $r = [pscustomobject]@{ Ok = $false; Text = ''; Reason = '' }
    try {
        $msg = [IO.File]::ReadAllBytes($ManifestPath)
        $sig = [Convert]::FromBase64String(([IO.File]::ReadAllText($SigPath)).Trim())
        if (-not [HariEd25519]::Verify([Convert]::FromBase64String($PublicKey), $msg, $sig)) { $r.Reason = 'signature does not verify'; return $r }
        if ($OnVerified) { & $OnVerified }
        $text = (New-Object System.Text.UTF8Encoding($false, $true)).GetString($msg)
        if ($text.Length -gt 0 -and $text[0] -eq [char]0xFEFF) { $text = $text.Substring(1) }
        $r.Text = $text; $r.Ok = $true
    } catch { $r.Reason = 'signature or manifest could not be read' }
    $r
}

# True only for a valid signature over exactly these manifest bytes. Never throws.
function Test-HariManifestSignature([string]$ManifestPath, [string]$SigPath, [string]$PublicKey = $script:HariUpdatePublicKey) {
    return (Read-HariVerifiedManifest $ManifestPath $SigPath $PublicKey).Ok
}

# The signed manifest must (1) verify, (2) name this installer, (3) carry this installer's sha512, (4) be the offered version.
# -InstallerPath: the file whose sha512 is checked (the private copy that will actually run); default the stick file.
function Test-SignedRelease {
    param([Parameter(Mandatory)][string]$StickRoot, [Parameter(Mandatory)]$App, [string]$InstallerPath = '', [scriptblock]$OnVerified)
    if (-not ($App.PSObject.Properties['signature'] -and $App.signature)) { return [pscustomobject]@{ Ok = $false; Reason = 'no update signature on the stick' } }
    $mf = Resolve-HariStickPath $StickRoot ([string]$App.signature.manifest); $sf = Resolve-HariStickPath $StickRoot ([string]$App.signature.sig)
    if (-not $mf -or -not $sf) { return [pscustomobject]@{ Ok = $false; Reason = 'signed manifest or signature path is not inside the stick folder' } }
    if (-not (Test-Path -LiteralPath $mf) -or -not (Test-Path -LiteralPath $sf)) { return [pscustomobject]@{ Ok = $false; Reason = 'signed manifest or signature file missing' } }
    $vm = Read-HariVerifiedManifest $mf $sf $script:HariUpdatePublicKey $OnVerified
    if (-not $vm.Ok) { return [pscustomobject]@{ Ok = $false; Reason = 'update signature does not verify with the Hari public key' } }
    $txt = $vm.Text   # parsed from the verified bytes, not from a second read of the file
    $ver = [regex]::Match($txt, '(?m)^version:\s*[''"]?([^\s''"]+)').Groups[1].Value
    if ($ver -ne $App.version) { return [pscustomobject]@{ Ok = $false; Reason = "signed version ($(ConvertTo-HariSafeText $ver 40)) differs from the offered version ($($App.version))" } }
    # bound to THIS app (and a channel): a signature made for another app or channel is refused. No expiry check for a stick (offline).
    $repo = Get-HariRepo $App
    if (-not $repo) { return [pscustomobject]@{ Ok = $false; Reason = 'no known identity for this app' } }
    $why = Test-HariSignedBinding -Text $txt -AppId $repo -Channel ''
    if ($why) { return [pscustomobject]@{ Ok = $false; Reason = (ConvertTo-HariSafeText $why 200) } }
    $inst = $InstallerPath
    if (-not $inst) { $inst = Resolve-HariStickPath $StickRoot ([string]$App.file) }
    if (-not $inst -or -not (Test-Path -LiteralPath $inst)) { return [pscustomobject]@{ Ok = $false; Reason = 'installer file missing' } }
    $sha = [System.Security.Cryptography.SHA512]::Create(); $fs = [IO.File]::OpenRead($inst)
    try { $b64 = [Convert]::ToBase64String($sha.ComputeHash($fs)) } finally { $fs.Dispose(); $sha.Dispose() }
    if ($txt -notmatch [regex]::Escape($b64)) { return [pscustomobject]@{ Ok = $false; Reason = 'installer sha512 is not in the signed manifest' } }
    [pscustomobject]@{ Ok = $true; Reason = '' }
}
# ---------- after the install: sensors, centred desktop icons, open the apps ----------
# Hari's choices. None of these can fail an install: each one reports "on / skipped / failed" (or a note) and carries on.
# Every outside effect is an injectable scriptblock so tests never touch Explorer, UAC or a real app.

# Fast byte search (a 100 MB app.asar must not be scanned from PowerShell).
if (-not ('HariFileSearch' -as [type])) {
Add-Type -TypeDefinition @"
using System; using System.IO;
public static class HariFileSearch {
  public static bool Contains(string path, byte[] needle) {
    try {
      using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite)) {
        byte[] buf = new byte[1 << 20]; int keep = needle.Length - 1; int have = 0;
        while (true) {
          int n = fs.Read(buf, have, buf.Length - have); if (n <= 0) return false; int total = have + n;
          for (int i = 0; i + needle.Length <= total; i++) {
            int j = 0; while (j < needle.Length && buf[i + j] == needle[j]) j++;
            if (j == needle.Length) return true;
          }
          have = Math.Min(keep, total); Array.Copy(buf, total - have, buf, 0, have);
        }
      }
    } catch { return false; }
  }
}
"@
}

# True when the installed PC Manager knows the --setup-sensors switch. An older build would just open its window and wait, so the
# launcher looks first: the Electron app keeps its main-process JavaScript in resources\app.asar, stored uncompressed.
function Test-HariSensorSwitchSupported([string]$Exe) {
    try {
        $asar = Join-Path (Split-Path -Parent $Exe) 'resources\app.asar'
        if (-not (Test-Path -LiteralPath $asar -PathType Leaf)) { return $false }
        return [HariFileSearch]::Contains($asar, [Text.Encoding]::ASCII.GetBytes('setup-sensors'))
    } catch { return $false }
}

# Runs "<PC Manager.exe> --setup-sensors" and waits (default 3 minutes). The app runs its own trusted elevation flow, so the human
# sees ONE Windows approval prompt and clicks Yes; the launcher never elevates and never touches that prompt.
# Exit 0 = on. 1223 (ERROR_CANCELLED) or 2 (older PC Manager builds) = the person said No to Windows. Anything else = failed. Too slow = killed and failed.
function Invoke-HariSensorSetup {
    param([Parameter(Mandatory)][string]$Exe, [int]$TimeoutSec = 180, [scriptblock]$Pump = { }, [switch]$Hidden)   # -Hidden: tests only (a stub console script must not flash a window)
    $sp = @{ FilePath = $Exe; ArgumentList = '--setup-sensors'; WorkingDirectory = (Split-Path -Parent $Exe); PassThru = $true }
    if ($Hidden) { $sp.WindowStyle = 'Hidden' }
    $p = Start-Process @sp
    $null = $p.Handle   # Windows PowerShell 5.1: without a cached handle ExitCode stays empty after the process ends
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    while (-not $p.HasExited) {
        if ($sw.Elapsed.TotalSeconds -ge $TimeoutSec) {
            # kill the whole tree (the app may have started the elevated step), so a late "Yes" on the Windows prompt cannot install anything afterwards
            try { & (Join-Path $env:SystemRoot 'System32\taskkill.exe') /T /F /PID $p.Id *> $null } catch { }
            try { if (-not $p.HasExited) { $p.Kill() } } catch { }
            return [pscustomobject]@{ Outcome = 'timeout'; ExitCode = $null }
        }
        & $Pump; Start-Sleep -Milliseconds 200
    }
    $out = switch ($p.ExitCode) { 0 { 'on' } { $_ -eq 1223 -or $_ -eq 2 } { 'declined' } default { 'failed' } }
    [pscustomobject]@{ Outcome = $out; ExitCode = $p.ExitCode }
}

# Moves the desktop shortcuts to the centre of the primary screen through the desktop's own IFolderView. That needs an STA
# thread and Windows PowerShell runs a script as MTA, so it is a small child process. Returns Ok and Detail. Never throws.
function Invoke-HariDesktopCenter {
    param([string[]]$Names = @('HariAI', 'PC Manager'), [string]$ScriptPath = '', [int]$TimeoutSec = 45)
    $res = [pscustomobject]@{ Ok = $false; Detail = '' }
    try {
        if (-not $ScriptPath) { $ScriptPath = Join-Path $script:HariCoreDir 'Center-DesktopIcons.ps1' }
        if (-not (Test-Path -LiteralPath $ScriptPath)) { $res.Detail = 'Center-DesktopIcons.ps1 is missing'; return $res }
        $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
        $out = [IO.Path]::GetTempFileName()
        try {
            $p = Start-Process -FilePath $ps -ArgumentList '-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$ScriptPath`"", '-Names', "`"$($Names -join ',')`"" -WindowStyle Hidden -PassThru -RedirectStandardOutput $out
            $null = $p.Handle   # Windows PowerShell 5.1: without a cached handle ExitCode stays empty after WaitForExit
            if (-not $p.WaitForExit($TimeoutSec * 1000)) { try { $p.Kill() } catch { }; $res.Detail = 'timed out'; return $res }
            $txt = ((Get-Content -LiteralPath $out -ErrorAction SilentlyContinue) -join ' ')
            if ($p.ExitCode -eq 0) { $res.Ok = $true; $res.Detail = 'centered' } elseif ($p.ExitCode -eq 3) { $res.Detail = 'the desktop shortcuts were not found' } else { $res.Detail = "exit $($p.ExitCode) $txt" }
        } finally { Remove-Item -LiteralPath $out -Force -ErrorAction SilentlyContinue }
    } catch { $res.Detail = $_.Exception.Message }
    $res
}

function Test-HariElevated { try { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) } catch { $false } }

# -InstalledIds: the apps installed in THIS run. Order: sensors (one Windows approval, PC Manager not running yet), centre the
# icons, then open the apps on the tidy desktop. Returns Lines (one per step), Sensors (on|skipped|failed|none), Opened, Centered.
function Invoke-HariPostInstall {
    param([string[]]$InstalledIds = @(), [scriptblock]$Entries = { Get-UninstallEntries }, [switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter,
          [scriptblock]$ExeResolver, [scriptblock]$SupportProbe, [scriptblock]$SensorRunner, [scriptblock]$Opener, [scriptblock]$Centerer,
          [scriptblock]$Pump = { }, [object]$Elevated = $null, [int]$SensorTimeoutSec = 180, [string]$WelcomeName = '', [string]$WelcomeDir = '')
    $lines = New-Object System.Collections.ArrayList
    $r = [pscustomobject]@{ Lines = @(); Sensors = 'none'; Centered = $false; Opened = @() }
    if (-not $InstalledIds -or @($InstalledIds).Count -eq 0) { return $r }
    if ($WelcomeName) { try { Write-HariWelcome -Name $WelcomeName -Dir $WelcomeDir } catch { Write-HariLog "welcome.json not written: $($_.Exception.Message)" } }   # before any app opens
    if ($null -eq $Elevated) { $Elevated = Test-HariElevated }
    if (-not $ExeResolver) { $ExeResolver = { param($id) $f = Find-HariApp $id $Entries; if ($f.Installed -and $f.Exe -and (Test-Path -LiteralPath $f.Exe -PathType Leaf)) { $f.Exe } else { '' } }.GetNewClosure() }
    if (-not $SupportProbe) { $SupportProbe = { param($exe) Test-HariSensorSwitchSupported $exe } }
    if (-not $SensorRunner) { $SensorRunner = { param($exe) Invoke-HariSensorSetup -Exe $exe -TimeoutSec $SensorTimeoutSec -Pump $Pump }.GetNewClosure() }
    if (-not $Opener) { $Opener = { param($exe) [void](Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe)) } }
    if (-not $Centerer) { $Centerer = { param($names) Invoke-HariDesktopCenter -Names $names } }
    $names = @{ 'pc-manager' = 'PC Manager'; 'hariai' = 'HariAI' }

    # 1. sensors: PC Manager only
    if (@($InstalledIds) -contains 'pc-manager') {
        if ($NoSensors) { [void]$lines.Add('sensors: skipped (/nosensors)'); $r.Sensors = 'skipped' }
        else {
            $exe = & $ExeResolver 'pc-manager'
            if (-not $exe) { [void]$lines.Add('sensors: skipped (PC Manager.exe was not found after the install)'); $r.Sensors = 'skipped' }
            elseif (-not (& $SupportProbe $exe)) { [void]$lines.Add('sensors: skipped (this PC Manager version has no --setup-sensors switch)'); $r.Sensors = 'skipped' }
            else {
                try { $s = & $SensorRunner $exe } catch { $s = [pscustomobject]@{ Outcome = 'failed'; ExitCode = $null } }
                switch ($s.Outcome) {
                    'on'       { [void]$lines.Add('sensors: on'); $r.Sensors = 'on' }
                    'declined' { [void]$lines.Add('sensors: skipped (the Windows approval was declined; PC Manager works without it)'); $r.Sensors = 'skipped' }
                    'timeout'  { [void]$lines.Add('sensors: failed (timed out after 3 minutes; the set-up was stopped)'); $r.Sensors = 'failed' }
                    default    { [void]$lines.Add("sensors: failed (exit $($s.ExitCode)); PC Manager works without it"); $r.Sensors = 'failed' }
                }
            }
        }
    }
    # 2. desktop icons
    if ($NoCenter) { [void]$lines.Add('desktop icons: skipped (/nocenter)') }
    else {
        try { $c = & $Centerer @($names['pc-manager'], $names['hariai']) } catch { $c = [pscustomobject]@{ Ok = $false; Detail = $_.Exception.Message } }
        if ($c.Ok) { [void]$lines.Add('desktop icons: centered'); $r.Centered = $true }
        else { [void]$lines.Add("desktop icons: left as they are ($(ConvertTo-HariSafeText ([string]$c.Detail) 120))") }
    }
    # 3. open the apps (normal windows, never elevated)
    if ($NoOpen) { [void]$lines.Add('open: skipped (/noopen)') }
    elseif ($Elevated) { [void]$lines.Add('open: skipped (this launcher is running as administrator; apps are only opened from a normal window)') }
    else {
        $opened = @(); $bad = @()
        foreach ($id in @($InstalledIds)) {
            $exe = & $ExeResolver $id
            if (-not $exe) { $bad += "$($names[$id]) (not found)"; continue }
            try { & $Opener $exe; $opened += $names[$id] } catch { $bad += "$($names[$id]) ($(ConvertTo-HariSafeText $_.Exception.Message 80))" }
        }
        if ($opened.Count) { [void]$lines.Add('opened: ' + ($opened -join ', ')); $r.Opened = $opened }
        if ($bad.Count) { [void]$lines.Add('open: could not open ' + ($bad -join ', ')) }
    }
    foreach ($l in $lines) { Write-HariLog $l }
    $r.Lines = @($lines)
    $r
}

# What a dry run says will happen after the install (nothing is done).
function Get-HariPostInstallPlan([switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter) {
    $l = @()
    $l += $(if ($NoSensors) { 'after install: sensors skipped (/nosensors)' } else { 'after install: turn on PC Manager sensors (one Windows approval prompt for the person at the PC)' })
    $l += $(if ($NoCenter) { 'after install: desktop icons left alone (/nocenter)' } else { 'after install: move the PC Manager and HariAI desktop icons to the centre of the screen' })
    $l += $(if ($NoOpen) { 'after install: apps not opened (/noopen)' } else { 'after install: open the installed apps' })
    $l
}

# ---------- per-person setups ("Install for <Name>.cmd") ----------
# A profile is a small data file on the stick, Hari Apps\profiles\<slug>.json: {"name":"...","computerName":"..."}. make-usb writes
# one per -Profile and one root .cmd per profile; no person's name lives in these scripts. The setup refuses another PC unless /force.
function Read-HariProfile([string]$StickRoot, [string]$Profile) {
    $r = [pscustomobject]@{ Ok = $false; Name = ''; ComputerName = ''; Error = '' }
    if ($Profile -notmatch '^[A-Za-z0-9._-]{1,60}\.json$') { $r.Error = 'the profile name is not valid'; return $r }
    $p = Join-Path (Join-Path $StickRoot 'profiles') $Profile
    if (-not (Test-Path -LiteralPath $p -PathType Leaf)) { $r.Error = 'the profile file is missing from the stick'; return $r }
    try { $j = Get-Content -LiteralPath $p -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $r.Error = 'the profile file is not valid JSON'; return $r }
    $n = ConvertTo-HariSafeText (Get-HariProp $j 'name') 40; $c = (Get-HariProp $j 'computerName').Trim()
    if (-not $n -or $c -notmatch '^[A-Za-z0-9-]{1,15}$') { $r.Error = 'the profile needs a name and a computerName'; return $r }
    $r.Ok = $true; $r.Name = $n; $r.ComputerName = $c
    $r
}
function Test-HariProfileComputer($Profile, [string]$ComputerName = $env:COMPUTERNAME) { return ($ComputerName -ieq $Profile.ComputerName) }

# The apps prefill the welcome's name from %LOCALAPPDATA%\HariApps\welcome.json.
function Write-HariWelcome([string]$Name, [string]$Dir = '') {
    if (-not $Dir) { $Dir = Join-Path $env:LOCALAPPDATA 'HariApps' }
    if (-not (Test-Path -LiteralPath $Dir)) { New-Item -ItemType Directory -Path $Dir -Force | Out-Null }
    $json = ConvertTo-Json -InputObject ([ordered]@{ name = $Name }) -Compress
    [IO.File]::WriteAllText((Join-Path $Dir 'welcome.json'), $json, (New-Object Text.UTF8Encoding($false)))
    Write-HariLog 'welcome.json written for the setup profile'
}

# ---------- quiet (non-interactive) mode, for scripts and local AI agents ----------
# Exit codes: 0 ok (installed, already current, or a verified dry run) | 1 an installer failed | 2 verification REFUSED (hash/signature) |
#             3 bad arguments | 4 stick problem (no manifest, or the app is not on the stick) | 5 another install is running |
#             6 launcher error (anything unexpected, or PowerShell 7) | 7 wrong PC for a per-person setup | 8 one-click: the backup failed, nothing changed | 9 one-click: installed, part of the old app is left (use /force or "New PC - Click me.cmd")
$script:HariQuietAliases = @{ 'pcm' = 'pc-manager'; 'pc-manager' = 'pc-manager'; 'hariai' = 'hariai' }

# Parses `/quiet`, `/only pcm|hariai[,..]`, `/dryrun`, `/nosensors`, `/noopen`, `/nocenter` (also -quiet, --quiet, /only:pcm, /only=pcm)
# plus the -Quiet / -Only parameters. Returns Quiet, Only (app ids, empty = all), DryRun, NoSensors, NoOpen, NoCenter and Error
# (empty when fine). /only alone implies quiet.
function Get-HariQuietOptions {
    param([switch]$Quiet, [string]$Only = '', [string[]]$Rest = @())
    $q = [bool]$Quiet; $names = New-Object System.Collections.ArrayList; $err = ''
    $flags = @{ dryrun = $false; nosensors = $false; noopen = $false; nocenter = $false; force = $false }
    if ($Only) { foreach ($n in $Only.Split(',')) { if ($n.Trim()) { [void]$names.Add($n.Trim()) } } }
    $tokens = @($Rest | Where-Object { $_ -ne $null -and "$_" -ne '' })
    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $t = [string]$tokens[$i]
        $m = [regex]::Match($t, '^(?:/|--?)(quiet|q|only|dryrun|nosensors|noopen|nocenter|force)(?:[:=](.*))?$', 'IgnoreCase')
        if (-not $m.Success) { $err = "unknown argument '$(ConvertTo-HariSafeText $t 40)' (use /quiet and optionally /only pcm|hariai, /dryrun, /nosensors, /noopen, /nocenter)"; break }
        $kind = $m.Groups[1].Value.ToLowerInvariant()
        if ($kind -in 'quiet', 'q') { if ($m.Groups[2].Success -and $m.Groups[2].Value) { $err = "'$(ConvertTo-HariSafeText $t 40)' takes no value"; break }; $q = $true; continue }
        if ($flags.ContainsKey($kind)) { if ($m.Groups[2].Success -and $m.Groups[2].Value) { $err = "'$(ConvertTo-HariSafeText $t 40)' takes no value"; break }; $flags[$kind] = $true; continue }
        $val = ''
        if ($m.Groups[2].Success) { $val = $m.Groups[2].Value }
        elseif ($i + 1 -lt $tokens.Count) { $i++; $val = [string]$tokens[$i] }
        if (-not $val) { $err = '/only needs a value: pcm or hariai'; break }
        foreach ($n in $val.Split(',')) { if ($n.Trim()) { [void]$names.Add($n.Trim()) } }
    }
    $ids = New-Object System.Collections.ArrayList
    if (-not $err) {
        foreach ($n in $names) {
            $id = $script:HariQuietAliases[$n.ToLowerInvariant()]
            if (-not $id) { $err = "unknown app '$(ConvertTo-HariSafeText $n 40)' for /only (use pcm or hariai)"; break }
            if ($ids -notcontains $id) { [void]$ids.Add($id) }
        }
    }
    if ($names.Count -gt 0) { $q = $true }
    [pscustomobject]@{ Quiet = $q; Only = @($ids); Error = $err; DryRun = $flags.dryrun; NoSensors = $flags.nosensors; NoOpen = $flags.noopen; NoCenter = $flags.nocenter; Force = $flags.force }
}

# The parent folder, or the folder itself when it is a drive root ("E:\" has no parent; Split-Path -Parent returns nothing).
function Get-HariParentOrSelf([string]$Path) {
    $full = [IO.Path]::GetFullPath($Path)
    $root = [IO.Path]::GetPathRoot($full)
    if ($full.TrimEnd('\', '/') -eq $root.TrimEnd('\', '/')) { return $root }
    return (Split-Path -Parent $full.TrimEnd('\', '/'))
}

# One short log per quiet run: next to the stick root when that is writable, else %LOCALAPPDATA%\HariApps.
function Resolve-HariQuietLogPath([string]$StickRoot, [string]$Fallback = (Join-Path $env:LOCALAPPDATA 'HariApps\quiet-install.log')) {
    try {
        $p = Join-Path (Get-HariParentOrSelf $StickRoot) 'Hari Apps install log.txt'
        Set-Content -LiteralPath $p -Value '' -Encoding UTF8 -ErrorAction Stop; return $p
    } catch { }
    $d = Split-Path -Parent $Fallback
    try { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }; Set-Content -LiteralPath $Fallback -Value '' -Encoding UTF8 } catch { }
    $Fallback
}

# Installs what is on the stick, no prompts, no windows, stick only (never the network). Every installer is copied to a private
# per-run folder and verified THERE (sha256 + Ed25519 signature) BEFORE anything runs; one failed check means nothing at all is
# installed. -DryRun does the same verification and prints the plan but installs nothing. After a successful install: sensors,
# centred desktop icons, open the apps (-NoSensors / -NoCenter / -NoOpen turn them off). -Post: injectable post-step hooks for tests.
function Invoke-HariQuiet {
    param([Parameter(Mandatory)][string]$StickRoot, [string[]]$Only = @(), [scriptblock]$Entries = { Get-UninstallEntries },
          [switch]$AllowUnsigned, [scriptblock]$Runner, [string]$LockName = 'LocalHariAppsUsbInstall',
          [switch]$DryRun, [switch]$NoSensors, [switch]$NoOpen, [switch]$NoCenter, [hashtable]$Post = @{}, [string]$TempRoot = '', [string]$WelcomeName = '', [string]$WelcomeDir = '')
    $lines = New-Object System.Collections.ArrayList; $codes = New-Object System.Collections.ArrayList
    $say = { param($t) $t = ConvertTo-HariSafeText ([string]$t) 400; [void]$lines.Add($t); Write-HariLog $t }
    try { $state = Get-HariAppsState -StickRoot $StickRoot -Entries $Entries }
    catch { & $say "RESULT: FAILED (exit 4) - $($_.Exception.Message)"; return [pscustomobject]@{ ExitCode = 4; Lines = @($lines); Results = @() } }
    $ids = @($Only); if ($ids.Count -eq 0) { $ids = @($state.Manifest.apps | ForEach-Object { $_.id }) }
    $todo = @(); $refused = $false
    foreach ($id in $ids) {
        $a = @($state.Actions | Where-Object { $_.Id -eq $id })[0]
        if (-not $a) { & $say "${id}: FAILED - not listed on this stick"; [void]$codes.Add(4); continue }
        if ($a.Status -eq 'NoBuild') { & $say "$($a.Name): FAILED - no installer on this stick"; [void]$codes.Add(4) }
        elseif ($a.Status -in 'UpToDate', 'NewerInstalled') { & $say "$($a.Name): skipped - already installed ($($a.InstalledVersion)), stick has $($a.StickVersion)" }
        else { $todo += $a }
    }
    $results = @(); $runDir = ''
    try {
        # copy + verify everything first (stick source only), on the private copies that will actually run
        $ok = @(); $staged = @{}
        foreach ($a in $todo) {
            $app = @($state.Manifest.apps | Where-Object { $_.id -eq $a.Id })[0]
            if (-not $DryRun -and -not $runDir) { $runDir = New-HariRunDir -TempRoot $TempRoot }
            $stg = Initialize-HariStagedInstaller -StickRoot $StickRoot -App $app -RunDir $runDir -AllowUnsigned:$AllowUnsigned -NoCopy:$DryRun
            if ($stg.Ok) { $ok += $a; $staged[$a.Id] = $stg.Path } else { & $say "$($a.Name): REFUSED - $($stg.Reason)"; $refused = $true }
        }
        if ($refused) {
            foreach ($a in $ok) { & $say "$($a.Name): not installed - stopped because another installer failed verification" }
            [void]$codes.Add(2)
        } elseif ($DryRun) {
            foreach ($a in $ok) { & $say "$($a.Name): would install $($a.OfferVersion) (dry run: verified, nothing installed)" }
            if ($ok.Count) { foreach ($l in (Get-HariPostInstallPlan -NoSensors:$NoSensors -NoOpen:$NoOpen -NoCenter:$NoCenter)) { & $say $l } }
            & $say 'DRY RUN: every installer was verified and nothing was installed'
        } elseif ($ok.Count) {
            $sp = @{ Actions = $state.Actions; Manifest = $state.Manifest; StickRoot = $StickRoot; Select = @($ok | ForEach-Object { $_.Id }); LockName = $LockName; Staged = $staged }
            if ($AllowUnsigned) { $sp.AllowUnsigned = $true }
            if ($Runner) { $sp.Runner = $Runner }
            $results = @(Invoke-InstallPlan @sp)
            foreach ($a in $ok) {
                $r = @($results | Where-Object { $_.Id -eq $a.Id })[0]
                if ($r.Result -eq 'installed') { & $say ("$($a.Name): installed $($a.OfferVersion)" + $(if ($a.VersionUnknown) { ' (replaced a copy of our own app whose version could not be read)' } else { '' })) }
                elseif ($r.Result -eq 'FAILED') { & $say (("$($a.Name): FAILED - installer exit code $($r.ExitCode) $($r.Detail)").TrimEnd()); [void]$codes.Add(1) }
                elseif ($r.Detail -like 'Another install*') { & $say "$($a.Name): REFUSED - another install is already running"; [void]$codes.Add(5) }
                else { & $say "$($a.Name): REFUSED - $($r.Detail)"; [void]$codes.Add(2) }
            }
        }
    } finally { Remove-HariRunDir $runDir }   # the private installer copies are always deleted
    $code = 0
    foreach ($p in 2, 5, 1, 4) { if ($codes -contains $p) { $code = $p; break } }
    if ($code -eq 0 -and -not $DryRun) {
        $installedIds = @($results | Where-Object { $_.Result -eq 'installed' } | ForEach-Object { $_.Id })
        if ($installedIds.Count) {
            $pi = Invoke-HariPostInstall -InstalledIds $installedIds -Entries $Entries -NoSensors:$NoSensors -NoOpen:$NoOpen -NoCenter:$NoCenter -WelcomeName $WelcomeName -WelcomeDir $WelcomeDir @Post
            foreach ($l in $pi.Lines) { & $say $l }
        }
    }
    & $say $(if ($code -eq 0) { 'RESULT: OK (exit 0)' } else { "RESULT: FAILED (exit $code)" })
    [pscustomobject]@{ ExitCode = $code; Lines = @($lines); Results = $results }
}