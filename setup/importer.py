"""Stage and verify imported assets before replacing the active library."""
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
import time


def locate_resource(game):
    game = game.resolve()
    candidates = [game, game/'BlueArchive_Data/StreamingAssets/PUB/Resource',
                  game/'StreamingAssets/PUB/Resource', game/'PUB/Resource']
    for candidate in candidates:
        if (candidate/'Preload/TableBundles/ExcelDB.db').is_file():
            if not (candidate/'Catalog/MediaResources/MediaCatalog.bytes').is_file():
                raise ValueError('The installation is missing its media catalog.')
            if not (candidate/'GameData/Windows').is_dir():
                raise ValueError('Expected the Global PC installation with Windows asset bundles.')
            return candidate
    raise ValueError('Cannot find Preload/TableBundles/ExcelDB.db in the supplied Global PC installation.')


def verify_memo_effects(folder, gallery):
    models = {entry['model'] for entry in json.loads(gallery.read_text(encoding='utf-8'))}
    scenes = json.loads((folder/'index.json').read_text())
    if not scenes or not scenes.keys() <= models:
        raise ValueError('Effects index does not match the MemoLobby gallery.')
    verify_effect_files(folder, scenes)
    return scenes


def verify_effect_files(folder, scenes):
    def check_textures(value):
        if isinstance(value, dict):
            if 'file' in value:
                name = value['file']
                if not re.fullmatch(r'fxtex_[0-9a-f]{24}\.png', name) or not (folder/name).stat().st_size:
                    raise ValueError(f'Invalid effects texture {name}')
            for child in value.values():
                check_textures(child)
        elif isinstance(value, list):
            for child in value:
                check_textures(child)

    for model, name in scenes.items():
        if not re.fullmatch('[a-z0-9_-]+', model) or name != f'fx_{model}.json':
            raise ValueError(f'Invalid effects file {name}')
        data = json.loads((folder/name).read_text())
        if model not in data['rigs'] or not isinstance(data['systems'], list):
            raise ValueError(f'Incomplete effects for {model}')
        for rig, layer in data.get('backgrounds', {}).items():
            if rig not in data['rigs'] or not re.fullmatch('[a-z0-9_-]+_background', rig) or not layer['pages']:
                raise ValueError(f'Invalid background rig {rig}')
            for filename in [rig+'.skel', rig+'.atlas', *(page+'.webp' for page in layer['pages'])]:
                if not re.fullmatch(r'[a-z0-9_-]+_background[a-z0-9_-]*\.(?:skel|atlas|webp)', filename) or not (folder/filename).stat().st_size:
                    raise ValueError(f'Invalid background file {filename}')
        check_textures(data)


def verify_illustrations(folder):
    models, effects = {}, {}
    for path in folder.glob('sc*.json'):
        model = path.stem
        data = json.loads(path.read_text())
        rig = data['rigs'][model]
        if not re.fullmatch(r'sc[0-9_]+', model) or not rig['pages'] or not rig['animations']:
            raise ValueError(f'Incomplete illustration {model}')
        for name in [model+'.skel', model+'.atlas', *(page+'.webp' for page in rig['pages'])]:
            if not re.fullmatch(r'sc[0-9_]+\.(?:skel|atlas|webp)', name) or not (folder/name).stat().st_size:
                raise ValueError(f'Invalid illustration file {name}')
        models[model] = set(rig['animations'])
        if data.get('effects'):
            effects[model] = data['effects']
    if not models:
        raise ValueError('No story illustrations found.')
    verify_effect_files(folder, effects)
    return models


def verify_illustration_cue(step, models):
    model = Path(step.get('bg', '')).stem
    animation = step.get('illustration')
    if not animation and not re.fullmatch(r'sc[0-9_]+', model):
        return
    if model not in models or not animation or (animation != 'Idle_01' and animation not in models[model]):
        raise ValueError(f'Missing illustration or animation for {model} ({animation})')


