$ErrorActionPreference = 'Stop'
try {
    $root = Split-Path -Parent $PSScriptRoot
    Set-Location -LiteralPath $root
    $env:UV_INSTALL_DIR = Join-Path $root '.tools\uv'
    $env:UV_NO_MODIFY_PATH = '1'
    $env:UV_PYTHON_INSTALL_DIR = Join-Path $root '.tools\python'
    $env:UV_CACHE_DIR = Join-Path $root '.tools\cache\uv'
    $env:UV_PYTHON_PREFERENCE = 'only-managed'
    $env:PYTHONUTF8 = '1'
    $uv = Join-Path $env:UV_INSTALL_DIR 'uv.exe'
    if (-not (Test-Path -LiteralPath $uv)) {
        $existing = Get-Command uv -ErrorAction SilentlyContinue
        if ($existing) { $uv = $existing.Source }
        else {
            New-Item -ItemType Directory -Force -Path (Join-Path $root '.tools') | Out-Null
            $installer = Join-Path $root '.tools\uv-install.ps1'
            [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
            Invoke-WebRequest -UseBasicParsing -Uri 'https://astral.sh/uv/install.ps1' -OutFile $installer
            & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $installer
            if ($LASTEXITCODE -ne 0) { throw 'uv installation failed.' }
            if (-not (Test-Path -LiteralPath $uv)) { throw 'uv installation did not produce uv.exe.' }
        }
    }
    $env:BA_SETUP_UV = $uv
    & $uv run --no-project --python 3.11 (Join-Path $root 'setup\install.py') @args
    exit $LASTEXITCODE
}
catch {
    Write-Error $_
    exit 1
}
