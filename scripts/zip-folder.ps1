param([Parameter(Mandatory=$true)][string]$Source,[Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference='Stop'
$sourcePath=(Resolve-Path -LiteralPath $Source).Path
$outputs=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../outputs')).TrimEnd('\','/')
$destinationPath=[IO.Path]::GetFullPath($Destination)
if (-not $sourcePath.StartsWith($outputs+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Source must be an output staging folder' }
if ([IO.Path]::GetDirectoryName($destinationPath) -ne $outputs -or [IO.Path]::GetExtension($destinationPath) -ne '.zip') { throw 'Destination must be a ZIP directly in outputs' }
$temporary=$destinationPath+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
    # Use the UTF8 singleton: desktop .NET may omit ZIP bit 11 with a new UTF8Encoding.
    [IO.Compression.ZipFile]::CreateFromDirectory($sourcePath,$temporary,[IO.Compression.CompressionLevel]::Optimal,$true,[Text.Encoding]::UTF8)
    Move-Item -LiteralPath $temporary -Destination $destinationPath -Force
} finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
}
Write-Output ('Archive ready: '+$destinationPath)
