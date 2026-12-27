"""Provision local tools and run the importer on Windows x64 or Linux x64."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT/'.tools'
WINDOWS = os.name == 'nt'
RID = 'win-x64' if WINDOWS else 'linux-x64'


def run(command, **kwargs):
    subprocess.run([str(s) for s in command], check=True, **kwargs)


def download(url, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=60) as response, target.open('wb') as output:
                shutil.copyfileobj(response, output)
            return target
        except OSError:
            if attempt == 2:
                raise
            time.sleep(attempt+1)


def metadata(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def checked_archive(url, checksum, algorithm):
    target = TOOLS/'downloads'/url.rsplit('/', 1)[-1]
    def valid():
        if not target.is_file():
            return False
        with target.open('rb') as data:
            return hashlib.file_digest(data, algorithm).hexdigest().lower() == checksum.lower()
    if not valid():
        print('Downloading', target.name, flush=True)
        download(url, target)
        if not valid():
            raise RuntimeError(f'Checksum mismatch for {target.name}. Please retry setup.')
    return target


def unpack(archive, destination):
    destination.mkdir(parents=True, exist_ok=True)
    if archive.suffix == '.zip':
        with zipfile.ZipFile(archive) as source:
            for entry in source.infolist():
                if not (destination/entry.filename).resolve().is_relative_to(destination.resolve()):
                    raise ValueError('Unsafe archive entry')
            source.extractall(destination)
    else:
        with tarfile.open(archive) as source:
            source.extractall(destination, filter='data')


def output(command):
    try:
        return subprocess.check_output([str(s) for s in command], text=True, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.CalledProcessError):
        return ''


def dotnet_ready(executable):
    sdks = output([executable, '--list-sdks'])
    runtimes = output([executable, '--list-runtimes'])
    return any(s.startswith('10.') for s in sdks.splitlines()) and 'Microsoft.AspNetCore.App 10.' in runtimes


def dotnet_tool():
    local = TOOLS/('dotnet-'+RID)/('dotnet.exe' if WINDOWS else 'dotnet')
    for executable in [local, shutil.which('dotnet')]:
        if executable and dotnet_ready(executable):
            return Path(executable)
    releases = metadata('https://builds.dotnet.microsoft.com/dotnet/release-metadata/10.0/releases.json')
    version = releases['latest-sdk']
    file = next(f for release in releases['releases'] for sdk in release.get('sdks', [release.get('sdk', {})])
                if sdk.get('version') == version for f in sdk['files'] if f['rid'] == RID
                and f['url'].endswith('.zip' if WINDOWS else '.tar.gz'))
    archive = checked_archive(file['url'], file['hash'], 'sha512')
    unpack(archive, local.parent)
    if not dotnet_ready(local):
        raise RuntimeError('The local .NET SDK could not start. Check the .NET Linux system requirements on a minimal Linux installation.')
    return local


def npm_cli(node):
    candidates = [node.parent/'node_modules/npm/bin/npm-cli.js',
                  node.parent.parent/'lib/node_modules/npm/bin/npm-cli.js']
    npm = shutil.which('npm')
    if npm:
        candidates.append(Path(npm).resolve())
    return next((p for p in candidates if p.is_file() and p.suffix == '.js'), None)


def node_tool():
    local = TOOLS/('node-'+RID)/('node.exe' if WINDOWS else 'bin/node')
    for candidate in [local, shutil.which('node')]:
        if not candidate:
            continue
        node = Path(candidate)
        version = output([node, '--version']).strip().lstrip('v').split('.')[0]
        if version.isdigit() and int(version) >= 22 and (npm := npm_cli(node)):
            return node, npm
    releases = metadata('https://nodejs.org/dist/index.json')
    version = next(r['version'] for r in releases if r['lts'] and int(r['version'].split('.')[0][1:]) >= 22)
    filename = f'node-{version}-'+('win-x64.zip' if WINDOWS else 'linux-x64.tar.xz')
    base = f'https://nodejs.org/dist/{version}/'
    with urllib.request.urlopen(base+'SHASUMS256.txt', timeout=60) as response:
        sums = dict((parts[1].lstrip('*'), parts[0]) for line in response.read().decode().splitlines()
                    if len(parts := line.split()) == 2)
    archive = checked_archive(base+filename, sums[filename], 'sha256')
    with tempfile.TemporaryDirectory(dir=TOOLS, prefix='node-') as stage:
        unpack(archive, Path(stage))
        folder = next(Path(stage).iterdir())
        destination = TOOLS/('node-'+RID)
        if destination.exists():
            shutil.rmtree(destination)
        shutil.move(str(folder), destination)
    return local, npm_cli(local)


def replace_app(staged):
    current = ROOT/'app'
    previous = ROOT/'.backups'/('app-'+str(time.time_ns()))
    if current.exists():
        previous.parent.mkdir(exist_ok=True)
        current.rename(previous)
    try:
        staged.rename(current)
    except OSError:
        if previous.exists():
            previous.rename(current)
        raise
    if previous.exists():
        shutil.rmtree(previous)


def main(argv=None):
    parser = argparse.ArgumentParser(description='Install the viewer and import a user-supplied Global PC installation.')
    parser.add_argument('game', nargs='?', help='Game installation, BlueArchive_Data, or Resource folder')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--skip-import', action='store_true', help='Set up tools and rebuild the application only')
    mode.add_argument('--fonts-only', action='store_true', help='Import the story fonts and rebuild, keeping the existing library')
    mode.add_argument('--interactions-only', action='store_true', help='Add MemoLobbies to an existing animated lobby import')
    mode.add_argument('--memo-fx-only', action='store_true', help='Import visual effects for an existing MemoLobbies gallery')
    mode.add_argument('--emotes-only', action='store_true', help='Refresh character motions and emotes for an existing story library')
    mode.add_argument('--audio-only', action='store_true', help='Refresh story voice clips, sound cues and music variants')
    mode.add_argument('--illustrations-only', action='store_true', help='Add animated Spine illustrations and their voice clips')
    mode.add_argument('--story-fx-only', action='store_true', help='Refresh story effects, camera, radio, character motions and emotes')
    mode.add_argument('--battles-only', action='store_true', help='Add battle interludes to an existing library')
    parser.add_argument('--table-key', help='Override the table format key for another compatible game build')
    args = parser.parse_args(argv)
    if platform.system() not in ('Windows', 'Linux') or platform.machine().lower() not in ('x86_64', 'amd64'):
        raise RuntimeError('This installer currently supports Windows x64 and Linux x64.')
    from importer import locate_resource, import_assets, import_emotes, import_memo_effects, refresh_lobby_layers
    source = None
    refresh_scripts = args.emotes_only or args.story_fx_only or args.audio_only or args.illustrations_only
    if refresh_scripts and not (ROOT/'Assets/library.json').is_file():
        raise ValueError('Refreshing story scripts requires an existing imported story library.')
    if args.fonts_only and not (ROOT/'Assets/library.json').is_file():
        raise ValueError('--fonts-only requires an existing imported story library. Run the normal installer first.')
    if args.interactions_only and not (ROOT/'Assets/lobbies/voices.json').is_file():
        raise ValueError('--interactions-only requires animated lobby assets. Run the normal installer first.')
    if args.memo_fx_only and not (ROOT/'Assets/lobbies/index.json').is_file():
        raise ValueError('--memo-fx-only requires an existing MemoLobbies gallery. Run the normal installer first.')
    if args.battles_only and not (ROOT/'Assets/library.json').is_file():
        raise ValueError('--battles-only requires an existing imported story library. Run the normal installer first.')
    if not args.skip_import:
        game = args.game or (str(ROOT/'BlueArchive') if (ROOT/'BlueArchive').exists() else
                             input('Path to your Blue Archive Global PC installation: ').strip().strip('"'))
        source = locate_resource(Path(game).expanduser())
    TOOLS.mkdir(exist_ok=True)
    uv = os.environ.get('BA_SETUP_UV') or shutil.which('uv')
    if not uv:
        raise RuntimeError('Start setup with install.sh or install.bat.')
    venv = ROOT/'.venv'
    python = venv/('Scripts/python.exe' if WINDOWS else 'bin/python')
    if not python.is_file():
        if venv.exists():
            venv.rename(TOOLS/('previous-venv-'+str(time.time_ns())))
        run([uv, 'venv', '--python', sys.executable, venv])
    print('Installing import dependencies', flush=True)
    run([uv, 'pip', 'install', '--python', python, '-r', ROOT/'import/requirements.txt'])
    dotnet = dotnet_tool()
    node, npm = node_tool()
    os.environ['DOTNET_ROOT'] = str(dotnet.resolve().parent)
    os.environ['DOTNET_CLI_HOME'] = str(TOOLS/'dotnet-home')
    os.environ['DOTNET_SKIP_FIRST_TIME_EXPERIENCE'] = '1'
    os.environ['DOTNET_GENERATE_ASPNET_CERTIFICATE'] = 'false'
    os.environ['DOTNET_CLI_TELEMETRY_OPTOUT'] = '1'
    os.environ['NUGET_PACKAGES'] = str(TOOLS/'nuget')
    os.environ['npm_config_cache'] = str(TOOLS/'cache/npm')
    print('Installing Spine reader and publishing the application', flush=True)
    run([node, npm, 'ci', '--prefix', ROOT/'import', '--no-audit', '--no-fund'])
    staged = Path(tempfile.mkdtemp(dir=ROOT, prefix='.publish-'))
    run([dotnet, 'publish', ROOT/'viewer', '-c', 'Release', '--no-self-contained', '-o', staged])
    if not (staged/'web/spine.js').is_file() or not (staged/'Spine-LICENSE.txt').is_file():
        raise RuntimeError('The build did not include the Spine WebGL runtime and its license.')
    native = next(staged.glob(f'runtimes/{RID}/native/*webp.*'), None)
    if native is None:
        raise RuntimeError('The build did not include the native WebP runtime.')
    if WINDOWS:
        # Managed CPython includes Microsoft's redistributable C runtime. Copy it
        # beside WebP so the viewer also runs without a machine-wide VC install.
        for runtime in Path(sys.executable).parent.glob('vcruntime140*.dll'):
            shutil.copy2(runtime, native.parent/runtime.name)
            shutil.copy2(runtime, staged/runtime.name)
    run([dotnet, staged/'StoryViewer.dll', '--check-runtime'])
    replace_app(staged)
    (ROOT/'.setup-state.json').write_text(json.dumps({'platform':RID, 'dotnet':str(dotnet), 'python':str(python), 'node':str(node)}, indent=2)+'\n')
    if source:
        if args.battles_only:
            env = dict(os.environ, BA_RESOURCE_ROOT=str(source))
            if args.table_key:
                env['BA_TABLE_KEY'] = args.table_key
            run([python, ROOT/'import/battles.py', '--tables'], cwd=ROOT, env=env)
            run([dotnet, ROOT/'app/StoryViewer.dll', '--battles'], cwd=ROOT)
        elif refresh_scripts:
            import_emotes(ROOT, source, python, dotnet, args.table_key, weather=args.story_fx_only,
                          audio_node=node if args.audio_only or args.illustrations_only else None,
                          illustrations=args.illustrations_only)
        elif args.memo_fx_only or args.interactions_only:
            if args.memo_fx_only:
                import_memo_effects(ROOT, source, python)
            refresh_lobby_layers(ROOT, source, python, node, dotnet)
            run([python, ROOT/'import/interactions.py'], cwd=ROOT, env=dict(os.environ, BA_RESOURCE_ROOT=str(source)))
        elif args.fonts_only:
            run([python, ROOT/'import/fonts.py'], cwd=ROOT, env=dict(os.environ, BA_RESOURCE_ROOT=str(source)))
        else:
            import_assets(ROOT, source, python, node, dotnet, args.table_key)
    print('Setup complete. Start with '+('run.bat' if WINDOWS else './run.sh'), flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError, StopIteration) as error:
        detail = str(error) or 'No compatible tool download was found for this platform.'
        print(f'Setup failed: {detail}', file=sys.stderr)
        sys.exit(1)
