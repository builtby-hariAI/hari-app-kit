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
# Our apps' real per-user uninstall keys (electron-builder: v5 UUID of the appId) and publisher. A look-alike needs ALL of them.
$KEYS = @{ 'PC Manager' = 'f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193'; 'HariAI' = '9537b5d6-c4e0-51b8-8bc3-48879930aeb8' }
function Entry($name, $ver, $key = $null, $pub = 'Built by Hari', $hive = 'user', $unins = '') {
    [pscustomobject]@{ Key = $(if ($key) { $key } else { $KEYS[$name] }); Hive = $hive; DisplayName = $name; DisplayVersion = $ver; Publisher = $pub; InstallLocation = ''; UninstallString = $unins; DisplayIcon = '' }
}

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

# --- installed detection: electron-builder registers "<Product> <version>" ---
$pcmKey = $KEYS['PC Manager']
$ebEntries = { @((Entry 'PC Manager 0.2.0-beta.2' '0.2.0-beta.2' $pcmKey)) }
$ia = Get-InstalledApp -DisplayName 'PC Manager' -ExeName 'PC Manager.exe' -UninstallKey $pcmKey -Publisher 'Built by Hari' -Entries $ebEntries
Check 'installed: "PC Manager 0.2.0-beta.2" under our own key counts as PC Manager' ($ia.Installed -and $ia.Version -eq '0.2.0-beta.2' -and $ia.VersionKnown)
$other = { @((Entry 'PC Manager Helper' '1.0.0' $pcmKey)) }
Check 'installed: "PC Manager Helper" does not count' (-not (Get-InstalledApp -DisplayName 'PC Manager' -UninstallKey $pcmKey -Entries $other).Installed)

# --- online: Windows PowerShell 5.1 Invoke-RestMethod returns a JSON array as ONE object ---
$oneObj = { param($u) $rels = @([pscustomobject]@{ tag_name = 'v0.2.0-beta.2'; draft = $false; html_url = 'https://github.com/o/r/releases/tag/v0.2.0-beta.2'; assets = @() },
                                [pscustomobject]@{ tag_name = 'v0.2.0-beta.1'; draft = $false; html_url = 'x'; assets = @() })
            Write-Output -NoEnumerate $rels }
$ol = Get-OnlineLatest -Repo 'o/r' -Fetcher $oneObj
Check 'online: a release list returned as one object is unrolled' ($ol -and $ol.Version -eq '0.2.0-beta.2')

# --- 1 fresh install ---
$s = New-FakeStick 'fresh' '0.2.0' '0.1.0'
$r = Run $s @() @('pc-manager')
Check 'fresh: status Install' ($r.Pcm.Status -eq 'Install')
Check 'fresh: stub installer ran with /S /currentuser' ((Ran $s 'pc-manager') -and ((Get-Content (Join-Path $s 'markers\pc-manager.txt') -Raw) -match '/S /currentuser'))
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

# --- 8 online download: same Ed25519 check as stick builds, bound to app + channel, repo hardcoded ---
$realKey = $script:HariUpdatePublicKey
$node = Get-Command node -ErrorAction SilentlyContinue
$signerJs = Join-Path $tmp 'signer.js'
@'
const c = require('node:crypto'); const fs = require('node:fs');
const [keyFile, ymlFile, sigFile] = process.argv.slice(2);
let priv;
if (fs.existsSync(keyFile)) priv = c.createPrivateKey(fs.readFileSync(keyFile, 'utf8'));
else { const kp = c.generateKeyPairSync('ed25519'); priv = kp.privateKey; fs.writeFileSync(keyFile, priv.export({ type: 'pkcs8', format: 'pem' })); }
const pub = c.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
fs.writeFileSync(sigFile, c.sign(null, fs.readFileSync(ymlFile), priv).toString('base64'));
console.log(pub);
'@ | Set-Content -LiteralPath $signerJs
$onKey = Join-Path $tmp 'online-key.pem'
$payload = [Text.Encoding]::UTF8.GetBytes('fake installer bytes')
$b64 = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($payload))
$REPO = 'builtby-hariAI/PC-Manager'
function New-OnlineFixture([string]$Name, [string]$Ver = '0.4.0', [string]$App = $REPO, [string]$Chan = 'stable', [string]$Expires = '2099-01-01T00:00:00.000Z', [string]$YmlName = 'latest.yml', [byte[]]$Exe = $payload, [switch]$NoSig) {
    $d = Join-Path $tmp ('fx-' + $Name); New-Item -ItemType Directory -Path $d -Force | Out-Null
    $y = Join-Path $d $YmlName
    Set-Content -LiteralPath $y -Value "version: $Ver`nfiles:`n  - url: PC-Manager-Setup-$Ver.exe`n    sha512: $b64`nhariAppId: '$App'`nhariChannel: '$Chan'`nhariExpires: '$Expires'`n" -NoNewline
    $sg = $y + '.sig'; $pub = (& node $signerJs $onKey $y $sg).Trim()
    $serve = @{ 'https://github.com/x/y/latest.yml' = [IO.File]::ReadAllBytes($y); 'https://github.com/x/y/latest.yml.sig' = [IO.File]::ReadAllBytes($sg); 'https://github.com/x/y/a.exe' = $Exe }
    $dl = { param($u, $f) [IO.File]::WriteAllBytes($f, $serve[$u]) }.GetNewClosure()
    $latest = [pscustomobject]@{ Version = $Ver; Name = "PC-Manager-Setup-$Ver.exe"; Url = 'https://github.com/x/y/a.exe'; YmlUrl = 'https://github.com/x/y/latest.yml'; YmlName = $YmlName; SigUrl = $(if ($NoSig) { '' } else { 'https://github.com/x/y/latest.yml.sig' }) }
    [pscustomobject]@{ Latest = $latest; Dl = $dl; Pub = $pub; Dir = (Join-Path $d 'dl') }
}
function Try-Online($fx, [string]$Repo = $REPO, [string]$Key = $null) {
    if (-not $Key) { $Key = $fx.Pub }
    try { [void](Get-OnlineInstaller -Latest $fx.Latest -Repo $Repo -TempDir $fx.Dir -Downloader $fx.Dl -PublicKey $Key); return 'ok' } catch { return $_.Exception.Message }
}
if ($node) {
    $fx = New-OnlineFixture 'good'
    Check 'online: validly signed, bound, fresh release accepted' ((Try-Online $fx) -eq 'ok')
    Check 'online: installer file is kept for the run' (Test-Path -LiteralPath (Join-Path $fx.Dir 'PC-Manager-Setup-0.4.0.exe'))
    $fx = New-OnlineFixture 'tamper' -Exe ([Text.Encoding]::UTF8.GetBytes('tampered'))
    $r = Try-Online $fx
    Check 'online: tampered installer refused and deleted' ($r -match 'signed manifest' -and -not (Test-Path -LiteralPath (Join-Path $fx.Dir 'PC-Manager-Setup-0.4.0.exe'))) $r
    $fx = New-OnlineFixture 'nosig' -NoSig
    Check 'online: release without a .sig refused' ((Try-Online $fx) -match 'no signature')
    $fx = New-OnlineFixture 'wrongkey'
    Check 'online: signature by another key refused (real Hari key)' ((Try-Online $fx -Key $realKey) -match 'does not verify')
    $fx = New-OnlineFixture 'otherapp' -App 'builtby-hariAI/HariAI'
    Check 'online: signature made for another app refused' ((Try-Online $fx) -match 'different app')
    $fx = New-OnlineFixture 'evilrepo' -App 'attacker/evil'
    Check 'online: attacker-named app in the manifest refused' ((Try-Online $fx) -match 'different app')
    $fx = New-OnlineFixture 'chan' -Chan 'beta'
    Check 'online: beta-signed manifest on the stable asset refused' ((Try-Online $fx) -match 'channel')
    $fx = New-OnlineFixture 'beta' -Chan 'beta' -YmlName 'beta.yml'
    Check 'online: beta asset with a beta signature accepted' ((Try-Online $fx) -eq 'ok')
    $fx = New-OnlineFixture 'expired' -Expires '2020-01-01T00:00:00.000Z'
    Check 'online: expired signed manifest refused' ((Try-Online $fx) -match 'expired')
    $fx = New-OnlineFixture 'ver' -Ver '0.5.0'; $fx.Latest.Version = '0.4.0'
    Check 'online: signed version different from the offered one refused' ((Try-Online $fx) -match 'differs')
    $fx = New-OnlineFixture 'host'; $fx.Latest.Url = 'https://evil.example/x.exe'
    Check 'online: non-github host refused' ((Try-Online $fx) -match 'github')
}
# the repo is hardcoded: whatever manifest.json on the stick says, the launcher only ever asks the real repositories
Check 'repo: hardcoded by app id, stick manifest repo ignored' ((Get-HariRepo ([pscustomobject]@{ id = 'pc-manager'; repo = 'attacker/evil' })) -eq 'builtby-hariAI/PC-Manager')
Check 'repo: unknown app id has no online source' ($null -eq (Get-HariRepo ([pscustomobject]@{ id = 'mystery'; repo = 'attacker/evil' })))
$s = New-FakeStick 'evilrepo' '0.2.0' '0.1.0'
$mj = Get-Content (Join-Path $s 'manifest.json') -Raw | ConvertFrom-Json; $mj.apps[0].repo = 'attacker/evil'
$mj | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $s 'manifest.json') -Encoding UTF8
$script:urls = @()
$spy = { param($u) $script:urls += $u; , @() }
[void](Get-HariAppsState -StickRoot $s -Entries { @() } -Online -Fetcher $spy)
Check 'repo: online check queried only the hardcoded repositories' (@($script:urls | Where-Object { $_ -match 'attacker' }).Count -eq 0 -and @($script:urls | Where-Object { $_ -match 'builtby-hariAI/PC-Manager' }).Count -eq 1) ($script:urls -join ' ')
# an online action with an unsigned release is refused by the plan (nothing runs)
$s = New-FakeStick 'onlineplan' '0.2.0' '0.1.0'
$st = Get-HariAppsState -StickRoot $s -Entries { @() }
$act = @($st.Actions | Where-Object Id -eq 'pc-manager')[0].PSObject.Copy(); $act.Source = 'online'; $act.Status = 'Update'
$unsigned = [pscustomobject]@{ Version = '9.0.0'; Name = 'x.exe'; Url = 'https://github.com/x/y/a.exe'; YmlUrl = 'https://github.com/x/y/latest.yml'; YmlName = 'latest.yml'; SigUrl = '' }
$r = Invoke-InstallPlan -Actions @($act) -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager') -OnlineGetter { param($app) $unsigned }
Check 'online plan: unsigned release REFUSED, nothing ran' ($r[0].Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager')) ($r[0] | Out-String)

# --- 8b one install run at a time ---
$lockName = 'HariAppsTest' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$s = New-FakeStick 'lock' '0.2.0' '0.1.0'
$st = Get-HariAppsState -StickRoot $s -Entries { @() }
$holder = [powershell]::Create()
[void]$holder.AddScript({ param($n) $m = New-Object System.Threading.Mutex($false, $n); [void]$m.WaitOne(0); Start-Sleep -Seconds 5; $m.ReleaseMutex() }).AddArgument($lockName)
$hh = $holder.BeginInvoke(); Start-Sleep -Milliseconds 1200
$r = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager') -AllowUnsigned -LockName $lockName
Check 'lock: a second install run while one is active is REFUSED and runs nothing' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))
$r = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager') -DryRun -AllowUnsigned -LockName $lockName
Check 'lock: a dry run is not blocked' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'dry-run')
[void]$holder.EndInvoke($hh); $holder.Dispose()
$r = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager') -AllowUnsigned -LockName $lockName
Check 'lock: released after the first run ends, the next run proceeds' (($r | Where-Object Id -eq 'pc-manager').Result -eq 'installed')
$launcherSrc = Get-Content -LiteralPath (Join-Path $usb 'launcher\Launcher.ps1') -Raw
Check 'launcher: Update-Button cannot re-enable Install mid-run (Installing flag)' ($launcherSrc -match 'not \$script:Installing' -and $launcherSrc -match '\$script:Installing = \$true')

