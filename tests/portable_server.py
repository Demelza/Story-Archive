"""Exercise the published server with synthetic data on Linux and Windows."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import urllib.request

root = Path(__file__).resolve().parents[1]
dotnet = os.environ.get('BA_DOTNET', 'dotnet')
client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
port = os.environ.get('VIEWER_PORT', '48931')
url = f'http://127.0.0.1:{port}/'
with tempfile.TemporaryDirectory(prefix='story-server-') as folder:
    assets = Path(folder)
    (assets/'library.json').write_text('[]')
    (assets/'music').mkdir()
    (assets/'music/test.ogg').write_bytes(bytes(range(128)))
    proc = subprocess.Popen([dotnet, str(root/'app/StoryViewer.dll'), '--no-browser', '--port='+port, str(assets)],
                            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic()+15
        while time.monotonic() < deadline:
            try:
                with client.open(url, timeout=.5) as response:
                    assert response.status == 200 and b'Story Archive' in response.read()
                break
            except OSError:
                assert proc.poll() is None, proc.stdout.read().decode(errors='replace')
                time.sleep(.1)
        else:
            raise AssertionError('Server did not start')
        with client.open(url+'library.json') as response:
            assert json.load(response) == []
        request = urllib.request.Request(url+'music/test.ogg', headers={'Range':'bytes=10-19'})
        with client.open(request) as response:
            assert response.status == 206 and response.read() == bytes(range(10,20))
        print('Portable server startup, library and byte ranges passed')
    finally:
        proc.terminate()
        proc.communicate(timeout=10)