def import_memo_effects(project, source, python):
    gallery = project/'Assets/lobbies/index.json'
    target = project/'Assets/memo-fx'
    with tempfile.TemporaryDirectory(dir=project, prefix='.import-') as stage:
        subprocess.run([python, project/'import/scene_fx.py', gallery], cwd=stage, check=True,
                       env=dict(os.environ, BA_RESOURCE_ROOT=str(source), PYTHONUNBUFFERED='1'))
        folder = Path(stage)/'Assets/memo-fx'
        scenes = verify_memo_effects(folder, gallery)
        backup = None
        if target.exists():
            old = json.loads((target/'index.json').read_text())
            if old.keys() - scenes.keys():
                raise ValueError('Effects refresh lost existing scenes. Keeping previous effects.')
            backup = project/'.backups'/f'memo-fx-{time.time_ns()}'
            backup.parent.mkdir(exist_ok=True)
            target.rename(backup)
        try:
            folder.rename(target)
        except OSError:
            if backup:
                backup.rename(target)
            raise


def refresh_lobby_layers(project, source, python, node, dotnet):
    """Upgrade layered stills and missing opening rigs without rebuilding the story library."""
    assets = project/'Assets'
    lobbies = assets/'lobbies'
    effects = assets/'memo-fx'
    stills, openings = set(), set()
    if (lobbies/'hoshino_home.json').is_file():
        stills.add('hoshino_home')  # Also works on libraries without an effects index.
    if (effects/'index.json').is_file():
        for model, filename in json.loads((effects/'index.json').read_text()).items():
            if not re.fullmatch('[a-z0-9_-]+_home', model) or filename != f'fx_{model}.json':
                raise ValueError(f'Invalid effects file {filename}')
            scene = json.loads((effects/filename).read_text())
            if scene.get('backgrounds') or model[:-5]+'bg_home' in scene['rigs']:
                stills.add(model)
            if any(re.search(r'_\d+$', name) for name in scene['rigs']):
                openings.add(model)
    if not stills and not openings:
        return
    with tempfile.TemporaryDirectory(dir=project, prefix='.import-') as stage:
        dest = Path(stage)/'Assets'
        (dest/'images').mkdir(parents=True)
        (dest/'lobbies').mkdir()
        shutil.copyfile(lobbies/'voices.json', dest/'lobbies/voices.json')
        env = dict(os.environ, BA_RESOURCE_ROOT=str(source))
        for cmd in ([python, project/'import/memories.py', *sorted(stills | openings)],
                    [node, project/'import/poses.mjs', '--memories'],
                    [python, project/'import/lobbies.py'],
                    [dotnet, project/'app/StoryViewer.dll', '--memories']):
            subprocess.run(cmd, cwd=stage, env=env, check=True)
        files = [Path('images')/(model+'.webp') for model in stills]
        for model in openings:
            path = Path('lobbies')/(model+'.json')
            old = json.loads((assets/path).read_text())
            updated = json.loads((dest/path).read_text())
            for name, info in updated['rigs'].items():
                if not re.search(r'_\d+$', name):
                    continue
                old['rigs'][name] = info
                files.extend(Path('lobbies')/(name+ext) for ext in ('.skel', '.atlas'))
                files.extend(Path('lobbies')/(page+'.webp') for page in info['pages'])
            old['voices'].update(updated['voices'])
            (dest/path).write_text(json.dumps(old))
            files.append(path)
        if not all((dest/path).is_file() and (dest/path).stat().st_size for path in files):
            raise ValueError('Missing lobby layers in this game version.')
        for path in dict.fromkeys(files):
            (dest/path).replace(assets/path)


def verify_audio(folder):
    tracks = json.loads((folder/'index.json').read_text())
    if not tracks:
        raise ValueError('No scene voice clips found. Check the game installation.')
    for name, events in tracks.items():
        times = [event['time'] for event in events]
        if not times or times[0] != 0 or times != sorted(times):
            raise ValueError(f'Invalid voice timing on {name}')
        for event in events:
            paths = [event[lang] for lang in ('japanese', 'korean') if event.get(lang)]
            if not paths:
                raise ValueError(f'Missing recording on {name}')
            for path in paths:
                if not re.fullmatch(r'audio/(jp|kr)_[a-z0-9_-]+\.ogg', path):
                    raise ValueError(f'Invalid recording path {path}')
                with (folder.parent/path).open('rb') as clip:
                    if clip.read(4) != b'OggS':
                        raise ValueError(f'Invalid recording {path}')
    return tracks