# --- 9 dry run installs nothing ---
$s = New-FakeStick 'dry' '0.2.0' '0.1.0'
$ent = { @() }
$st = Get-HariAppsState -StickRoot $s -Entries $ent
$res = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager', 'hariai') -DryRun -AllowUnsigned
Check 'dry-run: results say dry-run' (@($res | Where-Object Result -eq 'dry-run').Count -eq 2)
Check 'dry-run: nothing ran' (-not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai'))

# --- 10 launcher -DryRun end to end (fake registry via env), exit code and output ---
$fakeReg = Join-Path $tmp 'fake-uninstall.json'
'[{"Key":"f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193","Hive":"user","DisplayName":"PC Manager","DisplayVersion":"0.1.0","Publisher":"Built by Hari","InstallLocation":"","UninstallString":""}]' | Set-Content -LiteralPath $fakeReg
$env:HARI_APPS_FAKE_UNINSTALL = $fakeReg
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'launcher\Launcher.ps1') -StickRoot $s -DryRun -NoGui -Offline -AllowUnsigned -LogPath (Join-Path $tmp 'launcher.log') 2>&1 | Out-String
$code = $LASTEXITCODE
Remove-Item Env:\HARI_APPS_FAKE_UNINSTALL
Check 'launcher dry-run: exit 0' ($code -eq 0) $out
Check 'launcher dry-run: reports Update for PC Manager' ($out -match 'PC Manager\s+Update') $out
Check 'launcher dry-run: installed nothing' (-not (Ran $s 'pc-manager'))

# --- 12 Ed25519 update signature (no -AllowUnsigned) ---
$js = Join-Path $tmp 'gen.js'
@'
const c = require('node:crypto'); const fs = require('node:fs');
const { publicKey, privateKey } = c.generateKeyPairSync('ed25519');
const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64');
const text = fs.readFileSync(process.argv[2], 'utf8');
fs.writeFileSync(process.argv[3], c.sign(null, Buffer.from(text), privateKey).toString('base64'));
console.log(raw);
'@ | Set-Content -LiteralPath $js
if ($node) {
    $s = New-FakeStick 'signed' '0.2.0' '0.1.0'
    $inst = Join-Path $s 'Windows\PC-Manager-Setup-0.2.0.cmd'
    $sha = [Security.Cryptography.SHA512]::Create(); $b64 = [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($inst)))
    $yml = Join-Path $s 'Windows\pc-manager-latest.yml'
    Set-Content -LiteralPath $yml -Value "version: 0.2.0`nhariAppId: 'builtby-hariAI/PC-Manager'`nfiles:`n  - url: PC-Manager-Setup-0.2.0.cmd`n    sha512: $b64`n" -NoNewline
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
if ($node) {
    # a stick signature made for ANOTHER app (or with no app id) is refused even though it verifies
    foreach ($case in @(@('otherapp', "hariAppId: 'builtby-hariAI/HariAI'`n"), @('noappid', ''))) {
        $s = New-FakeStick ('stickbind-' + $case[0]) '0.2.0' '0.1.0'
        $inst = Join-Path $s 'Windows\PC-Manager-Setup-0.2.0.cmd'
        $sha = [Security.Cryptography.SHA512]::Create(); $b64 = [Convert]::ToBase64String($sha.ComputeHash([IO.File]::ReadAllBytes($inst)))
        $yml = Join-Path $s 'Windows\pc-manager-latest.yml'
        Set-Content -LiteralPath $yml -Value ("version: 0.2.0`n" + $case[1] + "files:`n  - url: x`n    sha512: $b64`n") -NoNewline
        $pub = (& node $js $yml (Join-Path $s 'Windows\pc-manager-latest.yml.sig')).Trim()
        $m = Get-Content (Join-Path $s 'manifest.json') -Raw | ConvertFrom-Json
        $m.apps[0] | Add-Member -NotePropertyName signature -NotePropertyValue ([pscustomobject]@{ manifest = 'Windows/pc-manager-latest.yml'; sig = 'Windows/pc-manager-latest.yml.sig' })
        $m | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $s 'manifest.json') -Encoding UTF8
        $script:HariUpdatePublicKey = $pub
        $st = Get-HariAppsState -StickRoot $s -Entries { @() }
        $r = Invoke-InstallPlan -Actions $st.Actions -Manifest $st.Manifest -StickRoot $s -Select @('pc-manager')
        $script:HariUpdatePublicKey = $realKey
        Check ('sig: stick signature bound to the wrong app refused (' + $case[0] + ')') (($r | Where-Object Id -eq 'pc-manager').Result -eq 'REFUSED' -and -not (Ran $s 'pc-manager'))
    }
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

# --- 10b quiet mode: argument parsing ---
$o = Get-HariQuietOptions -Rest @('/quiet')
Check 'quiet args: /quiet -> quiet, all apps' ($o.Quiet -and $o.Only.Count -eq 0 -and -not $o.Error)
$o = Get-HariQuietOptions -Rest @('/QUIET', '/only', 'pcm')
Check 'quiet args: case-insensitive, /only pcm' ($o.Quiet -and ($o.Only -join ',') -eq 'pc-manager' -and -not $o.Error)
$o = Get-HariQuietOptions -Rest @('/quiet', '/only:hariai')
Check 'quiet args: /only:hariai' (($o.Only -join ',') -eq 'hariai' -and -not $o.Error)
$o = Get-HariQuietOptions -Rest @('--quiet', '/only=pcm,hariai')
Check 'quiet args: --quiet and a comma list' ($o.Quiet -and ($o.Only -join ',') -eq 'pc-manager,hariai')
$o = Get-HariQuietOptions -Quiet -Only 'HariAI'
Check 'quiet args: -Quiet -Only parameters' ($o.Quiet -and ($o.Only -join ',') -eq 'hariai')
$o = Get-HariQuietOptions -Rest @('/only', 'pcm')
Check 'quiet args: /only alone implies quiet' ($o.Quiet -and -not $o.Error)
$o = Get-HariQuietOptions
Check 'quiet args: nothing given -> interactive (not quiet)' (-not $o.Quiet -and -not $o.Error)
Check 'quiet args: unknown app is an error' ((Get-HariQuietOptions -Rest @('/quiet', '/only', 'bogus')).Error -match 'unknown app')
Check 'quiet args: unknown flag is an error' ((Get-HariQuietOptions -Rest @('/quiet', '/bogus')).Error -match 'unknown argument')
Check 'quiet args: /only without value is an error' ((Get-HariQuietOptions -Rest @('/quiet', '/only')).Error -match 'needs a value')

