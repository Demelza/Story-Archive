"""Check loopback isolation and explicit LAN access through a network address."""
import ipaddress
import fcntl
import os
from pathlib import Path
import signal
import socket
import struct
import subprocess
import time
import urllib.error
import urllib.request

root = Path(__file__).resolve().parents[1]
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
port = os.environ.get('VIEWER_PORT', '48931')
local = f'http://127.0.0.1:{port}/'
addresses = []
with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
    for _, interface in socket.if_nameindex():
        try:
            data = fcntl.ioctl(probe.fileno(), 0x8915, struct.pack('256s', interface.encode()[:15]))
            addresses.append(socket.inet_ntoa(data[20:24]))
        except OSError:
            pass
address = next(a for a in addresses if ipaddress.ip_address(a).version == 4
               and not ipaddress.ip_address(a).is_loopback)
network = f'http://{address}:{port}/'


def get(url, headers=None):
    return client.open(urllib.request.Request(url, headers=headers or {}), timeout=2)


def ready():
    try:
        with get(local) as response:
            return response.status == 200
    except OSError:
        return False


assert not ready(), 'Close the existing viewer before testing network startup.'
for lan in (False, True):
    args = [str(root/'run.sh'), '--no-browser', '--port='+port] + (['--lan'] if lan else [])
    # No PTY and DISPLAY can be set. Server mode must stay in the foreground.
    proc = subprocess.Popen(args, cwd='/tmp', stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        deadline = time.monotonic() + 10
        while not ready() and time.monotonic() < deadline and proc.poll() is None:
            time.sleep(.1)
        assert ready(), 'Viewer did not start'
        assert os.readlink(f'/proc/{proc.pid}/exe').endswith('/dotnet'), 'Headless startup opened a terminal'
        if not lan:
            try:
                with get(network):
                    raise AssertionError('Default startup unexpectedly accepts network connections')
            except (urllib.error.URLError, TimeoutError):
                pass
            print('Default startup accepts loopback and rejects network connections')
        else:
            for path, content in [('', b'Story Archive'), ('library.json', b'Foreclosure Task Force'),
                                  ('app.js', b'commitCast')]:
                with get(network+path) as response:
                    assert response.status == 200 and content in response.read(), path
            with get(network+'video/10000_title_video_en.mp4', {'Range': 'bytes=0-63'}) as response:
                assert response.status == 206 and len(response.read()) == 64
            with get(network, {'Host': 'story-server:'+port}) as response:
                assert response.status == 200
            print(f'LAN library, reader files, video ranges and hostname access passed at {network}')
    finally:
        proc.send_signal(signal.SIGTERM)
        log, _ = proc.communicate(timeout=10)
        assert proc.returncode == 0, log.decode(errors='replace')
