# Hari Apps USB stick (Built by Hari - MIT License)

`scripts/make-usb.ps1` builds the stick (`Install Hari Apps.cmd` plus a `Hari Apps\` folder). Pass the folders that hold
your built installers and guides as parameters (`-PcmDist`, `-HariAiDist`, `-PcmGuides`, `-HariAiGuides`, `-IconFile`);
there are no machine-specific defaults.

## Trust: the stick itself is the trust root

The launcher scripts (`Launcher.ps1`, `HariApps.Core.ps1`) that check the Ed25519 signature of each installer live ON the
stick, and the public key they check against is embedded in them. Anyone who can write to the stick can change those
scripts. So:

- Only use a stick you made yourself, and keep it with you. A stick you did not make is not trusted, however it looks.
- Do not lend it out and then use it again without rebuilding it.
- Rebuild the stick from this repo if you are unsure (`make-usb.ps1` only adds files; it never deletes anything on the stick).

The root `.cmd` starts Windows PowerShell by its full path
(`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`), so a `powershell.exe` placed next to it is never run.