# --- 10c quiet mode: install / skip / refuse / exit codes (fake stick, stub installers; signatures skipped only via -AllowUnsigned here) ---
function Quiet([string]$Root, $entriesList, [string[]]$Only = @(), [switch]$AllowUnsigned, [scriptblock]$Runner) {
    $ent = { $entriesList }.GetNewClosure()
    $p = @{ StickRoot = $Root; Only = $Only; Entries = $ent; NoSensors = $true; NoOpen = $true; NoCenter = $true }   # never touch the desktop from a test
    if ($AllowUnsigned) { $p.AllowUnsigned = $true }
    if ($Runner) { $p.Runner = $Runner }
    Invoke-HariQuiet @p
}
$s = New-FakeStick 'q-fresh' '0.2.0' '0.1.0'
$q = Quiet $s @() -AllowUnsigned
Check 'quiet: fresh stick installs both, exit 0' ($q.ExitCode -eq 0 -and (Ran $s 'pc-manager') -and (Ran $s 'hariai')) ($q.Lines -join ' | ')
Check 'quiet: one result line per app and a RESULT line' (($q.Lines -contains 'PC Manager: installed 0.2.0') -and ($q.Lines -contains 'HariAI: installed 0.1.0') -and $q.Lines[-1] -eq 'RESULT: OK (exit 0)') ($q.Lines -join ' | ')
Check 'quiet: installers got /S /currentuser (per-user, no admin)' ((Get-Content (Join-Path $s 'markers\pc-manager.txt') -Raw) -match '/S /currentuser')
$s = New-FakeStick 'q-skip' '0.2.0' '0.1.0'
$q = Quiet $s @((Entry 'PC Manager' '0.2.0'), (Entry 'HariAI' '0.1.0')) -AllowUnsigned
Check 'quiet: same version skipped, nothing ran, exit 0' ($q.ExitCode -eq 0 -and -not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai') -and @($q.Lines | Where-Object { $_ -like '*skipped*' }).Count -eq 2) ($q.Lines -join ' | ')
$q = Quiet $s @((Entry 'PC Manager' '0.9.0'), (Entry 'HariAI' '0.1.0')) -AllowUnsigned
Check 'quiet: newer installed is skipped (no downgrade)' ($q.ExitCode -eq 0 -and -not (Ran $s 'pc-manager'))
$s = New-FakeStick 'q-upd' '0.2.0' '0.1.0'
$q = Quiet $s @((Entry 'PC Manager' '0.1.0'), (Entry 'HariAI' '0.1.0')) -AllowUnsigned
Check 'quiet: older installed is updated, current one skipped' ($q.ExitCode -eq 0 -and (Ran $s 'pc-manager') -and -not (Ran $s 'hariai'))
$s = New-FakeStick 'q-only' '0.2.0' '0.1.0'
$q = Quiet $s @() -Only @('hariai') -AllowUnsigned
Check '/only hariai installs only HariAI' ($q.ExitCode -eq 0 -and (Ran $s 'hariai') -and -not (Ran $s 'pc-manager'))
# signature refusal: no -AllowUnsigned and these fake sticks carry no signature -> refused, NOTHING installed
$s = New-FakeStick 'q-unsigned' '0.2.0' '0.1.0'
$q = Quiet $s @()
Check 'quiet: unsigned stick refused, exit 2, nothing installed' ($q.ExitCode -eq 2 -and -not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai') -and $q.Lines[-1] -eq 'RESULT: FAILED (exit 2)') ($q.Lines -join ' | ')
Check 'quiet: refusal line names the app and the reason' (@($q.Lines | Where-Object { $_ -match '^PC Manager: REFUSED - .*signature' }).Count -eq 1) ($q.Lines -join ' | ')
# one tampered installer blocks the good one too (all-or-nothing verification)
$s = New-FakeStick 'q-tamper' '0.2.0' '0.1.0'
Add-Content -LiteralPath (Join-Path $s 'Windows\HariAI-Setup-0.1.0.cmd') -Value 'rem evil'
$q = Quiet $s @() -AllowUnsigned
Check 'quiet: tampered HariAI -> exit 2 and PC Manager is NOT installed either' ($q.ExitCode -eq 2 -and -not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai') -and @($q.Lines | Where-Object { $_ -like 'PC Manager: not installed*' }).Count -eq 1) ($q.Lines -join ' | ')
# missing app on the stick
$s = New-FakeStick 'q-noai' '0.2.0' $null
$q = Quiet $s @() -AllowUnsigned
Check 'quiet: app missing on the stick -> exit 4 (the other app still installs)' ($q.ExitCode -eq 4 -and (Ran $s 'pc-manager') -and -not (Ran $s 'hariai')) ($q.Lines -join ' | ')
$q = Invoke-HariQuiet -StickRoot (Join-Path $tmp 'no-such-stick') -Entries { @() }
Check 'quiet: no manifest -> exit 4' ($q.ExitCode -eq 4)
# a failing installer
$s = New-FakeStick 'q-fail' '0.2.0' '0.1.0'
$q = Quiet $s @() -AllowUnsigned -Runner { param($p) 7 }
Check 'quiet: installer exit code 7 -> exit 1 and a FAILED line' ($q.ExitCode -eq 1 -and @($q.Lines | Where-Object { $_ -match '^PC Manager: FAILED .*7' }).Count -eq 1) ($q.Lines -join ' | ')
# another install running
$qLock = 'HariAppsQuietTest' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$s = New-FakeStick 'q-lock' '0.2.0' '0.1.0'
$holder = [powershell]::Create()
[void]$holder.AddScript({ param($n) $m = New-Object System.Threading.Mutex($false, $n); [void]$m.WaitOne(0); Start-Sleep -Seconds 4; $m.ReleaseMutex() }).AddArgument($qLock)
$hh = $holder.BeginInvoke(); Start-Sleep -Milliseconds 1200
$q = Invoke-HariQuiet -StickRoot $s -Entries { @() } -AllowUnsigned -LockName $qLock
Check 'quiet: another install running -> exit 5, nothing ran' ($q.ExitCode -eq 5 -and -not (Ran $s 'pc-manager')) ($q.Lines -join ' | ')
[void]$holder.EndInvoke($hh); $holder.Dispose()
# quiet mode never looks at the network and never launches an app
$coreSrc = Get-Content -LiteralPath (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw
$qFn = [regex]::Match($coreSrc, '(?s)function Invoke-HariQuiet.*$').Value
Check 'quiet: code path has no network calls and no app launch' ($qFn -notmatch 'Invoke-WebRequest|Invoke-RestMethod|Get-OnlineLatest|Start-Process|-Online\b')

# --- 10d launcher -Quiet end to end (real Launcher.ps1 in a child PowerShell) ---
$fakeReg2 = Join-Path $tmp 'fake-uninstall2.json'
'[{"Key":"f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193","Hive":"user","DisplayName":"PC Manager","DisplayVersion":"0.2.0","Publisher":"Built by Hari","InstallLocation":"","UninstallString":""},{"Key":"9537b5d6-c4e0-51b8-8bc3-48879930aeb8","Hive":"user","DisplayName":"HariAI","DisplayVersion":"0.1.0","Publisher":"Built by Hari","InstallLocation":"","UninstallString":""}]' | Set-Content -LiteralPath $fakeReg2
function RunLauncher([string]$Root, [string[]]$LArgs, [string]$Reg = '') {
    if ($Reg) { $env:HARI_APPS_FAKE_UNINSTALL = $Reg }
    $out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'launcher\Launcher.ps1') -StickRoot $Root @LArgs -NoSensors -NoOpen -NoCenter 2>&1 | Out-String
    $c = $LASTEXITCODE
    Remove-Item Env:\HARI_APPS_FAKE_UNINSTALL -ErrorAction SilentlyContinue
    [pscustomobject]@{ Code = $c; Out = $out }
}
$s = New-FakeStick 'lq-ok' '0.2.0' '0.1.0'
$r = RunLauncher $s @('-LogPath', (Join-Path $tmp 'lq-ok.log'), '/quiet') $fakeReg2
Check 'launcher /quiet (cmd-style arg): already current -> exit 0, result lines printed' ($r.Code -eq 0 -and $r.Out -match 'PC Manager: skipped' -and $r.Out -match 'RESULT: OK \(exit 0\)' -and $r.Out -match 'Log: ') $r.Out
Check 'launcher /quiet: log file written with the same lines' ((Get-Content -LiteralPath (Join-Path $tmp 'lq-ok.log') -Raw) -match 'RESULT: OK')
$r = RunLauncher $s @('-LogPath', (Join-Path $tmp 'lq-ok2.log'), '-Quiet', '/only', 'pcm') $fakeReg2
Check 'launcher -Quiet /only pcm: only PC Manager mentioned' ($r.Code -eq 0 -and $r.Out -match 'PC Manager' -and $r.Out -notmatch 'HariAI:') $r.Out
'[]' | Set-Content -LiteralPath (Join-Path $tmp 'none.json')   # an EMPTY fake registry (a missing file would fall back to the real one of the PC running the test)
$s = New-FakeStick 'lq-unsigned' '0.2.0' '0.1.0'
$r = RunLauncher $s @('-LogPath', (Join-Path $tmp 'lq-un.log'), '/quiet') (Join-Path $tmp 'none.json')
Check 'launcher /quiet: unsigned installers refused, exit 2, nothing ran' ($r.Code -eq 2 -and $r.Out -match 'REFUSED' -and -not (Ran $s 'pc-manager') -and -not (Ran $s 'hariai')) $r.Out
$r = RunLauncher $s @('/quiet', '-AllowUnsigned')
Check 'launcher /quiet -AllowUnsigned: rejected, exit 3' ($r.Code -eq 3 -and -not (Ran $s 'pc-manager')) $r.Out
$r = RunLauncher $s @('/quiet', '/only', 'nope')
Check 'launcher /quiet /only nope: exit 3' ($r.Code -eq 3 -and $r.Out -match 'unknown app') $r.Out
$r = RunLauncher $s @('/bogus')
Check 'launcher unknown argument: exit 3 (no window opened)' ($r.Code -eq 3 -and $r.Out -match 'unknown argument') $r.Out
$r = RunLauncher $s @('/quiet')
Check 'launcher /quiet with no -LogPath puts the log next to the stick folder' (Test-Path -LiteralPath (Join-Path $tmp 'Hari Apps install log.txt'))

# --- 11 make-usb -DryRun writes nothing ---
$target = Join-Path $tmp 'fake-stick-target'; New-Item -ItemType Directory -Path $target | Out-Null
$fakeDist = Join-Path $tmp 'dist'; New-Item -ItemType Directory -Path $fakeDist | Out-Null
Set-Content -LiteralPath (Join-Path $fakeDist 'PC-Manager-Setup-1.0.0.exe') -Value 'stub'
$out = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $usb 'scripts\make-usb.ps1') -Target $target -DryRun -AllowUnsigned -PcmDist $fakeDist -HariAiDist @((Join-Path $tmp 'none')) -PcmGuides (Join-Path $tmp 'none') -HariAiGuides (Join-Path $tmp 'none') -IconFile (Join-Path $tmp 'none.ico') 2>&1 | Out-String
Check 'make-usb dry-run: plan shown, nothing written' (($out -match 'DRY RUN') -and (@(Get-ChildItem -LiteralPath $target -Force).Count -eq 0)) $out
Check 'make-usb dry-run: HariAI missing is a note not an error' ($out -match 'no HariAI installer')


# --- 11b make-usb: friend build only unless -IncludeHariBuild; INSTALL-WITH-AI.md goes to the stick root ---
$d2 = Join-Path $tmp 'dist2'; New-Item -ItemType Directory -Path $d2 | Out-Null
foreach ($n in 'PC-Manager-Setup-1.0.0.exe', 'HariAI-Setup-0.5.0.exe', 'HariAI-Hari-Setup-0.9.0.exe') { Set-Content -LiteralPath (Join-Path $d2 $n) -Value 'stub' }
function MakeUsb([string]$T, [switch]$Dry, [switch]$Hari) {
    $ErrorActionPreference = 'Continue'
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $usb 'scripts\make-usb.ps1'), '-Target', $T, '-AllowUnsigned', '-PcmDist', $d2, '-HariAiDist', $d2, '-PcmGuides', (Join-Path $tmp 'none'), '-HariAiGuides', (Join-Path $tmp 'none'), '-IconFile', (Join-Path $tmp 'none.ico'))
    if ($Dry) { $a += '-DryRun' }
    if ($Hari) { $a += '-IncludeHariBuild' }
    (& powershell.exe @a 2>&1 | Out-String)
}
$t2 = Join-Path $tmp 'stick-a'; New-Item -ItemType Directory -Path $t2 | Out-Null
$out = MakeUsb $t2 -Dry
Check 'make-usb: friend HariAI build planned, Hari flavour left off' ($out -match 'Windows\\HariAI-Setup-0\.5\.0\.exe' -and $out -notmatch 'Windows\\HariAI-Hari-Setup' -and $out -match 'left OFF') $out
Check 'make-usb: INSTALL-WITH-AI.md in the plan' ($out -match 'INSTALL-WITH-AI\.md\s+\[create\]') $out
$out = MakeUsb $t2 -Dry -Hari
Check 'make-usb -IncludeHariBuild: Hari flavour planned too, in its own folder' ($out -match "Hari's own build\\HariAI-Hari-Setup-0\.9\.0\.exe" -and $out -notmatch 'Windows\\HariAI-Hari-Setup' -and $out -match 'Windows\\HariAI-Setup-0\.5\.0\.exe') $out
$out = MakeUsb $t2
Check 'make-usb: real write puts the doc and the new cmd at the root' ((Test-Path -LiteralPath (Join-Path $t2 'INSTALL-WITH-AI.md')) -and ((Get-Content -LiteralPath (Join-Path $t2 'New PC - Click me.cmd') -Raw) -match '-OneClick %\*')) $out
Check 'make-usb: Hari flavour NOT copied by default and not in the manifest' (-not (Test-Path -LiteralPath (Join-Path $t2 'Hari Apps\Windows\HariAI-Hari-Setup-0.9.0.exe')) -and -not (Test-Path -LiteralPath (Join-Path $t2 "Hari Apps\Hari's own build")) -and ((Get-Content -LiteralPath (Join-Path $t2 'Hari Apps\manifest.json') -Raw) -notmatch 'Hari-Setup') -and (Test-Path -LiteralPath (Join-Path $t2 'Hari Apps\Windows\HariAI-Setup-0.5.0.exe')))
$out2 = MakeUsb $t2
Check 'make-usb: second run is idempotent (cmd and doc identical)' ($out2 -match 'INSTALL-WITH-AI\.md\s+\[already there') $out2
$t3 = Join-Path $tmp 'stick-b'; New-Item -ItemType Directory -Path $t3 | Out-Null
[void](MakeUsb $t3 -Hari)
$ownDir = Join-Path $t3 "Hari Apps\Hari's own build"
Check "make-usb -IncludeHariBuild copies it into its own folder (Hari's own build), not Windows\" ((Test-Path -LiteralPath (Join-Path $ownDir 'HariAI-Hari-Setup-0.9.0.exe')) -and -not (Test-Path -LiteralPath (Join-Path $t3 'Hari Apps\Windows\HariAI-Hari-Setup-0.9.0.exe')))
Check "make-usb: Hari's own build folder has the README" ((Get-Content -LiteralPath (Join-Path $ownDir 'README.txt') -Raw) -match "Hari's personal build\. Not for installing on this PC\.")
$m3 = Get-Content -LiteralPath (Join-Path $t3 'Hari Apps\manifest.json') -Raw; $s3 = Get-Content -LiteralPath (Join-Path $t3 'Hari Apps\Windows\SHA256SUMS.txt') -Raw
Check "make-usb: manifest.json and SHA256SUMS never reference Hari's own build" ($m3 -notmatch 'Hari-Setup|own build' -and $s3 -notmatch 'Hari-Setup|own build') ($m3 + $s3)
$launcherText = (Get-ChildItem -LiteralPath (Join-Path $t3 'Hari Apps\Launcher') -Filter *.ps1 | ForEach-Object { Get-Content -LiteralPath $_.FullName -Raw }) -join "`n"
Check "make-usb: the launcher scripts never reference Hari's own build" ($launcherText -notmatch 'own build|Hari-Setup')
$outHari = MakeUsb $t3 -Dry -Hari
Check "make-usb -IncludeHariBuild: the plan shows the own-build folder and its README" ($outHari -match "Hari's own build\\HariAI-Hari-Setup-0\.9\.0\.exe" -and $outHari -match "Hari's own build\\README\.txt") $outHari
$t4 = Join-Path $tmp 'stick-c'; New-Item -ItemType Directory -Path $t4 | Out-Null
Set-Content -LiteralPath (Join-Path $t4 'INSTALL-WITH-AI.md') -Value 'someone elses file'
$out = MakeUsb $t4
Check 'make-usb: a foreign INSTALL-WITH-AI.md is never overwritten' ($out -match 'not ours' -and (Get-Content -LiteralPath (Join-Path $t4 'INSTALL-WITH-AI.md') -Raw) -match 'someone elses') $out


