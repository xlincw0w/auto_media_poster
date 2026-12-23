# Registers a Windows Scheduled Task running Auto Media Poster Monday–Saturday at 10:00.
# Sunday is a rest day: no run, no post.
# IMPORTANT: Task Scheduler fires in the machine's LOCAL timezone. Run this on a host
# set to Europe/Paris (or adjust the trigger time accordingly).
# Usage (from an elevated PowerShell prompt):
#   pwsh -File deploy\task-scheduler.ps1
param(
  [string]$ProjectDir = (Split-Path -Parent $PSScriptRoot),
  [string]$TaskName = 'AutoMediaPoster-Daily',
  [string]$At = '10:00'
)

$node = (Get-Command node).Source
$script = Join-Path $ProjectDir 'dist\bin.js'
if (-not (Test-Path $script)) {
  Write-Error "dist\bin.js introuvable — lancez 'npm run build' dans $ProjectDir avant d'enregistrer la tâche."
  exit 1
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$script`" run" -WorkingDirectory $ProjectDir
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday, Saturday -At $At
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -DontStopIfGoingOnBatteries `
  -AllowStartIfOnBatteries `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 15)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description 'Auto Media Poster — digest tech du lundi au samedi en français sur X.com (10:00 Europe/Paris)' `
  -Force | Out-Null

Write-Host "Tâche '$TaskName' enregistrée : du lundi au samedi à $At (fuseau local de la machine)."
Write-Host "Test manuel : Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "Dry-run  : cd '$ProjectDir'; node dist/bin.js run --dry-run"
