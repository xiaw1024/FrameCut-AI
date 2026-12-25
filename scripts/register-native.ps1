# Run manually after node scripts/native-setup.mjs bind <id>. No elevation.
[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param([switch]$Uninstall)
$ErrorActionPreference='Stop'
$name='com.framecut.editor'
$manifest=Join-Path $HOME ('.framecut-editor\native\'+$name+'.json')
$registryPath='HKCU:\Software\Google\Chrome\NativeMessagingHosts\'+$name
if (Test-Path -LiteralPath $registryPath) {
  $existing=(Get-Item -LiteralPath $registryPath).GetValue('')
  if ($existing -ne $manifest) { throw 'A different registration exists. Refusing to replace it.' }
}
if ($Uninstall) {
  if (Test-Path -LiteralPath $registryPath) {
    if ($PSCmdlet.ShouldProcess($registryPath,'Remove this user Chrome native host registration')) {
      Remove-Item -LiteralPath $registryPath
    }
  }
  return
}
$parsed=Get-Content -Raw -Encoding UTF8 -LiteralPath $manifest | ConvertFrom-Json
if ($parsed.name -ne $name -or $parsed.type -ne 'stdio' -or
    $parsed.path -ne (Join-Path $HOME '.framecut-editor\native\launch.cmd') -or
    !(Test-Path -LiteralPath $parsed.path -PathType Leaf) -or
    $parsed.allowed_origins.Count -ne 1 -or
    $parsed.allowed_origins[0] -cnotmatch '^chrome-extension://[a-p]{32}/$') {
  throw 'Unexpected host manifest. Run native-setup.mjs bind again.'
}
if ($PSCmdlet.ShouldProcess($registryPath,('Register Chrome host for '+$parsed.allowed_origins[0]))) {
  New-Item -Path $registryPath -Force | Out-Null
  Set-Item -LiteralPath $registryPath -Value $manifest
}