def verify_emotes(folder):
    index = json.loads((folder/'index.json').read_text())
    if not index or not (folder/'motions.css').stat().st_size:
        raise ValueError('Missing character animations or emotes.')
    for name, emote in index.items():
        if not emote['parts'] or emote['length'] <= 0 or any(not part['frames'] for part in emote['parts']):
            raise ValueError(f'Empty emote {name}')
        files = [part['image'] for part in emote['parts']]
        if 'sound' in emote:
            files.append(emote['sound']['file'])
        for file in files:
            if not re.fullmatch(r'emote_[a-z0-9_-]+\.(?:png|wav)', file) or not (folder/file).stat().st_size:
                raise ValueError(f'Invalid emote asset {file}')
    return index


TONES = {'shader_' + tone + layer for tone in ('gray', 'sepia_brown', 'night_vision') for layer in ('', '_bg')}


def verify_weather(folder):
    names = set(json.loads((folder/'index.json').read_text()))
    if not names or not (folder/'scanlines.png').stat().st_size:
        raise ValueError('Missing environmental effects or radio texture.')
    for name in names:
        if not re.fullmatch('[a-z0-9_-]+', name):
            raise ValueError(f'Invalid effect {name}')
        data = json.loads((folder/f'weather_{name}.json').read_text())
        if not data['systems'] or any(s['layer'] not in range(4) for s in data['systems']):
            raise ValueError(f'Invalid particle system in {name}')
        files = []
        for system in data['systems']:
            for material in [system['material'], system.get('trail', {}).get('material')]:
                if material:
                    files.extend(t['file'] for t in material['textures'].values() if t)
        if sound := data.get('sound'):
            files.extend([sound['file'], *sound.get('others', [])])
        for file in files:
            if not re.fullmatch(r'fxtex_[0-9a-f]{24}\.png|weather_[a-z0-9_-]+\.wav', file) or not (folder/file).stat().st_size:
                raise ValueError(f'Invalid effect asset {file}')
    return names | TONES


def verify_scene_effects(step, effects):
    for row in [*step.get('before', []), step]:
        for name in [*row.get('weather', []), *(item['effect'] for item in row.get('bursts', []))]:
            if name not in effects:
                raise ValueError(f'Missing story effect {name}')
        if 'camera' in row and row['camera']['width'] <= 0:
            raise ValueError('Invalid camera width')


def import_emotes(project, source, python, dotnet, table_key=None, weather=False, audio_node=None, illustrations=False):
    assets = project/'Assets'
    env = dict(os.environ, BA_RESOURCE_ROOT=str(source), PYTHONUNBUFFERED='1')
    if table_key:
        env['BA_TABLE_KEY'] = table_key
    elif (project/'.table-format').is_file():
        env.setdefault('BA_TABLE_KEY', (project/'.table-format').read_text().strip())
    with tempfile.TemporaryDirectory(dir=project, prefix='.import-') as stage:
        subprocess.run([python, project/'import/emotes.py', '--tables'], cwd=stage, env=env, check=True)
        if audio_node:
            for cmd in ([python, project/'import/memories.py', '--illustrations' if illustrations else '--audio'],
                        [audio_node, project/'import/story_audio.mjs', *(['--illustrations'] if illustrations else [])],
                        [python, project/'import/extras.py', '--audio']):
                subprocess.run(cmd, cwd=stage, env=env, check=True)
        if illustrations:
            subprocess.run([python, project/'import/illustrations.py'], cwd=stage, env=env, check=True)
        if weather:
            subprocess.run([python, project/'import/weather.py'], cwd=stage, env=env, check=True)
        subprocess.run([dotnet, project/'app/StoryViewer.dll', '--refresh-scripts', assets],
                       cwd=stage, env=env, check=True)
        new = Path(stage)/'Assets'
        if audio_node:
            verify_audio(new/'audio')
        models = verify_illustrations(new/'illustrations') if illustrations else None
        index = verify_emotes(new/'emotes')
        effects = verify_weather(new/'weather') if weather else None
        # A partial upgrade may only annotate existing cues. Compare every row
        # before swapping folders so that saved script offsets remain valid.
        def without_effects(path, check=False):
            rows = json.loads(path.read_text(encoding='utf-8'))
            for step in rows:
                if check and effects:
                    verify_scene_effects(step, effects)
                if check and models:
                    verify_illustration_cue(step, models)
                for field in ('camera', 'shake', 'weather', 'bursts', 'before', 'musicKorean',
                              'musicEnglish', 'speech', 'speechDelay', 'speechOffset', 'emoteSound', 'illustration'):
                    step.pop(field, None)
                for cue in step.get('cues', []):
                    cue.pop('radio', None)
                    key = cue.pop('emote', None)
                    if check and cue.get('action') == 'em' and key not in index:
                        raise ValueError(f'Unknown emote {key} in {path.name}')
            return rows
        if any(not (assets/'scenes'/p.name).is_file() for p in (new/'scenes').glob('*.json')):
            raise ValueError('This game version adds stories. Run a full import to update your library.')
        for path in (assets/'scenes').iterdir():
            candidate = new/'scenes'/path.name
            if path.name.startswith('t') or path.suffix != '.json':
                shutil.copy2(path, candidate)
            elif not candidate.is_file() or without_effects(path) != without_effects(candidate, check=True):
                raise ValueError(f'Story {path.name} differs from your library. Use the same game version or run a full import.')
        backup = project/'.backups'/f'emotes-{time.time_ns()}'
        backup.mkdir(parents=True)
        moved = []
        try:
            folders = ['scenes', 'emotes']
            if weather:
                folders.append('weather')
            if audio_node:
                folders.append('audio')
            if illustrations:
                folders.append('illustrations')
            for name in folders:
                if (assets/name).exists():
                    (assets/name).rename(backup/name)
                moved.append(name)
                (new/name).rename(assets/name)
        except OSError:
            for name in reversed(moved):
                if (assets/name).exists():
                    (assets/name).rename(new/name)
                if (backup/name).exists():
                    (backup/name).rename(assets/name)
            raise
        print(f'Previous scenes kept at {backup}', flush=True)


