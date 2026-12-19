<#
.SYNOPSIS
  Download a drop's published documents and verify them with the Python verifier.

.DESCRIPTION
  Fetches GET /drops/{id}/entries and GET /drops/{id}/result from a deployed
  FairDraw API (sending the API key in the x-api-key header), saves both under
  artifacts/<DropId>/ (git-ignored) and runs verifier/verify.py over the two
  files. It exits 0 when the verifier passes and non-zero otherwise.

  The API key is never printed, logged or written to disk: it is only sent as a
  request header. Output files are written verbatim (UTF-8, no BOM).

  Windows PowerShell 5.1 compatible. Python must be on PATH.

.PARAMETER Api
  API base URL, with no trailing slash, e.g.
  https://abc123.execute-api.ap-southeast-2.amazonaws.com/prod

.PARAMETER Key
  API key value (from the stack's ApiKeyId). Never printed.

.PARAMETER DropId
  The drop to verify, e.g. drop_summer_01.

.EXAMPLE
  powershell -File scripts/verify-draw.ps1 -Api https://abc.execute-api.ap-southeast-2.amazonaws.com/prod -Key <api-key> -DropId drop_summer_01
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Api,
  [Parameter(Mandatory = $true)][string]$Key,
  [Parameter(Mandatory = $true)][string]$DropId
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Guard the folder name so a drop id can never escape artifacts/.
if ($DropId -notmatch '^[A-Za-z0-9_-]{1,64}$') {
  Write-Host 'ERROR: -DropId must match ^[A-Za-z0-9_-]{1,64}$'
  exit 2
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$base = $Api.TrimEnd('/')
$outDir = Join-Path $repoRoot (Join-Path 'artifacts' $DropId)
New-Item -ItemType Directory -Force -Path $outDir | Out-Null

$entriesPath = Join-Path $outDir 'entries.json'
$resultPath = Join-Path $outDir 'result.json'

$headers = @{ 'x-api-key' = $Key }

Write-Host "Saving published documents to $outDir"
Write-Host '(the API key is sent as the x-api-key header and is never printed)'

# -OutFile writes the response body verbatim, so the JSON stays UTF-8 with no BOM.
try {
  Invoke-WebRequest -Uri "$base/drops/$DropId/entries" -Headers $headers -UseBasicParsing -OutFile $entriesPath
} catch {
  Write-Host "ERROR: could not download entries.json: $($_.Exception.Message)"
  exit 3
}

try {
  Invoke-WebRequest -Uri "$base/drops/$DropId/result" -Headers $headers -UseBasicParsing -OutFile $resultPath
} catch {
  Write-Host "ERROR: could not download result.json: $($_.Exception.Message)"
  exit 3
}

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  Write-Host "ERROR: 'python' was not found on PATH."
  exit 4
}

$verifyScript = Join-Path $repoRoot 'verifier\verify.py'
& python $verifyScript --result $resultPath --entries $entriesPath
$verdict = $LASTEXITCODE

if ($verdict -ne 0) {
  Write-Host "Verifier FAILED (exit code $verdict)."
  exit $verdict
}

Write-Host 'Verification PASSED.'
exit 0
