# Built by Hari - MIT License
# Core logic of the Hari Apps USB launcher. PowerShell 5.1 compatible, no admin needed.
# Pure functions with injectable providers (registry, folders, network, installer runner) so tests use fakes.
# Nothing here autostarts, downloads silently, or downgrades an app.

Set-StrictMode -Version 2
$script:LogPath = Join-Path $env:LOCALAPPDATA 'HariApps\usb-install.log'

function Set-HariLogPath([string]$Path) { $script:LogPath = $Path }

function Write-HariLog([string]$Message) {
    try {
        $dir = Split-Path -Parent $script:LogPath
        if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
        Add-Content -LiteralPath $script:LogPath -Value $line -Encoding UTF8
    } catch { }   # logging must never break an install
}

# ---------- versions (semver with pre-release; 0.2.0-beta.1 < 0.2.0) ----------
function ConvertTo-HariVersion([string]$Text) {
    if (-not $Text) { return $null }
    $m = [regex]::Match($Text.Trim(), '^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.\d+)?(?:-([0-9A-Za-z.\-]+))?(?:\+.*)?$')
    if (-not $m.Success) { return $null }
    $n = { param($g) if ($g.Success) { [int]$g.Value } else { 0 } }
    $pre = @()
    if ($m.Groups[4].Success) { $pre = $m.Groups[4].Value.Split('.') }
    [pscustomobject]@{ Major = (& $n $m.Groups[1]); Minor = (& $n $m.Groups[2]); Patch = (& $n $m.Groups[3]); Pre = $pre }
}

# returns -1, 0, 1 (A older, same, newer than B); $null if either is unparseable
function Compare-HariVersion([string]$A, [string]$B) {
    $x = ConvertTo-HariVersion $A; $y = ConvertTo-HariVersion $B
    if (-not $x -or -not $y) { return $null }
    foreach ($k in 'Major', 'Minor', 'Patch') {
        if ($x.$k -lt $y.$k) { return -1 }
        if ($x.$k -gt $y.$k) { return 1 }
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
        if ($an -and $bn) { if ([int]$a -ne [int]$b) { return $(if ([int]$a -lt [int]$b) { -1 } else { 1 }) } }
        elseif ($an) { return -1 }
        elseif ($bn) { return 1 }
        else { $c = [string]::CompareOrdinal($a, $b); if ($c -ne 0) { return $(if ($c -lt 0) { -1 } else { 1 }) } }
    }
    return 0
}

# ---------- installed-app detection ----------
# Default provider: per-user (HKCU) and machine uninstall keys. Returns objects with DisplayName, DisplayVersion, InstallLocation, UninstallString.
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
                        DisplayVersion = $(if ($p.PSObject.Properties['DisplayVersion']) { [string]$p.DisplayVersion } else { '' })
                        InstallLocation = $(if ($p.PSObject.Properties['InstallLocation']) { [string]$p.InstallLocation } else { '' })
                        UninstallString = $(if ($p.PSObject.Properties['UninstallString']) { [string]$p.UninstallString } else { '' })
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

# Finds one app. -Entries: injectable provider (scriptblock returning uninstall entries). Version: the uninstall DisplayVersion;
# falls back to the product version of the app exe when the key has none.
function Get-InstalledApp {
    param([Parameter(Mandatory)][string]$DisplayName, [string]$ExeName, [scriptblock]$Entries = { Get-UninstallEntries })
    # electron-builder registers "<Product> <version>" (e.g. "PC Manager 0.2.0-beta.2"), so accept the bare name or the name
    # followed by a version. Not a prefix match: "PC Manager Pro" or "PC Manager Helper" must not count.
    $vRe = '^' + [regex]::Escape($DisplayName) + ' v?\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$'
    $hit = @(& $Entries | ForEach-Object { $_ }) | Where-Object { $_.DisplayName -eq $DisplayName -or $_.DisplayName -match $vRe } |
        Sort-Object { $_.Hive -ne 'user' } | Select-Object -First 1
    if (-not $hit) { return [pscustomobject]@{ Installed = $false; Version = ''; Location = ''; Exe = ''; Hive = '' } }
    $loc = $hit.InstallLocation
    $exe = ''
    if ($loc -and $ExeName) { $exe = Join-Path $loc $ExeName }
    $ver = $hit.DisplayVersion
    if (-not $ver -and $exe) { $ver = Get-FileVersionText $exe }
    [pscustomobject]@{ Installed = $true; Version = [string]$ver; Location = $loc; Exe = $exe; Hive = $hit.Hive }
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
    foreach ($u in @(& $Entries)) { if ($u.DisplayName -match "^Hari'?s Gift") { $found += ('uninstall entry: ' + $u.DisplayName) } }
    [pscustomobject]@{ Found = ($found.Count -gt 0); Where = $found }
}

