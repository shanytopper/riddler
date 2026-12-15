# Run once from a trusted checkout, signed in as the Windows user who will run the job.
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][string]$SourceFile,
    [Parameter(Mandatory)][string]$BackupDirectory,
    [ValidatePattern('^([01][0-9]|2[0-3]):[0-5][0-9]$')][string]$At = '20:00'
)

$ErrorActionPreference = 'Stop'
$taskName = 'Riddles database backup'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).ProviderPath
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$cli = Join-Path $root 'apps\api\src\backup\cli.ts'
$source = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SourceFile)
$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BackupDirectory).TrimEnd('\')
foreach ($path in @($source, $destination, $cli)) {
    if ($path -match '["%\r\n]' -or $path -notmatch '^[a-zA-Z]:\\.+') {
        throw 'Choose local paths without quotes, percent signs or line breaks.'
    }
}
foreach ($path in @($source, $destination)) {
    if ($path -eq $root -or $path.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Use a private configuration and backup directory outside the checkout.'
    }
}

# Task Scheduler stores the paths, never the connection string or passphrase.
$arguments = '"{0}" save "{1}" --credentials "{2}"' -f $cli, $destination, $source
if (-not $PSCmdlet.ShouldProcess($destination, "Save once and schedule $taskName daily at $At")) {
    return
}
if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw 'Provide a private source environment file first.'
}
if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
    throw 'The task already exists. Check it in Task Scheduler before making changes.'
}

$action = New-ScheduledTaskAction -Execute $node -Argument $arguments -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.Add([timespan]::Parse($At)))
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited

& $node $cli save $destination --credentials $source
if ($LASTEXITCODE -ne 0) { throw 'The first backup failed. No task was installed.' }

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Save a private encrypted Riddles database snapshot while signed in.'