# ======================= security review fixes + Hari's choices =======================
function Run51([string[]]$A, [hashtable]$Env = @{}) {
    foreach ($k in $Env.Keys) { Set-Item -LiteralPath "Env:\$k" -Value $Env[$k] }
    $o = & powershell.exe -NoProfile -ExecutionPolicy Bypass @A 2>&1 | Out-String; $c = $LASTEXITCODE
    foreach ($k in $Env.Keys) { Remove-Item -LiteralPath "Env:\$k" -ErrorAction SilentlyContinue }
    [pscustomobject]@{ Code = $c; Out = $o }
}
$ESC = [char]27; $RLO = [char]0x202E; $emptyReg = Join-Path $tmp 'empty-reg.json'; '[]' | Set-Content -LiteralPath $emptyReg
$noDesk = @('/nosensors', '/noopen', '/nocenter')   # no test may ever touch the desktop, UAC or an app

# --- 1 (critical) StickRoot default: the launcher and the root .cmd work with NO -StickRoot ---
$prof = Join-Path $tmp 'testy.json'
'{"name":"Testy","computerName":"TESTPC-9"}' | Set-Content -LiteralPath $prof
$t5 = Join-Path $tmp 'stick-nr'; New-Item -ItemType Directory -Path $t5 | Out-Null
function MakeUsb2([string]$T, [string[]]$Extra = @()) {
    $ErrorActionPreference = 'Continue'
    $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $usb 'scripts\make-usb.ps1'), '-Target', $T, '-AllowUnsigned', '-PcmDist', $d2, '-HariAiDist', $d2, '-PcmGuides', (Join-Path $tmp 'none'), '-HariAiGuides', (Join-Path $tmp 'none'), '-IconFile', (Join-Path $tmp 'none.ico')) + $Extra
    (& powershell.exe @a 2>&1 | Out-String)
}
$mk = MakeUsb2 $t5 @('-Profile', $prof)
$launcher5 = Join-Path $t5 'Hari Apps\Launcher\Launcher.ps1'
$regOk = Join-Path $tmp 'reg-ok.json'
'[{"Key":"f2ecb1fc-bd50-5ca5-8d8e-4a29d345d193","Hive":"user","DisplayName":"PC Manager","DisplayVersion":"1.0.0","Publisher":"Built by Hari"},{"Key":"9537b5d6-c4e0-51b8-8bc3-48879930aeb8","Hive":"user","DisplayName":"HariAI","DisplayVersion":"0.5.0","Publisher":"Built by Hari"}]' | Set-Content -LiteralPath $regOk
Push-Location $tmp   # a different working folder on purpose
$r = Run51 (@('-File', $launcher5, '-DryRun', '-NoGui', '-Offline', '-AllowUnsigned', '-LogPath', (Join-Path $tmp 'nr1.log')) + $noDesk) @{ HARI_APPS_FAKE_UNINSTALL = $emptyReg }
Check 'no -StickRoot: launcher -DryRun -NoGui (the non-quiet dry-run path) works' ($r.Code -eq 0 -and $r.Out -match 'PC Manager\s+Install' -and $r.Out -match 'dry-run') $r.Out
$r = Run51 (@('-File', $launcher5, '/quiet', '/dryrun', '-LogPath', (Join-Path $tmp 'nr2.log'))) @{ HARI_APPS_FAKE_UNINSTALL = $emptyReg }
Check 'no -StickRoot: launcher /quiet /dryrun finds the stick (unsigned -> exit 2 REFUSED, not a path error)' ($r.Code -eq 2 -and $r.Out -match 'REFUSED - .*signature' -and $r.Out -notmatch 'launcher error') $r.Out
$r = Run51 (@('-File', $launcher5, '/quiet', '-LogPath', (Join-Path $tmp 'nr3.log'))) @{ HARI_APPS_FAKE_UNINSTALL = $regOk }
Check 'no -StickRoot: launcher /quiet works (already current -> exit 0)' ($r.Code -eq 0 -and $r.Out -match 'skipped' -and $r.Out -match 'RESULT: OK') $r.Out
$cmd5 = Join-Path $t5 'New PC - Click me.cmd'
# the Click me files run the REAL one-click flow, so every test of them points it at an empty fake tree (never this PC) and switches the desktop steps off
$emptyHome = Join-Path $tmp 'oc-empty-home'; New-Item -ItemType Directory -Path $emptyHome, (Join-Path $tmp 'oc-empty-pf'), (Join-Path $tmp 'oc-empty-pd') -Force | Out-Null
$emptyRoots = Join-Path $tmp 'oc-empty-roots.json'
(@{ User = $emptyHome; Pf = (Join-Path $tmp 'oc-empty-pf'); Pd = (Join-Path $tmp 'oc-empty-pd'); ShortcutDirs = @(); StartMenuPrograms = ''; StartupDir = ''; RunKey = ''; ApprovedKey = ''; Docs = (Join-Path $tmp 'oc-empty-docs') } | ConvertTo-Json) | Set-Content -LiteralPath $emptyRoots
$emptyTasks = Join-Path $tmp 'oc-empty-tasks.json'; '[]' | Set-Content -LiteralPath $emptyTasks
$ocEnv = @{ HARI_APPS_TEST_ROOTS = $emptyRoots; HARI_APPS_TEST_TASKS = $emptyTasks; HARI_APPS_TEST_PROCS = $emptyTasks }
$r = Run51 @('-Command', "& '$cmd5' /quiet /dryrun; exit `$LASTEXITCODE") (@{ HARI_APPS_FAKE_UNINSTALL = $emptyReg } + $ocEnv)
Check 'root .cmd /quiet /dryrun works with no -StickRoot (unsigned stick: exit 2, nothing installed)' ($r.Code -eq 2 -and $r.Out -match 'REFUSED' -and $r.Out -notmatch 'launcher error|not found') $r.Out
$r = Run51 @('-Command', "& '$cmd5' /quiet /nosensors /noopen /nocenter; exit `$LASTEXITCODE") (@{ HARI_APPS_FAKE_UNINSTALL = $regOk } + $ocEnv)
Check 'root .cmd /quiet works with no -StickRoot (already current, no old app -> exit 0)' ($r.Code -eq 0 -and $r.Out -match 'RESULT: OK') $r.Out
$r = Run51 @('-Command', "& '$cmd5' -NoGui /dryrun; exit `$LASTEXITCODE") (@{ HARI_APPS_FAKE_UNINSTALL = $emptyReg } + $ocEnv)
Check 'root .cmd -NoGui /dryrun works with no -StickRoot (unsigned stick: refused before anything is touched)' ($r.Code -eq 2 -and $r.Out -match 'stopped before changing anything') $r.Out
Pop-Location
Check 'launcher: StickRoot is computed in the body, the param default is empty' ((Get-Content -LiteralPath (Join-Path $usb 'launcher\Launcher.ps1') -Raw) -match "\[string\]\`$StickRoot = ''" -and (Get-Content -LiteralPath (Join-Path $usb 'launcher\Launcher.ps1') -Raw) -notmatch 'StickRoot = \(Split-Path')