def import_assets(project, source, python, node, dotnet, table_key=None):
    source = locate_resource(source)
    if shutil.disk_usage(project).free < 20*1024**3:
        print('Allow about 20 GiB for assets and temporary textures. Available space may be insufficient.', flush=True)
    stage = Path(tempfile.mkdtemp(dir=project, prefix='.import-'))
    env = dict(os.environ, BA_RESOURCE_ROOT=str(source), PYTHONUNBUFFERED='1')
    if table_key:
        env['BA_TABLE_KEY'] = table_key
    elif (project/'.table-format').is_file():
        env.setdefault('BA_TABLE_KEY', (project/'.table-format').read_text().strip())

    def run(*command):
        subprocess.run([str(s) for s in command], cwd=stage, env=env, check=True)

    print(f'Importing from {source}\nTemporary files in {stage}', flush=True)
    try:
        for script in ('extract.py', 'fonts.py', 'portraits.py'):
            run(python, project/'import'/script)
        run(node, project/'import/poses.mjs')
        for script in ('extras.py', 'videos.py', 'effects.py', 'battles.py', 'memories.py'):
            run(python, project/'import'/script)
        run(node, project/'import/story_audio.mjs', '--illustrations')
        run(python, project/'import/illustrations.py')
        run(python, project/'import/extras.py', '--audio')
        run(node, project/'import/poses.mjs', '--memories')
        run(python, project/'import/lobbies.py')
        run(dotnet, project/'app/StoryViewer.dll', '--memories')
        run(dotnet, project/'app/StoryViewer.dll', '--compile')
        run(python, project/'import/interactions.py')
        run(python, project/'import/scene_fx.py')
        run(python, project/'import/emotes.py')
        run(python, project/'import/weather.py')
        run(python, project/'tests/verify.py')
    except BaseException:
        print(f'Import did not finish. The active library was preserved. Diagnostic files remain in {stage}', flush=True)
        raise
    previous = None
    if (project/'Assets').exists():
        previous = project/'.backups'/f'Assets-{time.time_ns()}'
        previous.parent.mkdir(exist_ok=True)
        (project/'Assets').rename(previous)
    try:
        (stage/'Assets').rename(project/'Assets')
    except OSError:
        if previous:
            previous.rename(project/'Assets')
        raise
    shutil.rmtree(stage)
    if previous:
        print(f'Previous library kept at {previous}', flush=True)
