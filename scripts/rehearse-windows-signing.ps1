# Runs the signed Windows build on a CI runner with a throwaway certificate in place of Azure.
# This trusts the certificate machine-wide. Never run it on a personal computer.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true') { throw 'Run this only on a disposable GitHub Actions runner.' }
$env:AZURE_SIGNER_NAME = 'Blasto Node CI rehearsal'
$certificate = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=$env:AZURE_SIGNER_NAME" -CertStoreLocation Cert:\CurrentUser\My
$public = Join-Path $env:RUNNER_TEMP 'rehearsal.cer'
Export-Certificate -Cert $certificate -FilePath $public | Out-Null
Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\Root | Out-Null

function Build([string] $Stage, [string[]] $Options) {
    $env:WINDOWS_SIGNING_STAGE = $Stage
    npx --no-install electron-builder --config electron-builder.signed.yml --publish never @Options
    if ($LASTEXITCODE) { throw "The $Stage build failed." }
}
# Set-AuthenticodeSignature needs a server that supports the legacy timestamp protocol.
function Sign([string[]] $Files) {
    foreach ($file in $Files) {
        $result = Set-AuthenticodeSignature -LiteralPath $file -Certificate $certificate -HashAlgorithm SHA256 -TimestampServer http://timestamp.digicert.com
        if ($result.Status -ne 'Valid') { throw "Could not sign ${file}: $($result.StatusMessage)" }
    }
}

Build collect
$embedded = @(Get-ChildItem dist/signing/*.exe)
if ($embedded.Count -ne 2) { throw "Expected elevate.exe and the uninstaller, found $($embedded.Count) files." }
Sign (@("$PWD/dist/win-unpacked/Blasto Node.exe", "$PWD/dist/win-unpacked/resources/worker/python.exe") + $embedded.FullName)
Build embed '--win', '--prepackaged', 'dist/win-unpacked'
Sign (Get-ChildItem dist/Blasto-Node-*.exe).FullName
node scripts/windows-signing.js
if ($LASTEXITCODE) { throw 'Could not refresh the update metadata.' }
./scripts/verify-windows.ps1