# --- 2 one read of the signed manifest ---
$sandbox = Join-Path $tmp 'sig1'; New-Item -ItemType Directory -Path $sandbox | Out-Null
$ym = Join-Path $sandbox 'm.yml'; Set-Content -LiteralPath $ym -Value "version: 0.2.0`nhariAppId: 'builtby-hariAI/PC-Manager'`n" -NoNewline
$ys = $ym + '.sig'
if ($node) {
    $sigPub = (& node $signerJs $onKey $ym $ys).Trim()
    $vm = Read-HariVerifiedManifest $ym $ys $sigPub -OnVerified { Set-Content -LiteralPath $ym -Value "version: 9.9.9`nhariAppId: 'evil/evil'`n" -NoNewline }
    Check 'manifest read once: text comes from the verified bytes even if the file is swapped right after verification' ($vm.Ok -and $vm.Text -match 'version: 0\.2\.0' -and $vm.Text -notmatch '9\.9\.9') $vm.Text
    Set-Content -LiteralPath $ym -Value "version: 0.2.0`nhariAppId: 'builtby-hariAI/PC-Manager'`n" -NoNewline
    $bom = [byte[]](0xEF, 0xBB, 0xBF) + [Text.Encoding]::UTF8.GetBytes("version: 0.2.0`n"); [IO.File]::WriteAllBytes($ym, $bom)
    $null = & node $signerJs $onKey $ym $ys
    $vm = Read-HariVerifiedManifest $ym $ys $sigPub
    Check 'manifest read once: UTF-8 with BOM decodes and the first line still parses' ($vm.Ok -and $vm.Text -match '(?m)^version: 0\.2\.0')
}
$coreSrc2 = Get-Content -LiteralPath (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw
foreach ($fn in 'Test-SignedRelease', 'Get-OnlineInstaller') {
    $body = [regex]::Match($coreSrc2, "(?s)function $fn .*?\r?\n\}\r?\n").Value
    Check "manifest read once: $fn has no second Get-Content read" ($body.Length -gt 200 -and $body -notmatch 'Get-Content|ReadAllText\(\$mf|ReadAllText\(\$yml')
}

# --- signed fake stick (test key) for the staging / quiet tests ---
function New-SignedStick([string]$Name, [string]$PcmVer = '0.2.0', [string]$AiVer = '0.1.0') {
    $root = New-FakeStick $Name $PcmVer $AiVer
    $m = Get-Content (Join-Path $root 'manifest.json') -Raw | ConvertFrom-Json
    foreach ($app in $m.apps) {
        $inst = Join-Path $root ($app.file -replace '/', '\')
        $b = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash([IO.File]::ReadAllBytes($inst)))
        $y = Join-Path $root ('Windows\' + $app.id + '-latest.yml')
        Set-Content -LiteralPath $y -Value "version: $($app.version)`nhariAppId: '$($app.repo)'`nfiles:`n  - url: x`n    sha512: $b`n" -NoNewline
        $script:signedPub = (& node $signerJs $onKey $y ($y + '.sig')).Trim()
        $app | Add-Member -NotePropertyName signature -NotePropertyValue ([pscustomobject]@{ manifest = ('Windows/' + $app.id + '-latest.yml'); sig = ('Windows/' + $app.id + '-latest.yml.sig') })
    }
    $m | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $root 'manifest.json') -Encoding UTF8
    $root
}
$runsRoot = Join-Path $tmp 'runs'
$hooks = $null
function NewHooks { $h = @{ Calls = (New-Object System.Collections.ArrayList) }; $h }
if ($node) {
    $ss = New-SignedStick 'signed-q'
    $script:HariUpdatePublicKey = $signedPub
    $pcmExe = Join-Path $tmp 'fakeapp\PC Manager.exe'; $aiExe = Join-Path $tmp 'fakeapp\HariAI.exe'
    New-Item -ItemType Directory -Path (Join-Path $tmp 'fakeapp') -Force | Out-Null; Set-Content $pcmExe 'x'; Set-Content $aiExe 'x'
    $calls = New-Object System.Collections.ArrayList
    $post = @{
        Elevated = $false
        ExeResolver = { param($id) if ($id -eq 'pc-manager') { $pcmExe } else { $aiExe } }.GetNewClosure()
        SupportProbe = { param($e) $true }
        SensorRunner = { param($e) [void]$calls.Add("sensors:$e"); [pscustomobject]@{ Outcome = 'on'; ExitCode = 0 } }.GetNewClosure()
        Centerer = { param($n) [void]$calls.Add('center:' + ($n -join '+')); [pscustomobject]@{ Ok = $true; Detail = 'centered' } }.GetNewClosure()
        Opener = { param($e) [void]$calls.Add("open:$e") }.GetNewClosure()
    }
    $seen = New-Object System.Collections.ArrayList
    $runner = { param($p) [void]$seen.Add([pscustomobject]@{ Path = $p; Exists = (Test-Path -LiteralPath $p); Sha = (Get-FileSha256 $p); Dir = (Split-Path -Parent $p) }); 0 }.GetNewClosure()
    $q = Invoke-HariQuiet -StickRoot $ss -Entries { @() } -Runner $runner -Post $post -TempRoot $runsRoot
    Check 'staged: both installers installed from a signed stick, exit 0' ($q.ExitCode -eq 0 -and $seen.Count -eq 2) ($q.Lines -join ' | ')
    Check 'staged: the runner got a COPY under the per-run folder, not the stick file' (@($seen | Where-Object { $_.Path.StartsWith($runsRoot, 'OrdinalIgnoreCase') -and -not $_.Path.StartsWith($ss, 'OrdinalIgnoreCase') -and (Split-Path -Leaf $_.Dir) -match '^[0-9a-f]{32}$' }).Count -eq 2) (($seen | ForEach-Object Path) -join ';')
    $mm = Get-Content (Join-Path $ss 'manifest.json') -Raw | ConvertFrom-Json
    Check 'staged: what ran is byte-identical to the manifest sha256' (@($seen | Where-Object { $_.Sha -in @($mm.apps | ForEach-Object { $_.sha256 }) }).Count -eq 2)
    Check 'staged: the private run folder is deleted afterwards' (@(Get-ChildItem -LiteralPath $runsRoot -ErrorAction SilentlyContinue).Count -eq 0)
    Check 'post: order is sensors, centre, open both; one line each' ((($calls -join ',') -match '^sensors:.*PC Manager\.exe,center:PC Manager\+HariAI,open:.*PC Manager\.exe,open:.*HariAI\.exe$') -and ($q.Lines -contains 'sensors: on') -and ($q.Lines -contains 'desktop icons: centered') -and ($q.Lines -contains 'opened: PC Manager, HariAI')) (($calls -join ',') + ' | ' + ($q.Lines -join ' | '))
    Check 'post: the RESULT line stays last' ($q.Lines[-1] -eq 'RESULT: OK (exit 0)')

    # TOCTOU on the staging function itself
    $app0 = (Get-Content (Join-Path $ss 'manifest.json') -Raw | ConvertFrom-Json).apps[0]
    $rd = New-HariRunDir -TempRoot $runsRoot
    $g = Initialize-HariStagedInstaller -StickRoot $ss -App $app0 -RunDir $rd -AfterCopy { param($c) Add-Content -LiteralPath $c -Value 'rem evil' }
    Check 'toctou: a copy changed after copying is refused (verified on the COPY)' (-not $g.Ok -and $g.Reason -match 'sha256') $g.Reason
    Remove-HariRunDir $rd
    $rd = New-HariRunDir -TempRoot $runsRoot
    $stickFile = Join-Path $ss ($app0.file -replace '/', '\')
    $g = Initialize-HariStagedInstaller -StickRoot $ss -App $app0 -RunDir $rd -AfterCopy { Add-Content -LiteralPath $stickFile -Value 'rem evil' }
    Check 'toctou: the stick file changed after the copy does not matter, the verified copy is what runs' ($g.Ok -and (Get-FileSha256 $g.Path) -eq $app0.sha256 -and $g.Path -ne $stickFile)
    Remove-HariRunDir $rd
    # a swapped stick file before the copy is caught
    $ss2 = New-SignedStick 'signed-q2'; $script:HariUpdatePublicKey = $signedPub
    Add-Content -LiteralPath (Join-Path $ss2 'Windows\HariAI-Setup-0.1.0.cmd') -Value 'rem evil'
    $seen.Clear(); $calls.Clear()
    $q = Invoke-HariQuiet -StickRoot $ss2 -Entries { @() } -Runner $runner -Post $post -TempRoot $runsRoot
    Check 'staged: a tampered installer still refuses everything (exit 2), nothing ran, no post step' ($q.ExitCode -eq 2 -and $seen.Count -eq 0 -and $calls.Count -eq 0 -and @(Get-ChildItem -LiteralPath $runsRoot -ErrorAction SilentlyContinue).Count -eq 0) ($q.Lines -join ' | ')

    # --- 4 real quiet dry run ---
    $ss3 = New-SignedStick 'signed-q3'; $script:HariUpdatePublicKey = $signedPub
    $seen.Clear(); $calls.Clear()
    $q = Invoke-HariQuiet -StickRoot $ss3 -Entries { @() } -Runner $runner -Post $post -TempRoot $runsRoot -DryRun
    Check 'quiet dry run: verifies, prints the plan, installs nothing, exit 0' ($q.ExitCode -eq 0 -and $seen.Count -eq 0 -and $calls.Count -eq 0 -and -not (Ran $ss3 'pc-manager') -and ($q.Lines -join '|') -match 'would install 0\.2\.0' -and ($q.Lines -join '|') -match 'DRY RUN' -and ($q.Lines -join '|') -match 'after install: turn on PC Manager sensors' -and $q.Lines[-1] -eq 'RESULT: OK (exit 0)') ($q.Lines -join ' | ')
    Check 'quiet dry run: no private folder was even created' (-not (Test-Path -LiteralPath $runsRoot) -or @(Get-ChildItem -LiteralPath $runsRoot).Count -eq 0)
    $ssBad = New-SignedStick 'signed-q4'; $script:HariUpdatePublicKey = $signedPub
    Add-Content -LiteralPath (Join-Path $ssBad 'Windows\PC-Manager-Setup-0.2.0.cmd') -Value 'rem evil'
    $q = Invoke-HariQuiet -StickRoot $ssBad -Entries { @() } -DryRun -TempRoot $runsRoot
    Check 'quiet dry run: a tampered installer is REFUSED (exit 2)' ($q.ExitCode -eq 2)

    # --- post-install variants ---
    function PostRun([hashtable]$Over = @{}, [string[]]$Ids = @('pc-manager', 'hariai'), [switch]$NoS, [switch]$NoO, [switch]$NoC, [string]$Welcome = '', [string]$WDir = '') {
        $calls.Clear(); $p = @{} + $post; foreach ($k in $Over.Keys) { $p[$k] = $Over[$k] }
        Invoke-HariPostInstall -InstalledIds $Ids -NoSensors:$NoS -NoOpen:$NoO -NoCenter:$NoC -WelcomeName $Welcome -WelcomeDir $WDir @p
    }
    $r = PostRun @{ SensorRunner = { param($e) [void]$calls.Add('sensors'); [pscustomobject]@{ Outcome = 'declined'; ExitCode = 1223 } }.GetNewClosure() }
    Check 'sensors: UAC declined -> skipped with a note, apps still opened, never a failure' ($r.Sensors -eq 'skipped' -and ($r.Lines -join '|') -match 'sensors: skipped \(the Windows approval was declined' -and ($calls -join ',') -match 'open:')
    $r = PostRun @{ SensorRunner = { param($e) [pscustomobject]@{ Outcome = 'failed'; ExitCode = 5 } } }
    Check 'sensors: failed is reported as failed' ($r.Sensors -eq 'failed' -and ($r.Lines -join '|') -match 'sensors: failed \(exit 5\)')
    $r = PostRun @{ SensorRunner = { param($e) [pscustomobject]@{ Outcome = 'timeout'; ExitCode = $null } } }
    Check 'sensors: timeout is reported as failed' ($r.Sensors -eq 'failed' -and ($r.Lines -join '|') -match 'timed out')
    $r = PostRun @{ SensorRunner = { param($e) throw 'boom' } }
    Check 'sensors: a throwing runner is failed, the rest still runs' ($r.Sensors -eq 'failed' -and $r.Opened.Count -eq 2)
    $r = PostRun -NoS
    Check '/nosensors: runner never called' ($r.Sensors -eq 'skipped' -and -not ($calls -join ',').Contains('sensors:') -and ($r.Lines -join '|') -match 'sensors: skipped \(/nosensors\)')
    $r = PostRun @{ SupportProbe = { param($e) $false } }
    Check 'sensors: an older PC Manager without the switch is skipped with a note (switch never run)' ($r.Sensors -eq 'skipped' -and ($r.Lines -join '|') -match 'no --setup-sensors' -and -not ($calls -join ',').Contains('sensors:'))
    $r = PostRun @{ ExeResolver = { param($id) '' } }
    Check 'sensors/open: exe not found -> notes, no crash' ($r.Sensors -eq 'skipped' -and ($r.Lines -join '|') -match 'not found')
    $r = PostRun -Ids @('hariai')
    Check 'sensors: only PC Manager has sensors (HariAI alone prints no sensors line)' (($r.Lines -join '|') -notmatch 'sensors' -and $r.Opened.Count -eq 1)
    $r = PostRun -NoO
    Check '/noopen: nothing opened' ($r.Opened.Count -eq 0 -and -not ($calls -join ',').Contains('open:') -and ($r.Lines -join '|') -match 'open: skipped \(/noopen\)')
    $r = PostRun -NoC
    Check '/nocenter: centerer never called' (-not ($calls -join ',').Contains('center:') -and ($r.Lines -join '|') -match 'desktop icons: skipped \(/nocenter\)')
    $r = PostRun @{ Centerer = { param($n) [pscustomobject]@{ Ok = $false; Detail = "shortcuts`nnot found" } } }
    Check 'centre: failure is a note, apps still open' (($r.Lines -join '|') -match 'desktop icons: left as they are \(shortcuts not found\)' -and $r.Opened.Count -eq 2)
    $r = PostRun @{ Centerer = { param($n) throw 'explorer gone' } }
    Check 'centre: a throwing centerer is a note, never a failure' (($r.Lines -join '|') -match 'left as they are' -and $r.Opened.Count -eq 2)
    $r = PostRun @{ Elevated = $true }
    Check 'open: an elevated launcher never opens apps (they must open normal, not elevated)' ($r.Opened.Count -eq 0 -and ($r.Lines -join '|') -match 'administrator')
    $r = PostRun @{ Opener = { param($e) throw 'cannot start' } }
    Check 'open: a failing app start is a note' (($r.Lines -join '|') -match 'could not open')
    $wd = Join-Path $tmp 'welcome1'
    $r = PostRun -Welcome 'Testy' -WDir $wd
    Check 'welcome.json: {"name":"..."} is written before the apps open' ((Get-Content -LiteralPath (Join-Path $wd 'welcome.json') -Raw) -eq '{"name":"Testy"}')
    # the default resolver finds the app exe from the uninstall entry (electron-builder writes no InstallLocation)
    $instDir = Join-Path $tmp 'Programs\PC Manager'; New-Item -ItemType Directory -Path $instDir -Force | Out-Null; Set-Content (Join-Path $instDir 'PC Manager.exe') 'x'
    $ent = { @((Entry 'PC Manager 0.2.0' '0.2.0' $KEYS['PC Manager'] 'Built by Hari' 'user' ('"' + (Join-Path $instDir 'Uninstall PC Manager.exe') + '" /currentuser'))) }.GetNewClosure()
    $calls.Clear()
    $r = Invoke-HariPostInstall -InstalledIds @('pc-manager') -Entries $ent -NoSensors -NoCenter -Elevated $false -Opener { param($e) [void]$calls.Add("open:$e") }
    Check 'post: default resolver finds the exe from the uninstall string' (($calls -join ',') -eq ('open:' + (Join-Path $instDir 'PC Manager.exe'))) ($calls -join ',')
    # install fails -> no post
    $seen.Clear(); $calls.Clear()
    $ss5 = New-SignedStick 'signed-q5'; $script:HariUpdatePublicKey = $signedPub
    $q = Invoke-HariQuiet -StickRoot $ss5 -Entries { @() } -Runner { param($p) 7 } -Post $post -TempRoot $runsRoot
    Check 'post: a failed installer (exit 1) runs no sensors/centre/open step' ($q.ExitCode -eq 1 -and $calls.Count -eq 0)
    # up-to-date -> nothing installed -> no post, no welcome
    $q = Invoke-HariQuiet -StickRoot $ss5 -Entries { @((Entry 'PC Manager' '0.2.0'), (Entry 'HariAI' '0.1.0')) } -Post $post -TempRoot $runsRoot
    Check 'post: nothing installed (all current) -> no post step' ($q.ExitCode -eq 0 -and $calls.Count -eq 0)
    $script:HariUpdatePublicKey = $realKey
}

# real process test of the sensor runner: stub .cmd exit codes (hidden window, no console flash)
$stubDir = Join-Path $tmp 'sensorstub'; New-Item -ItemType Directory -Path $stubDir | Out-Null
foreach ($pair in @(@('ok', 0, 'on'), @('no', 1223, 'declined'), @('old', 2, 'declined'), @('bad', 5, 'failed'))) {
    $f = Join-Path $stubDir ($pair[0] + '.cmd'); Set-Content -LiteralPath $f -Value "@echo off`r`necho %* > `"$stubDir\$($pair[0]).args`"`r`nexit /b $($pair[1])" -Encoding ASCII
}
Check 'sensor runner: source starts the exe with --setup-sensors and waits (3 minute default)' ((Get-Content (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw) -match "'--setup-sensors'" -and (Get-Content (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw) -match 'TimeoutSec = 180')
$sr = @{}
foreach ($k in 'ok', 'no', 'old', 'bad') { $sr[$k] = Invoke-HariSensorSetup -Exe (Join-Path $stubDir "$k.cmd") -TimeoutSec 60 -Hidden }
Check 'sensor runner: exit 0 = on, 1223 and 2 (older builds) = declined, other = failed' ($sr.ok.Outcome -eq 'on' -and $sr.no.Outcome -eq 'declined' -and $sr.old.Outcome -eq 'declined' -and $sr.bad.Outcome -eq 'failed' -and (Get-Content (Join-Path $stubDir 'ok.args') -Raw) -match '--setup-sensors')
$slow = Join-Path $stubDir 'slow.cmd'; Set-Content -LiteralPath $slow -Value "@echo off`r`nping -n 12 127.0.0.1 >nul" -Encoding ASCII
Check 'sensor runner: too slow -> timeout (process killed)' ((Invoke-HariSensorSetup -Exe $slow -TimeoutSec 1 -Hidden).Outcome -eq 'timeout')
# the whole tree dies on a timeout (a late Yes on the Windows prompt must not install anything): the stub's child (a marked ping) is gone too
$tree = Join-Path $stubDir 'tree.cmd'; Set-Content -LiteralPath $tree -Value "@echo off`r`nping -n 47 127.0.0.1 >nul" -Encoding ASCII
$tr = Invoke-HariSensorSetup -Exe $tree -TimeoutSec 2 -Hidden
Start-Sleep -Milliseconds 800
$left = @(Get-CimInstance Win32_Process -Filter "Name='PING.EXE'" | Where-Object { $_.CommandLine -match 'ping -n 47 ' })
$left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Check 'sensor runner: on timeout the whole process tree is killed, not just the app' ($tr.Outcome -eq 'timeout' -and $left.Count -eq 0)
# desktop centring: the exit code of the child process comes through on Windows PowerShell 5.1 (Start-Process -PassThru leaves it empty without a cached handle)
$dc = @{}
foreach ($n in 0, 3, 5) { $f = Join-Path $stubDir "dc$n.ps1"; Set-Content -LiteralPath $f -Value "param([string]`$Names)`r`nexit $n" -Encoding ASCII; $dc[$n] = Invoke-HariDesktopCenter -ScriptPath $f -TimeoutSec 30 }
Check 'desktop centre: exit 0 = ok, 3 = shortcuts not found, other = exit N (the code is not lost)' ($dc[0].Ok -and $dc[0].Detail -eq 'centered' -and -not $dc[3].Ok -and $dc[3].Detail -match 'not found' -and -not $dc[5].Ok -and $dc[5].Detail -match '^exit 5')

# switch probe (older builds have no --setup-sensors)
$pdir = Join-Path $tmp 'probe\PCM'; New-Item -ItemType Directory -Path (Join-Path $pdir 'resources') -Force | Out-Null
Set-Content (Join-Path $pdir 'PC Manager.exe') 'x'
Check 'probe: no asar -> unsupported' (-not (Test-HariSensorSwitchSupported (Join-Path $pdir 'PC Manager.exe')))
[IO.File]::WriteAllBytes((Join-Path $pdir 'resources\app.asar'), [Text.Encoding]::ASCII.GetBytes('....old build....'))
Check 'probe: asar without the switch -> unsupported' (-not (Test-HariSensorSwitchSupported (Join-Path $pdir 'PC Manager.exe')))
$big = New-Object byte[] (1MB + 50); $nd = [Text.Encoding]::ASCII.GetBytes("--setup-sensors"); [Array]::Copy($nd, 0, $big, 1MB - 6, $nd.Length)   # straddles the 1 MB read boundary
[IO.File]::WriteAllBytes((Join-Path $pdir 'resources\app.asar'), $big)
Check 'probe: asar with the switch (across a read boundary) -> supported' (Test-HariSensorSwitchSupported (Join-Path $pdir 'PC Manager.exe'))

# desktop centring: the IFolderView part is never run by tests; check the script and the wiring only
$cs = Get-Content -LiteralPath (Join-Path $usb 'launcher\Center-DesktopIcons.ps1') -Raw
Check 'center script: IFolderView SelectAndPositionItems, work area of the primary screen, auto-arrange only turned off if it was on' ($cs -match 'SelectAndPositionItems' -and $cs -match 'PrimaryScreen\.WorkingArea' -and $cs -match 'if \(auto == 0\)' -and $cs -match 'SetProcessDPIAware')
Check 'center script: parses, and moves only the named items (default PC Manager + HariAI)' ($null -ne [scriptblock]::Create($cs) -and $cs -match "'HariAI,PC Manager'" -and $cs -match 'foreach \(var want in names\)')
Check 'center: the launcher runs it STA in Windows PowerShell 5.1 by full path' ((Get-Content (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw) -match "'-STA'" -and (Get-Content (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw) -match 'WindowsPowerShell\\v1\.0\\powershell\.exe')
Check 'center: make-usb copies the script with the launcher' (Test-Path -LiteralPath (Join-Path $t5 'Hari Apps\Launcher\Center-DesktopIcons.ps1'))

# --- 4b quiet: other GUI-only switches are rejected (exit 3) ---
foreach ($sw in '-NoGui', '-WithHariAI', '-Offline') {
    $r = Run51 (@('-File', $launcher5, '/quiet', $sw) + $noDesk) @{ HARI_APPS_FAKE_UNINSTALL = $regOk }
    Check "quiet: $sw is rejected with exit 3" ($r.Code -eq 3 -and $r.Out -match 'not allowed in quiet mode') $r.Out
}
$o = Get-HariQuietOptions -Rest @('/quiet', '/dryrun', '/nosensors', '/NoOpen', '/nocenter', '/force')
Check 'quiet args: /dryrun /nosensors /noopen /nocenter /force parse' ($o.DryRun -and $o.NoSensors -and $o.NoOpen -and $o.NoCenter -and $o.Force -and -not $o.Error)
Check 'quiet args: a value on a flag is an error' ((Get-HariQuietOptions -Rest @('/quiet', '/noopen=1')).Error -match 'takes no value')

# --- 7 exit 6, PowerShell 7, drive root, full 5.1 path ---
$r = Run51 @('-File', $launcher5, '/quiet') @{ HARI_APPS_FAKE_UNINSTALL = $regOk; HARI_APPS_FAKE_ERROR = "kaboom`nRESULT: OK (exit 0)$ESC[2J" }
Check 'quiet: an unexpected error is exit 6 "launcher error" (not 1), message sanitised to one line' ($r.Code -eq 6 -and $r.Out -match 'RESULT: FAILED \(exit 6\) - launcher error: kaboom' -and @($r.Out -split "`r?`n" | Where-Object { $_ -match '^RESULT:' }).Count -eq 1 -and $r.Out -notmatch "\x1b") $r.Out
$r = Run51 @('-File', $launcher5, '/quiet', '-StickRoot', (Join-Path $tmp 'no\such\stick'))
Check 'quiet: a missing stick folder is exit 4, not 6' ($r.Code -eq 4) $r.Out
$r = Run51 @('-File', $launcher5, '/quiet') @{ HARI_APPS_FAKE_EDITION = 'Core' }
Check 'PowerShell 7 (Core) is refused with a clear message, exit 6' ($r.Code -eq 6 -and $r.Out -match 'needs Windows PowerShell 5\.1' -and $r.Out -match 'WindowsPowerShell\\v1\.0\\powershell\.exe') $r.Out
$ls = Get-Content (Join-Path $usb 'launcher\Launcher.ps1') -Raw
Check 'PowerShell 7 check runs before the core is dot-sourced' ($ls.IndexOf("-eq 'Core'") -gt 0 -and $ls.IndexOf("-eq 'Core'") -lt $ls.IndexOf("HariApps.Core.ps1')"))
Check 'parent-or-self: drive root, folder, trailing slash' ((Get-HariParentOrSelf 'C:\') -eq 'C:\' -and (Get-HariParentOrSelf 'C:\a b') -eq 'C:\' -and (Get-HariParentOrSelf 'C:\a b\') -eq 'C:\' -and (Get-HariParentOrSelf 'C:\x\y') -eq 'C:\x')
Check 'quiet log path: a drive root does not throw (falls back or writes at the root)' ($null -ne (Resolve-HariQuietLogPath 'Q:\' (Join-Path $tmp 'fallback\q.log')))
$letter = 'RSTUVWXYZ'.ToCharArray() | Where-Object { -not (Test-Path -LiteralPath "$($_):\") } | Select-Object -First 1
if ($letter) {
    $dr = Join-Path $tmp 'driveroot'; New-Item -ItemType Directory -Path $dr | Out-Null
    Copy-Item -LiteralPath (Join-Path $t5 'Hari Apps\manifest.json') -Destination $dr
    Copy-Item -LiteralPath (Join-Path $t5 'Hari Apps\Windows') -Destination (Join-Path $dr 'Windows') -Recurse
    & subst.exe "$($letter):" $dr
    try {
        $r = Run51 (@('-File', $launcher5, '/quiet', '-StickRoot', "$($letter):\")) @{ HARI_APPS_FAKE_UNINSTALL = $regOk }
        Check '-StickRoot E:\ (a drive root) works' ($r.Code -eq 0 -and $r.Out -match 'RESULT: OK' -and $r.Out -notmatch 'launcher error') $r.Out
        Check 'drive root: the log is written at the root' (Test-Path -LiteralPath (Join-Path $dr 'Hari Apps install log.txt'))
    } finally { & subst.exe "$($letter):" /D | Out-Null }
}
$cmdText = Get-Content -LiteralPath (Join-Path $usb 'scripts\make-usb.ps1') -Raw
Check 'docs/cmd: 5.1 full path in the cmd and in INSTALL-WITH-AI.md' ($cmdText.Contains('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe') -and ((Get-Content (Join-Path $usb 'INSTALL-WITH-AI.md') -Raw) -match [regex]::Escape('%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe')))

# --- 8 big version numbers ---
Check 'ver: a 30-digit major does not throw and sorts above 1' ((Compare-HariVersion '999999999999999999999999999999.0.0' '1.0.0') -eq 1)
Check 'ver: huge pre-release number compares numerically' ((Compare-HariVersion '1.0.0-beta.99999999999999999999' '1.0.0-beta.2') -eq 1 -and (Compare-HariVersion '1.0.0-beta.99999999999999999998' '1.0.0-beta.99999999999999999999') -eq -1)
Check 'ver: leading zeros equal' ((Compare-HariVersion '1.02.0' '1.2.0') -eq 0)

# --- 6 who counts as our app ---
Check 'identity: the hardcoded GUIDs equal electron-builder''s v5 UUID of the appIds' ((ConvertTo-HariAppGuid 'com.builtbyhari.pcmanager') -eq $KEYS['PC Manager'] -and (ConvertTo-HariAppGuid 'com.builtbyhari.hariai') -eq $KEYS['HariAI'])
$pcmApp = [pscustomobject]@{ id = 'pc-manager' }
function Found($entry) { (Find-HariApp $pcmApp ({ @($entry) }.GetNewClosure())) }
Check 'identity: Huawei "PC Manager" (other key, other publisher) is NOT ours' (-not (Found (Entry 'PC Manager' '1.0' 'HuaweiPCManager' 'Huawei Technologies')).Installed)
Check 'identity: a spoofed key named like our app but another key is not ours' (-not (Found (Entry 'PC Manager' '9.9.9' 'spoof')).Installed)
Check 'identity: right name and key but a foreign publisher is not ours' (-not (Found (Entry 'PC Manager' '0.2.0' $null 'Evil Corp')).Installed)
Check 'identity: right key and publisher in the MACHINE hive is not the per-user install' (-not (Found (Entry 'PC Manager' '0.2.0' $null 'Built by Hari' 'machine')).Installed)
Check 'identity: our own key + publisher is found' ((Found (Entry 'PC Manager 0.2.0-beta.3' '0.2.0-beta.3' $KEYS['PC Manager'])).Installed)
$unk = Found (Entry 'PC Manager' 'garbage')
Check 'identity: an unreadable DisplayVersion on our own key is "unknown", flagged' ($unk.Installed -and -not $unk.VersionKnown)
$actUnk = Get-AppAction -App ([pscustomobject]@{ id = 'pc-manager'; name = 'PC Manager'; file = 'Windows/PC-Manager-Setup-1.0.0.exe'; version = '1.0.0' }) -Installed $unk -StickRoot (Join-Path $t5 'Hari Apps')
Check 'identity: unknown version -> Update with VersionUnknown (loud, not silent)' ($actUnk.Status -eq 'Update' -and $actUnk.VersionUnknown -and $actUnk.Message -match 'could not be read')
$s6 = New-FakeStick 'ident' '0.2.0' '0.1.0'
$q = Quiet $s6 @((Entry 'PC Manager' '0.9.0' 'HuaweiPCManager' 'Huawei Technologies')) -AllowUnsigned -Only @('pc-manager')
Check 'identity: a look-alike newer "PC Manager" does not stop our install' ($q.ExitCode -eq 0 -and (Ran $s6 'pc-manager')) ($q.Lines -join ' | ')
$s7 = New-FakeStick 'ident2' '0.2.0' '0.1.0'
$q = Quiet $s7 @((Entry 'PC Manager' 'garbage')) -AllowUnsigned -Only @('pc-manager')
Check 'identity: our own entry with an unreadable version is replaced and says so' ($q.ExitCode -eq 0 -and (Ran $s7 'pc-manager') -and ($q.Lines -join '|') -match 'version could not be read') ($q.Lines -join ' | ')
Check 'identity: the manifest''s uninstallName/exe are no longer used to find the app' ((Get-Content (Join-Path $usb 'launcher\HariApps.Core.ps1') -Raw) -notmatch 'app\.uninstallName|app\.exe\b')

# --- 5 manifest text is sanitised before printing ---
$st = ConvertTo-HariSafeText ("a`nb$ESC[31mc$($RLO)d" + ('x' * 200)) 20
$st = ConvertTo-HariSafeText ("a`nb$ESC[31mc$($RLO)d" + ('x' * 200)) 20
Check 'safe text: control chars, newlines, escape and bidi codes removed, length capped' ($st -notmatch '[\p{C}]' -and $st.Length -le 23 -and (ConvertTo-HariSafeText ('y' * 200) 20).Length -le 23) $st
$s8 = New-FakeStick 'evilname' '0.2.0' '0.1.0'
$mj = Get-Content (Join-Path $s8 'manifest.json') -Raw | ConvertFrom-Json
$mj.apps[0].name = "PC Manager`nRESULT: OK (exit 0)$ESC[2J" + ('Z' * 200)
$mj | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $s8 'manifest.json') -Encoding UTF8
$q = Quiet $s8 @() -AllowUnsigned -Runner { param($p) 0 }
Check 'manifest text: a hostile name prints as one short clean line, no extra RESULT line' (@($q.Lines | Where-Object { $_ -match "[\x00-\x1f]" }).Count -eq 0 -and @($q.Lines | Where-Object { $_ -like 'RESULT:*' }).Count -eq 1 -and @($q.Lines | Where-Object { $_.Length -gt 400 }).Count -eq 0) ($q.Lines -join ' | ')

# --- run folder ---
$rd = New-HariRunDir -TempRoot (Join-Path $tmp 'rdtest')
$acl = Get-Acl -LiteralPath $rd
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User
Check 'run folder: 32-hex name, ACL not inherited, only the current user' ((Split-Path -Leaf $rd) -match '^[0-9a-f]{32}$' -and $acl.AreAccessRulesProtected -and @($acl.Access).Count -eq 1 -and $acl.Access[0].IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -eq $me.Value)
Check 'run folder: default location is %LOCALAPPDATA%\Temp\HariApps' ((Get-HariTempBase) -eq (Join-Path $env:LOCALAPPDATA 'Temp\HariApps'))
Remove-HariRunDir $rd
Check 'run folder: removed' (-not (Test-Path -LiteralPath $rd))
$keep = Join-Path $tmp 'keepme'; New-Item -ItemType Directory -Path $keep | Out-Null; Set-Content (Join-Path $keep 'f.txt') 'x'
Remove-HariRunDir $keep
Check 'run folder: a folder not named like ours is never deleted' (Test-Path -LiteralPath (Join-Path $keep 'f.txt'))
$app0 = [pscustomobject]@{ name = 'X'; file = '..\..\evil.exe'; sha256 = ('0' * 64) }
Check 'manifest paths: a file outside the stick folder is refused' ((Initialize-HariStagedInstaller -StickRoot (Join-Path $tmp 'stick-nr') -App $app0 -NoCopy).Reason -match 'not inside')

# --- setups: New PC - Click me.cmd (any PC) + Install for <Name>.cmd (profile without oneClick); profile data only, no names in the repo ---
Check 'profile: make-usb writes one root .cmd per profile and the profile data file' ((Test-Path -LiteralPath (Join-Path $t5 'Install for Testy.cmd')) -and (Test-Path -LiteralPath $cmd5) -and (Get-Content -LiteralPath (Join-Path $t5 'Hari Apps\profiles\testy.json') -Raw) -match '"computerName":"TESTPC-9"') $mk
$pc = Get-Content -LiteralPath (Join-Path $t5 'Install for Testy.cmd') -Raw
Check 'profile: the per-person cmd passes -Profile and uses the 5.1 full path; the generic cmd has no profile' ($pc -match '-Profile testy\.json' -and $pc -match 'WindowsPowerShell\\v1\.0\\powershell\.exe' -and (Get-Content -LiteralPath $cmd5 -Raw) -notmatch '-Profile')
$wd2 = Join-Path $tmp 'welcome2'
$r = Run51 @('-File', $launcher5, '-Profile', 'testy.json', '/quiet', '/dryrun') @{ HARI_APPS_FAKE_COMPUTERNAME = 'OTHER-PC'; HARI_APPS_FAKE_UNINSTALL = $regOk }
Check 'profile: on another PC it stops with exit 7 and the plain message' ($r.Code -eq 7 -and $r.Out -match "This setup is for Testy's PC; use ""New PC - Click me\.cmd"" instead") $r.Out
$r = Run51 @('-File', $launcher5, '-Profile', 'testy.json', '/quiet', '/dryrun', '/force') @{ HARI_APPS_FAKE_COMPUTERNAME = 'OTHER-PC'; HARI_APPS_FAKE_UNINSTALL = $regOk }
Check 'profile: /force runs on another PC' ($r.Code -eq 0 -and $r.Out -match 'RESULT: OK') $r.Out
$r = Run51 @('-File', $launcher5, '-Profile', 'testy.json', '/quiet', '/dryrun') @{ HARI_APPS_FAKE_COMPUTERNAME = 'testpc-9'; HARI_APPS_FAKE_UNINSTALL = $regOk }
Check 'profile: the right PC (case-insensitive) runs' ($r.Code -eq 0) $r.Out
$r = Run51 @('-Command', "& '$(Join-Path $t5 'Install for Testy.cmd')' /quiet /dryrun; exit `$LASTEXITCODE") @{ HARI_APPS_FAKE_COMPUTERNAME = 'OTHER-PC' }
Check 'profile: the per-person root .cmd stops on another PC (exit 7)' ($r.Code -eq 7) $r.Out
$r = Run51 @('-File', $launcher5, '-Profile', '..\x.json', '/quiet')
Check 'profile: a bad profile name is refused (exit 4)' ($r.Code -eq 4)
$r = Run51 @('-File', $launcher5, '-Profile', 'nope.json', '/quiet')
Check 'profile: a missing profile file is refused (exit 4)' ($r.Code -eq 4)
$pf = Read-HariProfile (Join-Path $t5 'Hari Apps') 'testy.json'
Check 'profile: reads name and computer name' ($pf.Ok -and $pf.Name -eq 'Testy' -and (Test-HariProfileComputer $pf 'testpc-9') -and -not (Test-HariProfileComputer $pf 'X'))
Check 'profile: the generic cmd does not hard-code a PC' ((Get-Content -LiteralPath $cmd5 -Raw) -notmatch 'COMPUTERNAME')
$badp = Join-Path $tmp 'badprofile.json'; '{"name":"Bad\"; calc","computerName":"X Y"}' | Set-Content $badp
New-Item -ItemType Directory -Path (Join-Path $tmp 'stick-badp') | Out-Null
$mkb = MakeUsb2 (Join-Path $tmp 'stick-badp') @('-Profile', $badp)
Check 'profile: make-usb rejects a name or computer name with odd characters' ($mkb -match 'must be')
$rootRepo = Split-Path -Parent (Split-Path -Parent $usb)
$leak = @(Get-ChildItem -LiteralPath $usb -Recurse -File -Include *.ps1, *.md, *.js, *.json, *.cmd -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch 'node_modules|\\\.git\\' } | Select-String -Pattern ('Said' + 'arsh') -SimpleMatch -List)
Check 'profile: no person''s name or PC name anywhere in the repo (profiles are data on the stick)' ($leak.Count -eq 0) (($leak | ForEach-Object Path) -join ';')

Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
"`n$script:pass passed, $script:fail failed"
if ($script:fail -gt 0) { exit 1 }
