#!/bin/sh
set -eu
cd "$(dirname "$0")"

viewer_no_terminal=false
for viewer_argument do
    case "$viewer_argument" in
        --no-browser|--help) viewer_no_terminal=true ;;
    esac
done

# File managers can execute a script without a controlling terminal. Give the
# server its own foreground terminal so Ctrl+C and closing the window stop it.
if [ "${1-}" = "--terminal" ]; then
    shift
elif [ "$viewer_no_terminal" = false ] && [ ! -t 0 ] && [ ! -t 1 ] && [ -n "${DISPLAY-}${WAYLAND_DISPLAY-}" ]; then
    viewer_script="$PWD/run.sh"
    if command -v xfce4-terminal >/dev/null 2>&1; then
        exec xfce4-terminal --disable-server --title='Story Archive' --execute "$viewer_script" --terminal "$@"
    elif command -v xdg-terminal-exec >/dev/null 2>&1; then
        exec xdg-terminal-exec "$viewer_script" --terminal "$@"
    elif command -v konsole >/dev/null 2>&1; then
        exec konsole --nofork -e "$viewer_script" --terminal "$@"
    elif command -v gnome-terminal >/dev/null 2>&1; then
        exec gnome-terminal --wait -- "$viewer_script" --terminal "$@"
    elif command -v xterm >/dev/null 2>&1; then
        exec xterm -T 'Story Archive' -e "$viewer_script" --terminal "$@"
    fi
fi

if [ -x .tools/dotnet-linux-x64/dotnet ]; then
    viewer_dotnet="$PWD/.tools/dotnet-linux-x64/dotnet"
else
    viewer_dotnet=dotnet
fi
if [ ! -f app/StoryViewer.dll ]; then
    echo 'Run ./install.sh first to set up the viewer and import your game files.' >&2
    exit 1
fi
exec "$viewer_dotnet" app/StoryViewer.dll "$@"
