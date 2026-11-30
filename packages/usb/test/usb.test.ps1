# Built by Hari - MIT License
# Plain PowerShell tests (no Pester). Uses fake Setup stubs (.cmd) and a fake uninstall-key provider; never installs anything real.
#   powershell -NoProfile -ExecutionPolicy Bypass -File test\usb.test.ps1
$ErrorActionPreference = 'Stop'
$usb = Split-Path -Parent $PSScriptRoot
. (Join-Path $usb 'launcher\HariApps.Core.ps1')
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('hari-usb-test-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $tmp | Out-Null
Set-HariLogPath (Join-Path $tmp 'test.log')
$script:pass = 0; $script:fail = 0
function Check([string]$Name, [bool]$Cond, [string]$Extra = '') {
    if ($Cond) { $script:pass++; "ok   $Name" } else { $script:fail++; "FAIL $Name $Extra" }
}
function Entry($name, $ver) { [pscustomobject]@{ Key = 'k'; Hive = 'user'; DisplayName = $name; DisplayVersion = $ver; InstallLocation = ''; UninstallString = '' } }

# A fake stick: Windows\ with stub "installers" that just write a marker file. markerDir collects what ran.
function New-FakeStick([string]$Name, [string]$PcmVer, [string]$AiVer) {
    $root = Join-Path $tmp $Name; $marker = Join-Path $root 'markers'
    New-Item -ItemType Directory -Path (Join-Path $root 'Windows'), $marker -Force | Out-Null
    $apps = @()
    foreach ($def in @(@('pc-manager', 'PC Manager', 'PC-Manager-Setup', $PcmVer, 'builtby-hariAI/PC-Manager'), @('hariai', 'HariAI', 'HariAI-Setup', $AiVer, 'builtby-hariAI/HariAI'))) {
        $e = [ordered]@{ id = $def[0]; name = $def[1]; uninstallName = $def[1]; exe = ($def[1] + '.exe'); repo = $def[4]; optional = ($def[0] -eq 'hariai'); minWindows = '10.0'; version = $null; file = $null; sha256 = $null; size = 0 }
        if ($def[3]) {
            $f = "Windows\$($def[2])-$($def[3]).cmd"
            Set-Content -LiteralPath (Join-Path $root $f) -Value "@echo off`r`necho %* > `"$marker\$($def[0]).txt`"`r`nexit /b 0" -Encoding ASCII
            $e.version = $def[3]; $e.file = $f.Replace('\', '/'); $e.sha256 = Get-FileSha256 (Join-Path $root $f); $e.size = 1
        }
        $apps += [pscustomobject]$e
    }
    (@{ schema = 1; apps = $apps } | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath (Join-Path $root 'manifest.json') -Encoding UTF8
    $root
}
function Run([string]$Root, $entriesList, [string[]]$Select, [scriptblock]$Fetcher, [switch]$Online) {
    $ent = { $entriesList }.GetNewClosure()
    $st = Get-HariAppsState -StickRoot $Root -Entries $ent -Online:$Online -Fetcher $Fetcher -UserHome (Join-Path $tmp 'nohome') -ProgramFiles (Join-Path $tmp 'nopf')
    $res = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $Root -Select $Select -AllowUnsigned -OnlineGetter { param($app) $null }
    [pscustomobject]@{ State = $st; Results = $res; Pcm = @($st.Actions | Where-Object Id -eq 'pc-manager')[0]; Ai = @($st.Actions | Where-Object Id -eq 'hariai')[0] }
}
function Ran([string]$Root, [string]$Id) { Test-Path -LiteralPath (Join-Path $Root "markers\$Id.txt") }

# --- version compare ---
Check 'ver: beta < release' ((Compare-HariVersion '0.2.0-beta.1' '0.2.0') -eq -1)
Check 'ver: 0.2.1 > 0.2.0' ((Compare-HariVersion '0.2.1' '0.2.0') -eq 1)
Check 'ver: beta.2 > beta.1' ((Compare-HariVersion '0.2.0-beta.2' '0.2.0-beta.1') -eq 1)
Check 'ver: beta.10 > beta.2 (numeric)' ((Compare-HariVersion '1.0.0-beta.10' '1.0.0-beta.2') -eq 1)
Check 'ver: v-prefix equal' ((Compare-HariVersion 'v1.2.3' '1.2.3') -eq 0)
Check 'ver: garbage is null' ($null -eq (Compare-HariVersion 'abc' '1.0.0'))

# --- 1 fresh install ---
$s = New-FakeStick 'fresh' '0.2.0' '0.1.0'
$r = Run $s @() @('pc-manager')
Check 'fresh: status Install' ($r.Pcm.Status -eq 'Install')
Check 'fresh: stub installer ran with /S' ((Ran $s 'pc-manager') -and ((Get-Content (Join-Path $s 'markers\pc-manager.txt') -Raw) -match '/S'))
Check 'fresh: result installed' (($r.Results | Where-Object Id -eq 'pc-manager').Result -eq 'installed')
Check 'fresh: HariAI not selected, not run' (-not (Ran $s 'hariai'))

# --- 2 update older -> newer ---
$s = New-FakeStick 'update' '0.2.0' '0.1.0'
$r = Run $s @((Entry 'PC Manager' '0.1.5')) @('pc-manager')
Check 'update: status Update' ($r.Pcm.Status -eq 'Update')
Check 'update: ran' (Ran $s 'pc-manager')

# --- 3 same version ---
$s = New-FakeStick 'same' '0.2.0' '0.1.0'
$r = Run $s @((Entry 'PC Manager' '0.2.0')) @('pc-manager')
Check 'same: UpToDate' ($r.Pcm.Status -eq 'UpToDate')
Check 'same: not run' (-not (Ran $s 'pc-manager'))

# --- 4 newer installed: never downgrade ---
$s = New-FakeStick 'newer' '0.2.0' '0.1.0'
$r = Run $s @((Entry 'PC Manager' '0.3.0')) @('pc-manager')
Check 'newer: NewerInstalled' ($r.Pcm.Status -eq 'NewerInstalled')
Check 'newer: not run (no downgrade)' (-not (Ran $s 'pc-manager'))
$s = New-FakeStick 'newer2' '0.2.0-beta.1' '0.1.0'
$r = Run $s @((Entry 'PC Manager' '0.2.0')) @('pc-manager')
Check 'newer: release installed beats beta on stick' ($r.Pcm.Status -eq 'NewerInstalled' -and -not (Ran $s 'pc-manager'))

# --- 5 hash mismatch: refuse ---
$s = New-FakeStick 'tamper' '0.2.0' '0.1.0'
Add-Content -LiteralPath (Join-Path $s 'Windows\PC-Manager-Setup-0.2.0.cmd') -Value 'rem evil'
$r = Run $s @() @('pc-manager')
Check 'hash: REFUSED' (($r.Results | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED')
Check 'hash: installer never ran' (-not (Ran $s 'pc-manager'))
# SHA256SUMS.txt disagreeing also refuses
$s = New-FakeStick 'sums' '0.2.0' '0.1.0'
Set-Content -LiteralPath (Join-Path $s 'Windows\SHA256SUMS.txt') -Value ('{0}  PC-Manager-Setup-0.2.0.cmd' -f ('0' * 64))
$r = Run $s @() @('pc-manager')
Check 'hash: SHA256SUMS mismatch refused' (($r.Results | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))

# --- 6 missing HariAI build ---
$s = New-FakeStick 'noai' '0.2.0' $null
$r = Run $s @() @('pc-manager', 'hariai')
Check 'noai: HariAI NoBuild' ($r.Ai.Status -eq 'NoBuild')
Check 'noai: selecting it is harmless' (($r.Results | Where-Object Id -eq 'hariai').Result -like 'nothing to do*' -and (Ran $s 'pc-manager'))

# --- 7 offline vs online-newer ---
$s = New-FakeStick 'online' '0.2.0' '0.1.0'
$fetchNewer = { param($u) , @([pscustomobject]@{ tag_name = 'v0.4.0'; draft = $false; html_url = 'https://github.com/x/y'; assets = @(
    [pscustomobject]@{ name = 'PC-Manager-Setup-0.4.0.exe'; browser_download_url = 'https://github.com/x/y/releases/download/v0.4.0/PC-Manager-Setup-0.4.0.exe' },
    [pscustomobject]@{ name = 'latest.yml'; browser_download_url = 'https://github.com/x/y/releases/download/v0.4.0/latest.yml' }) }) }
$r = Run $s @((Entry 'PC Manager' '0.2.0')) @() $fetchNewer -Online
Check 'online: newer release offered as Update from online' ($r.Pcm.Status -eq 'Update' -and $r.Pcm.Source -eq 'online' -and $r.Pcm.OfferVersion -eq '0.4.0')
$fetchFail = { param($u) throw 'no network' }
$r = Run $s @((Entry 'PC Manager' '0.2.0')) @() $fetchFail -Online
Check 'online: network failure falls back to stick (UpToDate)' ($r.Pcm.Status -eq 'UpToDate' -and $r.Pcm.Source -eq 'stick')
$fetchOlder = { param($u) , @([pscustomobject]@{ tag_name = 'v0.1.0'; draft = $false; assets = @() }) }
$r = Run $s @() @() $fetchOlder -Online
Check 'online: older release ignored' ($r.Pcm.OfferVersion -eq '0.2.0' -and $r.Pcm.Source -eq 'stick')
$r = Run $s @((Entry 'PC Manager' '0.2.0')) @() -Online:$false
Check 'offline: no fetch attempted, stick used' ($r.Pcm.Source -eq 'stick' -and $r.Pcm.OnlineVersion -eq '')

# --- 8 online download is verified against the release sha512 ---
$latest = [pscustomobject]@{ Version = '0.4.0'; Name = 'PC-Manager-Setup-0.4.0.exe'; Url = 'https://github.com/x/y/a.exe'; YmlUrl = 'https://github.com/x/y/latest.yml' }
$payload = [Text.Encoding]::UTF8.GetBytes('fake installer bytes')
$b64 = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($payload))
$dlGood = { param($u, $f) if ($u -like '*.yml') { Set-Content -LiteralPath $f -Value "version: 0.4.0`nsha512: $b64" } else { [IO.File]::WriteAllBytes($f, $payload) } }
$dlBad = { param($u, $f) if ($u -like '*.yml') { Set-Content -LiteralPath $f -Value "version: 0.4.0`nsha512: $b64" } else { [IO.File]::WriteAllBytes($f, [Text.Encoding]::UTF8.GetBytes('tampered')) } }
$ok = Get-OnlineInstaller -Latest $latest -TempDir (Join-Path $tmp 'dl-good') -Downloader $dlGood
Check 'online download: matching sha512 accepted' (Test-Path -LiteralPath $ok)
$threw = $false; try { [void](Get-OnlineInstaller -Latest $latest -TempDir (Join-Path $tmp 'dl-bad') -Downloader $dlBad) } catch { $threw = $true }
Check 'online download: wrong sha512 refused and deleted' ($threw -and -not (Test-Path -LiteralPath (Join-Path $tmp 'dl-bad\PC-Manager-Setup-0.4.0.exe')))
$evil = [pscustomobject]@{ Version = '9'; Name = 'x.exe'; Url = 'https://evil.example/x.exe'; YmlUrl = 'https://evil.example/latest.yml' }
$threw = $false; try { [void](Get-OnlineInstaller -Latest $evil -TempDir (Join-Path $tmp 'dl-evil') -Downloader $dlGood) } catch { $threw = $true }
Check 'online download: non-github host refused' $threw

# --- 9 dry run installs nothing ---
$s = New-FakeStick 'dry' '0.2.0' '0.1.0'
$ent = { @() }
$st = Get-HariAppsState -StickRoot $s -Entries $ent
$res = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager', 'hariai') -DryRun -AllowUnsigned
Check 'dry-run: results say dry-run' (@($res | Where-Object Result -eq 'dry-run').Count -eq 2)
Check 'dry-run: nothing ran' (-not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai'))

# --- 10 launcher -DryRun end to end (fake registry via env), exit code and output ---
$fakeReg = Join-Path $tmp 'fake-uninstall.json'
'[{"Key":"k","Hive":"user","DisplayName":"PC Manager","DisplayVersion":"0.1.0","InstallLocation":"","UninstallString":""}]' | Set-Content -LiteralPath $fakeReg
$env:HARI_APPS_FAKE_UNINSTALL = $fakeReg
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'launcher\Launcher.ps1') -StickRoot $s -DryRun -NoGui -Offline -AllowUnsigned -LogPath (Join-Path $tmp 'launcher.log') 2>&1 | Out-String
$code = $LASTEXITCODE
Remove-Item Env:\HARI_APPS_FAKE_UNINSTALL
Check 'launcher dry-run: exit 0' ($code -eq 0) $out
Check 'launcher dry-run: reports Update for PC Manager' ($out -match 'PC Manager\s+Update') $out
Check 'launcher dry-run: installed nothing' (-not (Ran $s 'pc-manager'))

# --- 12 Ed25519 update signature (no -AllowUnsigned) ---
$realKey = $script:HariUpdatePublicKey
$js = Join-Path $tmp 'gen.js'
@'
const c = require('node:crypto'); const fs = require('node:fs');
const { publicKey, privateKey } = c.generateKeyPairSync('ed25519');
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
const text = fs.readFileSync(process.argv[2], 'utf8');
fs.writeFileSync(process.argv[3], c.sign(null, Buffer.from(text), privateKey).toString('base64'));
console.log(raw);
'@ | Set-Content -LiteralPath $js
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
    $s = New-FakeStick 'signed' '0.2.0' '0.1.0'
    $inst = Join-Path $s 'Windows\PC-Manager-Setup-0.2.0.cmd'
    $sha = [Security.Cryptography.SHA512]::Create(); $b64 = [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($inst)))
    $yml = Join-Path $s 'Windows\pc-manager-latest.yml'
    Set-Content -LiteralPath $yml -Value "version: 0.2.0`nfiles:`n  - url: PC-Manager-Setup-0.2.0.cmd`n    sha512: $b64`n" -NoNewline
    $sigf = Join-Path $s 'Windows\pc-manager-latest.yml.sig'
    $pub = (& node $js $yml $sigf).Trim()
    $m = Get-Content (Join-Path $s 'manifest.json') -Raw | ConvertFrom-Json
    $m.apps[0] | Add-Member -NotePropertyName signature -NotePropertyValue ([pscustomobject]@{ manifest = 'Windows/pc-manager-latest.yml'; sig = 'Windows/pc-manager-latest.yml.sig' })
    $m | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $s 'manifest.json') -Encoding UTF8
    function RunSigned { $st = Get-HariAppsState -StickRoot $s -Entries { @() }; Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager') }
    $script:HariUpdatePublicKey = $pub
    $r = RunSigned
    Check 'sig: valid signature accepted, installer ran' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'installed' -and (Ran $s 'pc-manager'))
    Remove-Item (Join-Path $s 'markers\pc-manager.txt')
    $script:HariUpdatePublicKey = $realKey
    $r = RunSigned
    Check 'sig: wrong public key refused' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))
    $script:HariUpdatePublicKey = $pub
    Add-Content -LiteralPath $yml -Value 'extra: 1'
    $r = RunSigned
    Check 'sig: edited manifest refused' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))
    $script:HariUpdatePublicKey = $realKey
}
# no signature block at all -> refused
$s = New-FakeStick 'nosig' '0.2.0' '0.1.0'
$st = Get-HariAppsState -StickRoot $s -Entries { @() }
$r = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager')
Check 'sig: no signature on stick -> refused' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))
# the real PC Manager beta.yml.sig (if the build output is there) verifies with Hari's real public key
$realDist = 'G:\Developer\Projects\_wt\pcm-shell\dist'
if (Test-Path -LiteralPath (Join-Path $realDist 'beta.yml.sig')) {
    Check 'sig: real beta.yml.sig verifies with the Hari public key' (Test-HariManifestSignature (Join-Path $realDist 'beta.yml') (Join-Path $realDist 'beta.yml.sig'))
    $badm = Join-Path $tmp 'beta-bad.yml'; (Get-Content (Join-Path $realDist 'beta.yml') -Raw) + ' ' | Set-Content $badm -NoNewline
    Check 'sig: real signature fails on a changed manifest' (-not (Test-HariManifestSignature $badm (Join-Path $realDist 'beta.yml.sig')))
}

# --- 11 make-usb -DryRun writes nothing ---
$target = Join-Path $tmp 'fake-stick-target'; New-Item -ItemType Directory -Path $target | Out-Null
$fakeDist = Join-Path $tmp 'dist'; New-Item -ItemType Directory -Path $fakeDist | Out-Null
Set-Content -LiteralPath (Join-Path $fakeDist 'PC-Manager-Setup-1.0.0.exe') -Value 'stub'
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'scripts\make-usb.ps1') -Target $target -DryRun -AllowUnsigned -PcmDist $fakeDist -HariAiDist @((Join-Path $tmp 'none')) -PcmGuides (Join-Path $tmp 'none') -HariAiGuides (Join-Path $tmp 'none') -IconFile (Join-Path $tmp 'none.ico') 2>&1 | Out-String
Check 'make-usb dry-run: plan shown, nothing written' (($out -match 'DRY RUN') -and (@(Get-ChildItem -LiteralPath $target -Force).Count -eq 0)) $out
Check 'make-usb dry-run: HariAI missing is a note not an error' ($out -match 'no HariAI installer')

Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
"`n$script:pass passed, $script:fail failed"
if ($script:fail -gt 0) { exit 1 }
