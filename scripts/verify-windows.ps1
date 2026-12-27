# Installs the package to check the signatures customers receive. Use a disposable machine.
$ErrorActionPreference = 'Stop'

function Assert-Signature([string] $Path) {
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    if ($signature.Status -ne 'Valid' -or !$signature.TimeStamperCertificate) {
        throw "Expected a trusted, timestamped signature on $Path. Status: $($signature.Status)"
    }
    $name = $signature.SignerCertificate.GetNameInfo(
        [System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)
    if ([string]::IsNullOrWhiteSpace($name)) { throw "The signed binary $Path has an empty publisher." }
    if (![string]::IsNullOrWhiteSpace($env:AZURE_SIGNER_NAME) -and $name -cne $env:AZURE_SIGNER_NAME) {
        throw "Unexpected publisher on $Path."
    }
    Write-Host "Verified $Path"
}

$unpacked = @(Get-ChildItem dist/win-unpacked/*.exe)
if ($unpacked.Count -lt 1) { throw 'Expected the signed app executable before the installer check.' }
foreach ($file in $unpacked) { Assert-Signature $file.FullName }

$installers = @(Get-ChildItem dist/Blasto-Node-*.exe)
if ($installers.Count -ne 1) { throw "Expected one installer, found $($installers.Count)." }
Assert-Signature $installers[0].FullName

$target = Join-Path ([IO.Path]::GetTempPath()) 'blasto-node-signature-check'
$install = Start-Process $installers[0].FullName -ArgumentList '/S', '/currentuser', "/D=$target" -Wait -PassThru
if ($install.ExitCode) { throw "Installer failed with exit code $($install.ExitCode)." }
foreach ($file in 'Blasto Node.exe', 'Uninstall Blasto Node.exe', 'resources/elevate.exe', 'resources/worker/python.exe') {
    if (!(Test-Path -LiteralPath (Join-Path $target $file))) { throw "The installer did not install $file." }
}
Get-ChildItem $target -Recurse -Filter *.exe | ForEach-Object { Assert-Signature $_.FullName }
