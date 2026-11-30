[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('NSIS','Inno')]$Format,
    [Parameter(Mandatory)][string]$Before,
    [Parameter(Mandatory)][string]$After,
    [Parameter(Mandatory)][ValidatePattern('^[\da-fA-F]{64}$')][string]$BeforeSha256,
    [Parameter(Mandatory)][ValidatePattern('^[\da-fA-F]{64}$')][string]$AfterSha256,
    [Parameter(Mandatory)][string]$EvidenceDir,
    [switch]$Run
)
$ErrorActionPreference = 'Stop'
function Read-Installer($Path, $Digest) {
    $file = Get-Item -LiteralPath $Path
    if ($file.Extension -ne '.exe' -or (Get-FileHash -LiteralPath $file.FullName).Hash -ne $Digest) {
        throw "安装器文件或 SHA256 不匹配：$Path"
    }
    $version = $file.VersionInfo.ProductVersion.Trim()
    if ($version -notmatch '^\d+\.\d+\.\d+(\.0)?$') { throw "无法确认安装器版本：$Path" }
    [pscustomobject]@{ path=$file.FullName; version=($version.Split('.')[0..2] -join '.'); sha256=$Digest }
}
$base = Read-Installer $Before $BeforeSha256
$update = Read-Installer $After $AfterSha256
if ([version]$base.version -ge [version]$update.version) { throw '新版必须高于旧版' }

$root = (Get-Item -LiteralPath $EvidenceDir).FullName
$stage = Join-Path $root ("native-$Format-" + [guid]::NewGuid().ToString('N'))
$inputDir = Join-Path $stage 'input'
$resultDir = Join-Path $stage 'results'
$null = New-Item $inputDir,$resultDir -ItemType Directory -Force
Copy-Item -LiteralPath $base.path -Destination (Join-Path $inputDir 'before.exe')
Copy-Item -LiteralPath $update.path -Destination (Join-Path $inputDir 'after.exe')
$bom = New-Object System.Text.UTF8Encoding($true)
$worker = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'native-update-guest.ps1'))
[IO.File]::WriteAllText((Join-Path $inputDir 'guest.ps1'),$worker,$bom)
$manifest = @{ format=$Format; before=$base; after=$update } | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText((Join-Path $inputDir 'manifest.json'),$manifest,$bom)

$ro = [Security.SecurityElement]::Escape($inputDir)
$rw = [Security.SecurityElement]::Escape($resultDir)
$config = @"
<Configuration>
  <Networking>Disable</Networking><ClipboardRedirection>Disable</ClipboardRedirection>
  <MappedFolders>
    <MappedFolder><HostFolder>$ro</HostFolder><SandboxFolder>C:\TTMUX-Input</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder>
    <MappedFolder><HostFolder>$rw</HostFolder><SandboxFolder>C:\TTMUX-Results</SandboxFolder><ReadOnly>false</ReadOnly></MappedFolder>
  </MappedFolders>
  <LogonCommand><Command>powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File C:\TTMUX-Input\guest.ps1</Command></LogonCommand>
</Configuration>
"@
$wsb = Join-Path $stage 'native-update.wsb'
[IO.File]::WriteAllText($wsb,$config,$bom)
if (!$Run) { Write-Output $wsb; return }
$launcher = Join-Path $env:SystemRoot 'System32\WindowsSandbox.exe'
if (!(Test-Path -LiteralPath $launcher)) { throw "本机缺少 Windows Sandbox。已预置：$wsb" }
$null = Start-Process -FilePath $launcher -ArgumentList ('"' + $wsb + '"') -WindowStyle Hidden -PassThru
$receipt = Join-Path $resultDir 'result.json'
$limit = [datetime]::UtcNow.AddMinutes(10)
while (!(Test-Path -LiteralPath $receipt) -and [datetime]::UtcNow -lt $limit) { Start-Sleep -Seconds 1 }
if (!(Test-Path -LiteralPath $receipt)) { throw "沙箱未返回完整回执：$resultDir" }
$result = Get-Content -LiteralPath $receipt -Raw -Encoding UTF8 | ConvertFrom-Json
Write-Output $receipt
if ($result.status -ne 'passed') { throw $result.error }
