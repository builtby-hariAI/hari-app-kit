# Built by Hari - MIT License
# The small, calm progress window of the one-click setup. WinForms, offline, Hari Signature look. Not full screen, not topmost, never steals focus
# after it first appears. Dot-sourced by Launcher.ps1 only when there is a person at the screen (tests never load it; /quiet and -NoGui skip it).
# Show-HariOneClickWindow runs the whole flow (Invoke-HariOneClick) inside the window and returns the exit code.
function Show-HariOneClickWindow {
    param([Parameter(Mandatory)][hashtable]$FlowArgs, [string]$LogPath = '', [string]$StickRoot = '', [string]$ProfileName = '', [switch]$DryRun)
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    try { Add-Type -TypeDefinition 'public class HariDpiOc { [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'; [void][HariDpiOc]::SetProcessDPIAware() } catch { }
    [System.Windows.Forms.Application]::EnableVisualStyles()
    $dark = $false
    try { $dark = ((Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' -ErrorAction Stop).AppsUseLightTheme -eq 0) } catch { }
    if ($dark) { $T = @{ bg = '#181c3c'; sf = '#20254b'; bd = '#363d70'; tx = '#eceefb'; mu = '#a5aace'; a = '#86b4e8'; on = '#06182a'; up = '#4fd08a'; dn = '#ff7b6e' } }
    else       { $T = @{ bg = '#eef1fb'; sf = '#ffffff'; bd = '#c9d1ee'; tx = '#141a3a'; mu = '#565f8a'; a = '#4257b3'; on = '#ffffff'; up = '#0e7a4b'; dn = '#c0362d' } }
    $C = { param($hex) [System.Drawing.ColorTranslator]::FromHtml($hex) }
    $font = 'Segoe UI'
    $small = 250; $big = 520

    $form = New-Object System.Windows.Forms.Form
    $form.Text = $(if ($DryRun) { 'Hari Apps (dry run)' } else { 'Hari Apps' })
    $form.StartPosition = 'CenterScreen'; $form.ClientSize = New-Object System.Drawing.Size(500, $small)
    $form.FormBorderStyle = 'FixedSingle'; $form.MaximizeBox = $false; $form.MinimizeBox = $true; $form.TopMost = $false; $form.ShowInTaskbar = $true
    $form.BackColor = & $C $T.bg; $form.ForeColor = & $C $T.tx; $form.Font = New-Object System.Drawing.Font($font, 10)
    $ico = Join-Path $StickRoot 'hari-apps.ico'; if ($StickRoot -and (Test-Path -LiteralPath $ico)) { try { $form.Icon = New-Object System.Drawing.Icon($ico) } catch { } }
    [void]$form.GetType().GetProperty('DoubleBuffered', [Reflection.BindingFlags]'Instance,NonPublic').SetValue($form, $true, $null)
    $form.Add_Paint({
        param($s, $e)
        $g = $e.Graphics; $w = $form.ClientSize.Width; $h = $form.ClientSize.Height
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(22, (& $C $T.a)))
        for ($x = -1; $x -lt $w; $x += 26) { $g.DrawLine($pen, $x, 0, $x, $h) }
        for ($y = -1; $y -lt $h; $y += 26) { $g.DrawLine($pen, 0, $y, $w, $y) }
        $pen.Dispose()
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath; $path.AddEllipse([int]($w * 0.3), -[int]($h * 0.45), [int]($w * 1.0), [int]($h * 0.8))
        $br = New-Object System.Drawing.Drawing2D.PathGradientBrush($path)
        $br.CenterColor = [System.Drawing.Color]::FromArgb(70, 75, 93, 170); $br.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 75, 93, 170))
        $g.FillPath($br, $path); $br.Dispose(); $path.Dispose()
    })
    $mk = {
        param($text, $x, $y, $w, $h, $size, $bold, $color)
        $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.Left = $x; $l.Top = $y; $l.Width = $w; $l.Height = $h
        $l.Font = New-Object System.Drawing.Font($font, $size, $(if ($bold) { [System.Drawing.FontStyle]::Bold } else { [System.Drawing.FontStyle]::Regular }))
        $l.ForeColor = & $C $color; $l.BackColor = [System.Drawing.Color]::Transparent; $form.Controls.Add($l); $l
    }
    [void](& $mk 'Hari Apps' 20 16 460 34 20 $true $T.tx)
    $sub = & $mk $(if ($ProfileName) { "Setting things up for $ProfileName. Please leave this window open." } else { 'Setting things up. Please leave this window open.' }) 20 54 460 24 10 $false $T.mu
    $step = & $mk 'Getting ready...' 20 94 460 30 13 $true $T.tx
    $count = & $mk '' 20 126 460 22 10 $false $T.mu
    $bar = New-Object System.Windows.Forms.ProgressBar; $bar.Left = 20; $bar.Top = 154; $bar.Width = 460; $bar.Height = 14; $bar.Minimum = 0; $bar.Maximum = 100; $bar.Style = 'Continuous'; $form.Controls.Add($bar)
    $note = & $mk '' 20 176 460 40 9 $false $T.mu
    $details = New-Object System.Windows.Forms.TextBox; $details.Multiline = $true; $details.ReadOnly = $true; $details.ScrollBars = 'Vertical'; $details.Left = 20; $details.Top = 252; $details.Width = 460; $details.Height = 220
    $details.BackColor = & $C $T.sf; $details.ForeColor = & $C $T.tx; $details.Font = New-Object System.Drawing.Font('Consolas', 9); $details.Visible = $false; $form.Controls.Add($details)
    $btnD = New-Object System.Windows.Forms.Button; $btnD.Text = 'Show details'; $btnD.Width = 130; $btnD.Height = 34; $btnD.Left = 20; $btnD.Top = 206
    $btnD.FlatStyle = 'Flat'; $btnD.FlatAppearance.BorderColor = & $C $T.bd; $btnD.BackColor = & $C $T.sf; $btnD.ForeColor = & $C $T.tx; $form.Controls.Add($btnD)
    $btnC = New-Object System.Windows.Forms.Button; $btnC.Text = 'Close'; $btnC.Width = 110; $btnC.Height = 34; $btnC.Left = 370; $btnC.Top = 206; $btnC.Enabled = $false
    $btnC.FlatStyle = 'Flat'; $btnC.FlatAppearance.BorderSize = 0; $btnC.BackColor = & $C $T.a; $btnC.ForeColor = & $C $T.on; $form.Controls.Add($btnC)
    $btnC.Add_Click({ $form.Close() })
    $script:ocRunning = $true
    $form.Add_FormClosing({ param($s, $e) if ($script:ocRunning) { $e.Cancel = $true } })   # never closed halfway through

    $btnD.Add_Click({
        if ($details.Visible) { $details.Visible = $false; $form.ClientSize = New-Object System.Drawing.Size(500, $small); $btnD.Text = 'Show details' }
        else { $details.Visible = $true; $form.ClientSize = New-Object System.Drawing.Size(500, $big); $btnD.Text = 'Hide details' }
    })
    $script:HariLogSink = { param($line) $details.AppendText($line + "`r`n") }
    $result = $null
    $form.Add_Shown({
        $pump = { [System.Windows.Forms.Application]::DoEvents() }
        $a = @{} + $FlowArgs
        $a.Pump = $pump
        $a.OnStep = { param($i, $n, $t) $step.Text = $t; $count.Text = $(if ($n -gt 0) { "Step $i of $n" } else { '' }); $bar.Value = [int][Math]::Min(100, [Math]::Max(0, [Math]::Round(100.0 * ($i - 1) / [Math]::Max(1, $n)))); [System.Windows.Forms.Application]::DoEvents() }
        try { $script:ocResult = Invoke-HariOneClick @a } catch { $script:ocResult = [pscustomobject]@{ ExitCode = 6; Lines = @("launcher error: $(ConvertTo-HariSafeText $_.Exception.Message 200)"); BackupDir = ''; Leftovers = @(); Found = $false } }
        $r = $script:ocResult; $bar.Value = 100
        if ($DryRun) { $step.Text = 'Dry run finished'; $step.ForeColor = & $C $T.up; $count.Text = ''; $note.Text = 'Nothing was changed. The plan is in the details.'; $details.Text = ($r.Lines -join "`r`n"); $details.Visible = $true; $form.ClientSize = New-Object System.Drawing.Size(500, $big); $btnD.Text = 'Hide details' }
        elseif ($r.ExitCode -eq 0) {
            $step.Text = $(if ($FlowArgs.NoOpen) { 'All set.' } else { 'All set. Your apps are open.' }); $step.ForeColor = & $C $T.up; $count.Text = ''
            $note.Text = $(if ($r.BackupDir) { "A safe copy of your old things is in Documents:`r`n$([IO.Path]::GetFileName($r.BackupDir))" } else { '' })
        } elseif ($r.ExitCode -eq 9) {
            $step.Text = 'Almost done'; $step.ForeColor = & $C $T.a; $count.Text = ''
            $note.Text = "The new apps are ready. Part of the old app is still here.`r`nOpen the same Click me file again to finish. Details below."
        } else {
            $step.Text = 'Stopped safely'; $step.ForeColor = & $C $T.dn; $count.Text = ''
            $note.Text = "Nothing was lost. $((@($r.Lines | Where-Object { $_ -notmatch '^RESULT' } | Select-Object -Last 1) -join ''))"
        }
        $script:ocRunning = $false; $btnC.Enabled = $true
    })
    [void]$form.ShowDialog()
    $script:HariLogSink = $null
    if ($script:ocResult) { return [int]$script:ocResult.ExitCode }
    return 6
}
