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

# --- installed detection: electron-builder registers "<Product> <version>" ---
$ebEntries = { @([pscustomobject]@{ Key = 'k1'; Hive = 'user'; DisplayName = 'PC Manager 0.2.0-beta.2'; DisplayVersion = '0.2.0-beta.2'; InstallLocation = ''; UninstallString = '' }) }
$ia = Get-InstalledApp -DisplayName 'PC Manager' -ExeName 'PC Manager.exe' -Entries $ebEntries
Check 'installed: "PC Manager 0.2.0-beta.2" counts as PC Manager' ($ia.Installed -and $ia.Version -eq '0.2.0-beta.2')
$other = { @([pscustomobject]@{ Key = 'k2'; Hive = 'user'; DisplayName = 'PC Manager Helper'; DisplayVersion = '1.0.0'; InstallLocation = ''; UninstallString = '' }) }
Check 'installed: "PC Manager Helper" does not count' (-not (Get-InstalledApp -DisplayName 'PC Manager' -Entries $other).Installed)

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
'[{"Key":"k","Hive":"user","DisplayName":"PC Manager","DisplayVersion":"0.1.0","InstallLocation":"","UninstallString":""}]' | Set-Content -LiteralPath $fakeReg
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
# Real build output: set HARI_REAL_DIST to a PC Manager dist folder; the test is skipped when unset.
$realDist = $env:HARI_REAL_DIST
if ($realDist -and (Test-Path -LiteralPath (Join-Path $realDist 'beta.yml.sig'))) {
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
