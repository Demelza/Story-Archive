"""Exercise the Linux launcher in a PTY and, optionally, a desktop terminal."""
import errno
import os
from pathlib import Path
import pty
import select
import signal
import subprocess
import sys
import tempfile
import time
import urllib.request

root = Path(__file__).resolve().parents[1]
port = os.environ.get('VIEWER_PORT', '48931')
url = f'http://127.0.0.1:{port}/'
port_args = ['--port='+port] if port != '48931' else []


def listening():
    try:
        with urllib.request.urlopen(url, timeout=.5) as response:
            return response.status == 200
    except OSError:
        return False


def until(check, description, timeout=10):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if check():
            return
        time.sleep(.1)
    raise AssertionError(description)


assert not listening(), 'Close the existing viewer before testing its launcher.'
for stop in ('keyboard', signal.SIGHUP, signal.SIGTERM):
    pid, master = pty.fork()
    if pid == 0:
        os.chdir('/tmp')  # Double-click launch must also resolve its own folder.
        os.execv(str(root/'run.sh'), [str(root/'run.sh'), '--no-browser', *port_args])
    output = bytearray()
    status = None
    try:
        until(listening, 'The foreground launcher did not start')
        assert os.readlink(f'/proc/{pid}/fd/0').startswith('/dev/pts/'), 'Server lost its terminal'
        if stop == 'keyboard':
            os.write(master, b'\x03')
        else:
            os.kill(pid, stop)

        def ended():
            global status
            ready, _, _ = select.select([master], [], [], .1)
            if ready:
                try:
                    output.extend(os.read(master, 16384))
                except OSError as error:
                    if error.errno != errno.EIO:
                        raise
            child, result = os.waitpid(pid, os.WNOHANG)
            if child:
                status = result
                return True
            return False

        until(ended, f'Server survived {stop}')
        assert os.waitstatus_to_exitcode(status) == 0, output.decode(errors='replace')
        assert b'Story Archive stopped.' in output, output.decode(errors='replace')
        until(lambda: not listening(), 'The server socket was left open')
        print(f'Foreground launch and {stop} shutdown passed')
    finally:
        if status is None:
            os.kill(pid, signal.SIGTERM)
            os.waitpid(pid, 0)
        os.close(master)

if '--desktop' in sys.argv:
    def descendants(pid):
        path = Path(f'/proc/{pid}/task/{pid}/children')
        children = [int(p) for p in path.read_text().split()] if path.exists() else []
        return children + [p for child in children for p in descendants(child)]

    with tempfile.TemporaryDirectory(prefix='story-launcher-') as temp:
        # Exercise the default browser launch without opening the user's browser.
        opener = Path(temp)/'xdg-open'
        opener.write_text('#!/bin/sh\nprintf "%s" "$1" > "$VIEWER_BROWSER_MARKER"\n')
        opener.chmod(0o755)
        marker = Path(temp)/'browser-url'
        env = dict(os.environ, PATH=temp+':'+os.environ['PATH'], VIEWER_BROWSER_MARKER=str(marker))
        for stop in ('interrupt', 'window'):
            # Match a file manager starting the script with no controlling terminal.
            proc = subprocess.Popen([str(root/'run.sh'), *port_args], cwd='/tmp', env=env,
                                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, start_new_session=True)
            try:
                until(listening, 'The desktop launcher did not start')
                until(marker.exists, 'The default browser was not launched')
                assert marker.read_text() == url
                marker.unlink()
                time.sleep(.5)
                assert proc.poll() is None, 'The desktop terminal exited while the server was running'
                servers = [p for p in descendants(proc.pid)
                           if b'StoryViewer.dll' in Path(f'/proc/{p}/cmdline').read_bytes()]
                assert len(servers) == 1, servers
                server = servers[0]
                assert os.readlink(f'/proc/{server}/fd/0').startswith('/dev/pts/'), 'No foreground terminal'
                if stop == 'interrupt':
                    os.kill(server, signal.SIGINT)
                else:
                    # Removing the terminal closes its PTY and sends the child SIGHUP.
                    proc.terminate()
                proc.wait(timeout=10)
                until(lambda: not listening(), 'Desktop launch left an orphaned server')
                until(lambda: not Path(f'/proc/{server}').exists(), 'Server process was left behind')
                print(f'Desktop browser launch and {stop} shutdown passed')
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=10)
                proc.stdout.close()
