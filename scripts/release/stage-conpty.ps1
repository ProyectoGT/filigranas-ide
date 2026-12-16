[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('x86_64-pc-windows-msvc')]
    [string] $Target,

    [Parameter(Mandatory)]
    [string] $OutputDirectory,

    [string] $PackagePath
)

$ErrorActionPreference = 'Stop'
$version = '1.25.261109001'
$package = 'microsoft.windows.console.conpty'
$packageHash = '3D77F535DF848E44225C2A8912AC844FECB23F3057732B639F3034B587496F09'
$files = @(
    @{
        Entry = 'runtimes/win-x64/native/conpty.dll'
        Name = 'conpty.dll'
        Hash = 'E971856F89748DC3B458125E9AFDD79B5E9574A7C937676116D3CBBD3B71F492'
    },
    @{
        Entry = 'build/native/runtimes/x64/OpenConsole.exe'
        Name = 'OpenConsole.exe'
        Hash = 'B17E48B07EF153B420F0A6E178BACD31FB4C3390E21AE746586213FC0719A775'
    }
)

$output = (New-Item -ItemType Directory -Path $OutputDirectory).FullName
if (-not $PackagePath) {
    $PackagePath = Join-Path $output "$package.$version.nupkg"
    $uri = "https://api.nuget.org/v3-flatcontainer/$package/$version/$package.$version.nupkg"
    Invoke-WebRequest -Uri $uri -OutFile $PackagePath
}
$packageFile = (Resolve-Path -LiteralPath $PackagePath).ProviderPath
if ((Get-FileHash -LiteralPath $packageFile -Algorithm SHA256).Hash -ine $packageHash) {
    throw "Unexpected SHA-256 for Microsoft.Windows.Console.ConPTY $version"
}

$resources = [ordered]@{}
$archive = [System.IO.Compression.ZipFile]::OpenRead($packageFile)
try {
    foreach ($file in $files) {
        $entry = $archive.GetEntry($file.Entry)
        if ($null -eq $entry) {
            throw "ConPTY package entry missing: $($file.Entry)"
        }
        $path = Join-Path $output $file.Name
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $path, $false)
        if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ine $file.Hash) {
            throw "Unexpected SHA-256 for $($file.Name)"
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $path
        if ($signature.Status -ne 'Valid' -or
            $signature.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation(,|$)') {
            throw "Expected a valid Microsoft Authenticode signature for $($file.Name): $($signature.Status)"
        }
        $resources[$path] = $file.Name
    }
} finally {
    $archive.Dispose()
}

$license = 'Microsoft.Windows.Console.ConPTY.txt'
$licensePath = Join-Path $output $license
Copy-Item -LiteralPath (Join-Path $PSScriptRoot $license) -Destination $licensePath
$resources[$licensePath] = "licenses/$license"

$config = Join-Path $output 'tauri-conpty.json'
@{ bundle = @{ resources = $resources } } |
    ConvertTo-Json -Depth 4 |
    Set-Content -LiteralPath $config -Encoding utf8NoBOM
Write-Output $config
