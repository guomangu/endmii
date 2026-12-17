# Optional protocol association for this account only. The handler never invokes PowerShell.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Install','Remove')][string]$Action)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'guuu-windows.exe'
if ($exe -notmatch '^[A-Za-z]:\\' -or $exe -match '[%"\x00-\x1f]') {
    throw 'Use an ordinary local installation path.'
}
$command = '"' + $exe + '" --open-link "%1"'
$root = 'HKCU:\Software\Classes\guuu'
$entries = [ordered]@{
    '' = @{ '' = 'URL:GUUU'; 'URL Protocol' = '' }
    '\shell' = @{}
    '\shell\open' = @{}
    '\shell\open\command' = @{ '' = $command }
}
if ($Action -eq 'Install') {
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Missing executable.' }
    if ((Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath 'Registry::HKEY_CLASSES_ROOT\guuu')) {
        throw 'Existing association. Nothing changed.'
    }
    foreach ($suffix in $entries.Keys) {
        New-Item -Path ($root + $suffix) | Out-Null
        $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey(('Software\Classes\guuu' + $suffix), $true)
        try {
            foreach ($value in $entries[$suffix].GetEnumerator()) {
                $key.SetValue($value.Key, $value.Value, [Microsoft.Win32.RegistryValueKind]::String)
            }
        } finally { $key.Close() }
    }
} else {
    # Refuse removal if any value, key or executable path differs.
    foreach ($suffix in $entries.Keys) {
        $key = Get-Item -LiteralPath ($root + $suffix)
        try {
            $count = if ($suffix -eq '\shell\open\command') { 0 } else { 1 }
            if ($key.SubKeyCount -ne $count -or $key.ValueCount -ne $entries[$suffix].Count) {
                throw 'Association modified.'
            }
            foreach ($value in $entries[$suffix].GetEnumerator()) {
                if ($key.GetValueKind($value.Key) -ne [Microsoft.Win32.RegistryValueKind]::String -or
                    $key.GetValue($value.Key) -cne $value.Value) { throw 'Association modified.' }
            }
        } finally { $key.Close() }
    }
    $parent = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Software\Classes', $true)
    try {
        $keys = @($entries.Keys)
        [array]::Reverse($keys)
        foreach ($suffix in $keys) { $parent.DeleteSubKey('guuu' + $suffix) }
    } finally { $parent.Close() }
}
