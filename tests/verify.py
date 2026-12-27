"""Verify every reference using only the offline library, without the game."""
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

assets = Path(sys.argv[1] if len(sys.argv)>1 else 'Assets')

def read(path):
    return json.loads((assets/path).read_text())

def require(folder, filename):
    if filename:
        path = assets/folder/filename
        assert path.is_file() and path.stat().st_size, path

episodes=read('library.json')
ids={e['id'] for e in episodes}
assert len(ids)==len(episodes)
videos=read('video/index.json')
if (assets/'fonts/story.css').is_file():
    for name in ('NotoSans-Regular', 'NotoSans-Bold'):
        require('fonts', name+'.ttf')
        assert (assets/'fonts'/(name+'.ttf')).read_bytes()[:4] in (b'\x00\x01\x00\x00', b'OTTO', b'true')
scenes=set()
actors=set()
emotes = None
weather = None
illustrations = None
if (assets/'illustrations').exists():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'setup'))
    from importer import verify_illustrations, verify_illustration_cue
    illustrations = verify_illustrations(assets/'illustrations')
    print(f'Checked {len(illustrations)} animated story illustrations.')
if (assets/'weather').exists():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'setup'))
    from importer import verify_weather, verify_scene_effects
    weather = verify_weather(assets/'weather')
    print(f'Checked {len(weather)} story effects and filters.')
if (assets/'audio').exists():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'setup'))
    from importer import verify_audio
    tracks = verify_audio(assets/'audio')
    print(f'Checked {len(tracks)} scene voice tracks.')
emote_count = 0
if (assets/'emotes').exists():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'setup'))
    from importer import verify_emotes
    emotes = verify_emotes(assets/'emotes')
lobbies=defaultdict(set)
lines=messages=0
for e in episodes:
    for key in ('icon','art'):
        require('covers',e[key])
    if battle := e.get('battle'):
        assert 0 <= battle.get('boundary',0) <= len(e['groups']),e['id']
        assert e['category'] in ('Main Story','Events'),e['id']
        for key,folder in [('sound','effects'),('badge','images'),('music','music')]:
            require(folder,battle.get(key))
    if e.get('kind')=='chat' or (e['id'].startswith('t') and not e['groups']):
        rows=read('scenes/'+e['id']+'.json')
        messages+=len(rows)
        links={}
        for m in rows:
            require('images',m.get('image'))
            if m.get('story'):
                assert 'r'+str(m['story']) in ids, m['story']
            links.setdefault(m['group'],set()).add(m.get('next'))
        seen=set()
        todo=[rows[0]['group']]
        while todo:
            group=todo.pop()
            # Some terminal messages point beyond the last group in this release.
            if group in links and group not in seen:
                seen.add(group)
                todo.extend(links[group])
        assert seen==set(links),e['id']
    else:
        assert e['groups'],e['id']
        scenes.update(e['groups'])
for group in scenes:
    rows=read(f'scenes/{group}.json')
    assert any((s.get('text') or s.get('video')) and not s.get('branch') for s in rows),group
    for s in rows:
        if illustrations:
            verify_illustration_cue(s, illustrations)
        if weather:
            verify_scene_effects(s, weather)
        lines+=bool(s.get('text'))
        if s.get('lobbyAnimation'):
            lobbies[Path(s['bg']).stem].add(s['lobbyAnimation'])
        for key,folder in [('bg','images'),('popup','images'),('music','music'),('sound','effects'),
                           ('musicKorean','music'),('musicEnglish','music'),('korean',''),('japanese','')]:
            require(folder,s.get(key))
        for clip in s.get('speech', []):
            require('', clip.get('japanese'))
            require('', clip.get('korean'))
        if emotes:
            for cue in [*s.get('before', []), s]:
                if name := cue.get('emoteSound'):
                    assert emotes[name].get('sound'), (group, name)
        if s.get('video'):
            for f in videos[s['video']]:
                require('video',f)
        for cue in s.get('cues',[]):
            if emotes is not None and cue.get('action') == 'em':
                assert cue.get('emote') in emotes, (group, cue)
                emote_count += 1
            if cue['model']:
                actors.add(cue['model'])
if emotes is not None:
    print(f'Checked {emote_count} story cues against {len(emotes)} emotes.')
if (assets/'lobbies/index.json').is_file():
    if (assets/'memo-fx').exists():
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'setup'))
        from importer import verify_memo_effects
        effects = verify_memo_effects(assets/'memo-fx', assets/'lobbies/index.json')
        print(f'Checked effects for {len(effects)} MemoLobbies.')
    gallery=read('lobbies/index.json')
    assert len({m['model'] for m in gallery}) == len(gallery)
    for memo in gallery:
        assert memo['model'] in lobbies and memo['name'],memo['model']
        require('lobbies',memo['model']+'_preview.webp')
        require('music',memo['music'])
        for box in memo['zones']:
            assert box['w'] > 0 and box['h'] > 0,(memo['model'],box)
            if box.get('bone'):
                assert len(box['limits'])==4,box
                for field in ('dragSpeed', 'releaseSpeed'):
                    if field in box:
                        assert 0 < box[field] <= 1,box
for model,animations in lobbies.items():
    lobby=read(f'lobbies/{model}.json')
    assert model in lobby['rigs'],model
    available=set(lobby['rigs'][model]['animations'])
    if 'Idle' in available:
        available.add('Idle_01')
    assert animations <= available, (model, animations-available)
    for rig,info in lobby['rigs'].items():
        require('lobbies',rig+'.skel')
        require('lobbies',rig+'.atlas')
        for page in info['pages']:
            require('lobbies',page+'.webp')
        for clips in info['speech'].values():
            assert all(c['key'] in lobby['voices'] for c in clips),rig
    for clip in lobby['voices'].values():
        for path in clip.values():
            require('',path)
for model in actors:
    data=read('cast/'+model+'.json')
    assert 'default' in data['poses']
    for layer in data['layers']:
        require('cast',layer['page']+'.webp')
        assert len(layer['uv'])==len(layer['xy'])
        assert all(0<=2*i<len(layer['xy']) for i in layer['triangles'])
print(Counter(e['category'] for e in episodes))
print(f'Checked {len(scenes)} scenes, {lines} text entries, {messages} messages, {len(actors)} character models and {len(lobbies)} Memorial Lobbies.')