# ---------- stick contents ----------
function Read-StickManifest([string]$StickRoot) {
    $mp = Join-Path $StickRoot 'manifest.json'
    if (-not (Test-Path -LiteralPath $mp)) { throw "manifest.json not found in $StickRoot" }
    $m = Get-Content -LiteralPath $mp -Raw -Encoding UTF8 | ConvertFrom-Json
    if (-not $m.apps) { throw 'manifest.json has no apps' }
    $m
}

function Get-FileSha256([string]$Path) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($Path)
    try { ([BitConverter]::ToString($sha.ComputeHash($fs)) -replace '-', '').ToLowerInvariant() }
    finally { $fs.Dispose(); $sha.Dispose() }
}

# Verifies a file against an expected sha256. Also cross-checks SHA256SUMS in the same folder when it lists the file.
function Test-InstallerHash {
    param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$ExpectedSha256)
    if (-not (Test-Path -LiteralPath $Path)) { return [pscustomobject]@{ Ok = $false; Reason = 'file missing'; Actual = '' } }
    $actual = Get-FileSha256 $Path
    if ($actual -ne $ExpectedSha256.Trim().ToLowerInvariant()) {
        return [pscustomobject]@{ Ok = $false; Reason = 'sha256 does not match the manifest'; Actual = $actual }
    }
    $sums = Join-Path (Split-Path -Parent $Path) 'SHA256SUMS.txt'
    if (Test-Path -LiteralPath $sums) {
        $leaf = Split-Path -Leaf $Path
        foreach ($ln in Get-Content -LiteralPath $sums -Encoding UTF8) {
            $m = [regex]::Match($ln, '^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$')
            if ($m.Success -and $m.Groups[2].Value -eq $leaf -and $m.Groups[1].Value.ToLowerInvariant() -ne $actual) {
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
                     StickVersion = $stickVer; OnlineVersion = $OnlineVersion; OfferVersion = $best; Source = $source; Status = ''; Message = '' }
    if (-not $best) {
        $r.Status = 'NoBuild'; $r.Source = ''
        $r.Message = 'No installer on this stick yet'
    } elseif (-not $Installed.Installed) {
        $r.Status = 'Install'; $r.Message = "Install $best"
    } else {
        $c = Compare-HariVersion $best $Installed.Version
        if ($null -eq $c) { $r.Status = 'Update'; $r.Message = "Update to $best (installed version unreadable)" }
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
    $p = Start-Process -FilePath $Path -ArgumentList '/S', '/currentuser' -PassThru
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
    param([Parameter(Mandatory)]$Latest, [Parameter(Mandatory)][string]$Repo, [string]$TempDir = (Join-Path $env:TEMP 'HariApps'), [scriptblock]$Downloader,
          [string]$PublicKey = $script:HariUpdatePublicKey)
    if (-not $Latest.Url -or -not $Latest.YmlUrl) { throw 'The online release has no Setup file or manifest' }
    if (-not $Latest.SigUrl) { throw 'The online release has no signature file (.sig), refusing it' }
    foreach ($u in $Latest.Url, $Latest.YmlUrl, $Latest.SigUrl) { if ($u -notmatch '^https://github[.]com/') { throw 'Only github.com downloads are allowed' } }
    if (-not (Test-Path -LiteralPath $TempDir)) { New-Item -ItemType Directory -Path $TempDir -Force | Out-Null }
    if (-not $Downloader) { $Downloader = { param($u, $f) Invoke-WebRequest -Uri $u -OutFile $f -UseBasicParsing -TimeoutSec 600 } }
    $exe = Join-Path $TempDir $Latest.Name; $yml = Join-Path $TempDir ($Latest.Name + '.yml'); $sigf = $yml + '.sig'
    # 1. the manifest and its signature first: nothing else is downloaded unless they verify
    & $Downloader $Latest.YmlUrl $yml
    & $Downloader $Latest.SigUrl $sigf
    if (-not (Test-HariManifestSignature $yml $sigf $PublicKey)) { throw 'The online release signature does not verify with the Hari public key, refusing it' }
    $txt = Get-Content -LiteralPath $yml -Raw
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
function Invoke-InstallPlan {
    param([Parameter(Mandatory)]$Actions, [Parameter(Mandatory)]$Manifest, [Parameter(Mandatory)][string]$StickRoot,
          [string[]]$Select = @(), [switch]$DryRun, [switch]$AllowUnsigned, [scriptblock]$Runner, [scriptblock]$Pump = { },
          [scriptblock]$OnlineGetter, [scriptblock]$AfterInstall, [scriptblock]$Say = { param($t) }, [string]$LockName = 'LocalHariAppsUsbInstall')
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
          [scriptblock]$OnlineGetter, [scriptblock]$AfterInstall, [scriptblock]$Say = { param($t) })
    $results = @()
    foreach ($a in @($Actions)) {
        $res = [ordered]@{ Id = $a.Id; Name = $a.Name; Status = $a.Status; Result = ''; ExitCode = $null; Detail = '' }
        if ($Select -notcontains $a.Id) { $res.Result = 'skipped (not selected)'; $results += [pscustomobject]$res; continue }
        if ($a.Status -notin 'Install', 'Update') { $res.Result = "nothing to do ($($a.Status))"; $results += [pscustomobject]$res; continue }
        $app = @($Manifest.apps | Where-Object { $_.id -eq $a.Id })[0]
        $path = ''
        if ($a.Source -eq 'stick') {
            $path = Join-Path $StickRoot $app.file
            $h = Test-InstallerHash -Path $path -ExpectedSha256 $app.sha256
            if (-not $h.Ok) {
                $res.Result = 'REFUSED'; $res.Detail = $h.Reason
                Write-HariLog "$($a.Name): REFUSED, $($h.Reason) ($path)"; & $Say "$($a.Name): refused, $($h.Reason)"
                $results += [pscustomobject]$res; continue
            }
            Write-HariLog "$($a.Name): sha256 verified ($($h.Actual.Substring(0,12))...)"
            if ($AllowUnsigned) { Write-HariLog "$($a.Name): signature check SKIPPED (-AllowUnsigned, development only)" }
            else {
                $sg = Test-SignedRelease -StickRoot $StickRoot -App $app
                if (-not $sg.Ok) {
                    $res.Result = 'REFUSED'; $res.Detail = $sg.Reason
                    Write-HariLog "$($a.Name): REFUSED, $($sg.Reason)"; & $Say "$($a.Name): refused, $($sg.Reason)"
                    $results += [pscustomobject]$res; continue
                }
                Write-HariLog "$($a.Name): update signature verified"
            }
        } else {
            if ($DryRun) { $path = '(would download ' + $a.OnlineVersion + ' from GitHub and verify sha512)' }
            else {
                try {
                    $repo = Get-HariRepo $app
                    if (-not $repo) { throw 'No known online source for this app' }
                    $latest = if ($OnlineGetter) { & $OnlineGetter $app } else { Get-OnlineLatest -Repo $repo }
                    $path = Get-OnlineInstaller -Latest $latest -Repo $repo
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
            if ($AfterInstall) { try { & $AfterInstall $a } catch { Write-HariLog "$($a.Name): launch failed, $($_.Exception.Message)" } }
        } else { $res.Result = 'FAILED'; Write-HariLog "$($a.Name): installer failed (exit $code) $($res.Detail)" }
        $results += [pscustomobject]$res
    }
    $results
}

# ---------- one call that reads everything (used by the GUI, -DryRun and tests) ----------
function Get-HariAppsState {
    param([Parameter(Mandatory)][string]$StickRoot, [scriptblock]$Entries = { Get-UninstallEntries }, [switch]$Online,
          [scriptblock]$Fetcher, [string]$UserHome = $env:USERPROFILE, [string]$ProgramFiles = $env:ProgramFiles)
    $m = Read-StickManifest $StickRoot
    $acts = @()
    foreach ($app in $m.apps) {
        $inst = Get-InstalledApp -DisplayName $app.uninstallName -ExeName $app.exe -Entries $Entries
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

# True only for a valid signature over exactly these manifest bytes. Never throws.
function Test-HariManifestSignature([string]$ManifestPath, [string]$SigPath, [string]$PublicKey = $script:HariUpdatePublicKey) {
    try {
        $msg = [IO.File]::ReadAllBytes($ManifestPath)
        $sig = [Convert]::FromBase64String(([IO.File]::ReadAllText($SigPath)).Trim())
        return [HariEd25519]::Verify([Convert]::FromBase64String($PublicKey), $msg, $sig)
    } catch { return $false }
}

# The signed manifest must (1) verify, (2) name this installer, (3) carry this installer's sha512, (4) be the offered version.
function Test-SignedRelease {
    param([Parameter(Mandatory)][string]$StickRoot, [Parameter(Mandatory)]$App)
    if (-not ($App.PSObject.Properties['signature'] -and $App.signature)) { return [pscustomobject]@{ Ok = $false; Reason = 'no update signature on the stick' } }
    $mf = Join-Path $StickRoot $App.signature.manifest; $sf = Join-Path $StickRoot $App.signature.sig
    if (-not (Test-Path -LiteralPath $mf) -or -not (Test-Path -LiteralPath $sf)) { return [pscustomobject]@{ Ok = $false; Reason = 'signed manifest or signature file missing' } }
    if (-not (Test-HariManifestSignature $mf $sf)) { return [pscustomobject]@{ Ok = $false; Reason = 'update signature does not verify with the Hari public key' } }
    $txt = Get-Content -LiteralPath $mf -Raw
    $ver = [regex]::Match($txt, '(?m)^version:\s*[''"]?([^\s''"]+)').Groups[1].Value
    if ($ver -ne $App.version) { return [pscustomobject]@{ Ok = $false; Reason = "signed version ($ver) differs from the offered version ($($App.version))" } }
    # bound to THIS app (and a channel): a signature made for another app or channel is refused. No expiry check for a stick (offline).
    $repo = Get-HariRepo $App
    if (-not $repo) { return [pscustomobject]@{ Ok = $false; Reason = 'no known identity for this app' } }
    $why = Test-HariSignedBinding -Text $txt -AppId $repo -Channel ''
    if ($why) { return [pscustomobject]@{ Ok = $false; Reason = $why } }
    $inst = Join-Path $StickRoot $App.file
    $sha = [System.Security.Cryptography.SHA512]::Create(); $fs = [IO.File]::OpenRead($inst)
    try { $b64 = [Convert]::ToBase64String($sha.ComputeHash($fs)) } finally { $fs.Dispose(); $sha.Dispose() }
    if ($txt -notmatch [regex]::Escape($b64)) { return [pscustomobject]@{ Ok = $false; Reason = 'installer sha512 is not in the signed manifest' } }
    [pscustomobject]@{ Ok = $true; Reason = '' }
}

# ---------- quiet (non-interactive) mode, for scripts and local AI agents ----------
# Exit codes: 0 ok (installed or already current) | 1 an installer failed | 2 verification REFUSED (hash/signature) |
#             3 bad arguments | 4 stick problem (no manifest, or the app is not on the stick) | 5 another install is running
$script:HariQuietAliases = @{ 'pcm' = 'pc-manager'; 'pc-manager' = 'pc-manager'; 'hariai' = 'hariai' }

# Parses `/quiet` and `/only pcm|hariai[,..]` (also -quiet, --quiet, /only:pcm, /only=pcm) plus the -Quiet / -Only parameters.
# Returns Quiet (bool), Only (app ids, empty = all) and Error (empty when fine). /only alone implies quiet.
function Get-HariQuietOptions {
    param([switch]$Quiet, [string]$Only = '', [string[]]$Rest = @())
    $q = [bool]$Quiet; $names = New-Object System.Collections.ArrayList; $err = ''
    if ($Only) { foreach ($n in $Only.Split(',')) { if ($n.Trim()) { [void]$names.Add($n.Trim()) } } }
    $tokens = @($Rest | Where-Object { $_ -ne $null -and "$_" -ne '' })
    for ($i = 0; $i -lt $tokens.Count; $i++) {
        $t = [string]$tokens[$i]
        $m = [regex]::Match($t, '^(?:/|--?)(quiet|q|only)(?:[:=](.*))?$', 'IgnoreCase')
        if (-not $m.Success) { $err = "unknown argument '$t' (use /quiet and optionally /only pcm|hariai)"; break }
        if ($m.Groups[1].Value -in 'quiet', 'q') { if ($m.Groups[2].Success -and $m.Groups[2].Value) { $err = "'$t' takes no value"; break }; $q = $true; continue }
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
            if (-not $id) { $err = "unknown app '$n' for /only (use pcm or hariai)"; break }
            if ($ids -notcontains $id) { [void]$ids.Add($id) }
        }
    }
    if ($names.Count -gt 0) { $q = $true }
    [pscustomobject]@{ Quiet = $q; Only = @($ids); Error = $err }
}

# One short log per quiet run: next to the stick root when that is writable, else %LOCALAPPDATA%\HariApps.
function Resolve-HariQuietLogPath([string]$StickRoot, [string]$Fallback = (Join-Path $env:LOCALAPPDATA 'HariApps\quiet-install.log')) {
    $p = Join-Path (Split-Path -Parent $StickRoot) 'Hari Apps install log.txt'
    try { Set-Content -LiteralPath $p -Value '' -Encoding UTF8 -ErrorAction Stop; return $p } catch { }
    $d = Split-Path -Parent $Fallback
    try { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }; Set-Content -LiteralPath $Fallback -Value '' -Encoding UTF8 } catch { }
    $Fallback
}

# Installs what is on the stick, no prompts, no windows, stick only (never the network). Every installer is verified
# (sha256 + Ed25519 signature) BEFORE anything runs; one failed check means nothing at all is installed.
function Invoke-HariQuiet {
    param([Parameter(Mandatory)][string]$StickRoot, [string[]]$Only = @(), [scriptblock]$Entries = { Get-UninstallEntries },
          [switch]$AllowUnsigned, [scriptblock]$Runner, [string]$LockName = 'LocalHariAppsUsbInstall')
    $lines = New-Object System.Collections.ArrayList; $codes = New-Object System.Collections.ArrayList
    $say = { param($t) [void]$lines.Add($t); Write-HariLog $t }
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
    # verify everything first (stick source only)
    $ok = @()
    foreach ($a in $todo) {
        $app = @($state.Manifest.apps | Where-Object { $_.id -eq $a.Id })[0]
        $h = Test-InstallerHash -Path (Join-Path $StickRoot $app.file) -ExpectedSha256 $app.sha256
        $why = ''
        if (-not $h.Ok) { $why = $h.Reason }
        elseif (-not $AllowUnsigned) { $sg = Test-SignedRelease -StickRoot $StickRoot -App $app; if (-not $sg.Ok) { $why = $sg.Reason } }
        if ($why) { & $say "$($a.Name): REFUSED - $why"; $refused = $true } else { $ok += $a }
    }
    $results = @()
    if ($refused) {
        foreach ($a in $ok) { & $say "$($a.Name): not installed - stopped because another installer failed verification" }
        [void]$codes.Add(2)
    } elseif ($ok.Count) {
        $sp = @{ Actions = $state.Actions; Manifest = $state.Manifest; StickRoot = $StickRoot; Select = @($ok | ForEach-Object { $_.Id }); LockName = $LockName }
        if ($AllowUnsigned) { $sp.AllowUnsigned = $true }
        if ($Runner) { $sp.Runner = $Runner }
        $results = @(Invoke-InstallPlan @sp)
        foreach ($a in $ok) {
            $r = @($results | Where-Object { $_.Id -eq $a.Id })[0]
            if ($r.Result -eq 'installed') { & $say "$($a.Name): installed $($a.OfferVersion)" }
            elseif ($r.Result -eq 'FAILED') { & $say (("$($a.Name): FAILED - installer exit code $($r.ExitCode) $($r.Detail)").TrimEnd()); [void]$codes.Add(1) }
            elseif ($r.Detail -like 'Another install*') { & $say "$($a.Name): REFUSED - another install is already running"; [void]$codes.Add(5) }
            else { & $say "$($a.Name): REFUSED - $($r.Detail)"; [void]$codes.Add(2) }
        }
    }
    $code = 0
    foreach ($p in 2, 5, 1, 4) { if ($codes -contains $p) { $code = $p; break } }
    & $say $(if ($code -eq 0) { 'RESULT: OK (exit 0)' } else { "RESULT: FAILED (exit $code)" })
    [pscustomobject]@{ ExitCode = $code; Lines = @($lines); Results = $results }
}
