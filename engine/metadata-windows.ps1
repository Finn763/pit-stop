$ErrorActionPreference = 'Stop'
# Each inspection has a fresh private profile. Load the two system modules
# directly so command discovery cannot consume the inspection timeout.
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1"
Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1"

$reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$pairs = ConvertFrom-Json -InputObject $reader.ReadToEnd()

# FileAttributes does not reliably expose NTFS extended attributes.
Add-Type -Namespace PitStop -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("ntdll.dll")]
public static extern int NtQueryInformationFile(
    Microsoft.Win32.SafeHandles.SafeFileHandle file,
    out IOStatus status, out uint size, uint length, int infoClass);
public struct IOStatus { public IntPtr status, bytes; }
'@

function Read-FileMetadata([string] $path) {
    $attributes = [IO.File]::GetAttributes($path)
    if ($attributes -notin 'Normal','Archive') { exit 1 }
    $streams = @(Get-Item -LiteralPath $path -Force -Stream *)
    if ($streams.Count -ne 1 -or $streams[0].Stream -cne ':$DATA') { exit 1 }

    $file = [IO.File]::Open($path, 'Open', 'Read', 'ReadWrite, Delete')
    try {
        $status = [PitStop.Native+IOStatus]::new()
        [uint32] $size = 0
        # FileEaInformation = 7, a single ULONG containing the EA size.
        $result = [PitStop.Native]::NtQueryInformationFile($file.SafeFileHandle, [ref]$status, [ref]$size, 4, 7)
        if ($result -ne 0 -or $size -ne 0) { exit 1 }
        $acl = $file.GetAccessControl()
        if ($acl.AreAccessRulesProtected -or $acl.GetAccessRules($true,$false,[Security.Principal.SecurityIdentifier]).Count) { exit 1 }
        return $acl.GetSecurityDescriptorSddlForm('Owner, Group, Access')
    } finally {
        $file.Dispose()
    }
}

$checked = 0
foreach ($pair in $pairs) {
    if ((Read-FileMetadata $pair[0]) -cne (Read-FileMetadata $pair[1])) { exit 1 }
    $checked++
}
[Console]::Write($checked)
exit 0
