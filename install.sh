#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p .tools/uv .tools/cache
export UV_INSTALL_DIR="$PWD/.tools/uv"
export UV_NO_MODIFY_PATH=1
export UV_PYTHON_INSTALL_DIR="$PWD/.tools/python"
export UV_CACHE_DIR="$PWD/.tools/cache/uv"
export UV_PYTHON_PREFERENCE=only-managed
export PYTHONUTF8=1
if [ -x "$UV_INSTALL_DIR/uv" ]; then
    viewer_uv="$UV_INSTALL_DIR/uv"
elif command -v uv >/dev/null 2>&1; then
    viewer_uv=$(command -v uv)
else
    viewer_uv_installer="$PWD/.tools/uv-install.sh"
    if command -v curl >/dev/null 2>&1; then
        curl --fail --location --retry 3 https://astral.sh/uv/install.sh -o "$viewer_uv_installer"
    elif command -v wget >/dev/null 2>&1; then
        wget -O "$viewer_uv_installer" https://astral.sh/uv/install.sh
    else
        echo 'Setup needs curl or wget to download its Python manager.' >&2
        exit 1
    fi
    sh "$viewer_uv_installer"
    viewer_uv="$UV_INSTALL_DIR/uv"
fi
export BA_SETUP_UV="$viewer_uv"
exec "$viewer_uv" run --no-project --python 3.11 "$PWD/setup/install.py" "$@"
