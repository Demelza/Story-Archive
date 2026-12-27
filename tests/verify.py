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
        lines+=bool(s.get('text'))
        if s.get('anim') and s.get('bg','').endswith('_home.webp'):
            lobbies[Path(s['bg']).stem].add(s['anim'])
        for key,folder in [('bg','images'),('popup','images'),('music','music'),('sound','effects'),
                           ('korean',''),('japanese','')]:
            require(folder,s.get(key))
        # Recordings of in-game cutscenes are up to the user.
        if s.get('video') and not s['video'].startswith('sccutscene_'):
            for f in videos[s['video']]:
                require('video',f)
        for cue in s.get('cues',[]):
            if cue['model']:
                actors.add(cue['model'])
gallery=[]
if (assets/'lobbies/index.json').is_file():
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
if (assets/'live/index.json').is_file():
    live=read('live/index.json')
    for memo in gallery:
        assert memo['model']+'.webp' in live,memo['model']
    for name,scene in live.items():
        for rig in scene['layers']+scene['intro']:
            require('live',rig+'.skel')
            require('live',rig+'.atlas')
        for clip in scene['voices'].values():
            for path in clip.values():
                require('live',path)
for model in actors:
    data=read('cast/'+model+'.json')
    assert 'default' in data['poses']
    for layer in data['layers']:
        require('cast',layer['page']+'.webp')
        assert len(layer['uv'])==len(layer['xy'])
        assert all(0<=2*i<len(layer['xy']) for i in layer['triangles'])
print(Counter(e['category'] for e in episodes))
print(f'Checked {len(scenes)} scenes, {lines} text entries, {messages} messages, {len(actors)} character models and {len(gallery)} Memorial Lobbies.')
