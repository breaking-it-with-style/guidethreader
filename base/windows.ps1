# The small PowerShell script that does it.
param([ValidateSet('protect', 'unprotect', 'browser')][string]$Action)
$ErrorActionPreference = 'Stop'
$value = [Console]::ReadLine()
if ($Action -eq 'browser') {
    $uri = [Uri]$value
    if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'auth.openai.com' -or -not $uri.IsDefaultPort -or $uri.UserInfo) { exit 2 }
    Start-Process -FilePath $value
    exit 0
}
Add-Type -AssemblyName System.Security
$bytes = [Convert]::FromBase64String($value)
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
if ($Action -eq 'protect') {
    $result = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, $scope)
} else {
    $result = [System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, $scope)
}
[Console]::Write([Convert]::ToBase64String($result))
