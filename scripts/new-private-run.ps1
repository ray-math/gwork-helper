param(
    [Parameter(Mandatory = $true)]
    [string] $RunDirectory
)

$ErrorActionPreference = 'Stop'

if ($RunDirectory -notmatch '^[A-Za-z]:[\\/]' -or $env:LOCALAPPDATA -notmatch '^[A-Za-z]:[\\/]') {
    throw 'PRIVATE_RUN_PATH_INVALID'
}
$fullPath = [System.IO.Path]::GetFullPath($RunDirectory)
$directory = [System.IO.DirectoryInfo]::new($fullPath)
$localAppData = [System.IO.DirectoryInfo]::new([System.IO.Path]::GetFullPath($env:LOCALAPPDATA))
$root = Join-Path $localAppData.FullName 'gwork-helper'
$private = Join-Path $root 'private'
$runs = Join-Path $private 'runs'
if ($directory.Name -cnotmatch '^headless-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}$' -or
    $directory.Parent.FullName -ine $runs) {
    throw 'PRIVATE_RUN_PATH_INVALID'
}

$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
$sidType = [System.Security.Principal.SecurityIdentifier]
$trustedOwners = @($user.Value, 'S-1-5-18', 'S-1-5-32-544', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
$rights = [System.Security.AccessControl.FileSystemRights]::FullControl
$inheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor
    [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$propagation = [System.Security.AccessControl.PropagationFlags]::None
$allow = [System.Security.AccessControl.AccessControlType]::Allow
$security = [System.Security.AccessControl.DirectorySecurity]::new()
$security.SetOwner($user)
$security.SetAccessRuleProtection($true, $false)
$security.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($user, $rights, $inheritance, $propagation, $allow))

function Get-DirectorySecurity([System.IO.DirectoryInfo] $item) {
    if (!$item.Exists -or ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        throw 'PRIVATE_RUN_PARENT_INVALID'
    }
    if ($PSVersionTable.PSEdition -eq 'Core') {
        return [System.IO.FileSystemAclExtensions]::GetAccessControl($item)
    }
    return $item.GetAccessControl()
}

function New-ProtectedDirectory([string] $itemPath) {
    if ($PSVersionTable.PSEdition -eq 'Core') {
        return [System.IO.FileSystemAclExtensions]::CreateDirectory($security, $itemPath)
    }
    return [System.IO.Directory]::CreateDirectory($itemPath, $security)
}

# Check ACLs that could let another account replace an ancestor after validation.
$replacementRights = [System.Security.AccessControl.FileSystemRights]::Delete -bor
    [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor
    [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor
    [System.Security.AccessControl.FileSystemRights]::TakeOwnership -bor
    [System.Security.AccessControl.FileSystemRights]::WriteData -bor
    [System.Security.AccessControl.FileSystemRights]::WriteAttributes -bor 0x50000000 # GENERIC_WRITE | GENERIC_ALL
for ($ancestor = $localAppData; $null -ne $ancestor; $ancestor = $ancestor.Parent) {
    $acl = Get-DirectorySecurity $ancestor
    if ($acl.GetOwner($sidType).Value -notin $trustedOwners) { throw 'PRIVATE_RUN_PARENT_ACL_INVALID' }
    foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
        if ($rule.AccessControlType -eq $allow -and $rule.IdentityReference.Value -notin $trustedOwners -and
            !($rule.PropagationFlags -band [System.Security.AccessControl.PropagationFlags]::InheritOnly) -and
            ($rule.FileSystemRights -band $replacementRights)) {
            throw 'PRIVATE_RUN_PARENT_ACL_INVALID'
        }
    }
}

foreach ($parentPath in @($root, $private, $runs)) {
    $item = Get-Item -LiteralPath $parentPath -Force -ErrorAction SilentlyContinue
    if (!$item) { $item = New-ProtectedDirectory $parentPath }
    if ($item -isnot [System.IO.DirectoryInfo]) { throw 'PRIVATE_RUN_PARENT_INVALID' }
    $acl = Get-DirectorySecurity $item
    if ($acl.GetOwner($sidType).Value -notin $trustedOwners) { throw 'PRIVATE_RUN_PARENT_ACL_INVALID' }
    foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
        if ($rule.AccessControlType -eq $allow -and $rule.IdentityReference.Value -notin $trustedOwners) {
            throw 'PRIVATE_RUN_PARENT_ACL_INVALID'
        }
    }
}

if (Get-Item -LiteralPath $fullPath -Force -ErrorAction SilentlyContinue) { throw 'PRIVATE_RUN_ALREADY_EXISTS' }
# Pass the ACL to directory creation so the directory never has a shared ACL.
$created = New-ProtectedDirectory $fullPath
$actual = Get-DirectorySecurity $created
$rules = @($actual.GetAccessRules($true, $true, $sidType))
if (!$actual.AreAccessRulesProtected -or !$actual.GetOwner($sidType).Equals($user) -or $rules.Count -ne 1 -or
    !$rules[0].IdentityReference.Equals($user) -or $rules[0].AccessControlType -ne $allow -or
    $rules[0].FileSystemRights -ne $rights -or $rules[0].InheritanceFlags -ne $inheritance -or
    $rules[0].PropagationFlags -ne $propagation -or $rules[0].IsInherited) {
    throw 'PRIVATE_RUN_ACL_INVALID'
}
