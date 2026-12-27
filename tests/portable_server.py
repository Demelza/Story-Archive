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
        with client.open(url+'memo-fx/index.json') as response:
            assert response.headers.get_content_type() == 'application/json' and json.load(response) == {}
        (assets/'memo-fx').mkdir()
        (assets/'memo-fx/index.json').write_text('{"a_home":"fx_a_home.json"}')
        with client.open(url+'memo-fx/index.json') as response:
            assert json.load(response) == {'a_home': 'fx_a_home.json'}
        with client.open(url+'fx.js') as response:
            assert response.headers.get_content_type() == 'text/javascript'
        with client.open(url+'fonts.css') as response:
            assert response.headers.get_content_type() == 'text/css' and response.read() == b''
        (assets/'fonts').mkdir()
        (assets/'fonts/story.css').write_text('/* imported fonts */')
        (assets/'fonts/test.ttf').write_bytes(b'\x00\x01\x00\x00font-fixture')
        with client.open(url+'fonts.css') as response:
            assert response.headers.get_content_type() == 'text/css' and b'imported fonts' in response.read()
        with client.open(url+'fonts/test.ttf') as response:
            assert response.headers.get_content_type() == 'font/ttf' and response.read().endswith(b'font-fixture')
        request = urllib.request.Request(url+'music/test.ogg', headers={'Range':'bytes=10-19'})
        with client.open(request) as response:
            assert response.status == 206 and response.read() == bytes(range(10,20))
        print('Portable server startup, library, optional fonts and byte ranges passed')
    finally:
        proc.terminate()
        proc.communicate(timeout=10)
