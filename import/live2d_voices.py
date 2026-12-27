"""Extract the voice clips named by rig events and write the scene index."""
import json
import re
from collections import defaultdict
from pathlib import Path
from extract import root, catalog, end

out = Path('Assets/live')

def clip_key(value):
    name = value.replace('\\', '/').rsplit('/', 1)[-1].lower()
    for ext in ('.ogg', '.wav', '.mp3'):
        name = name.removesuffix(ext)
    return name

def voices(wanted):
    found, groups = defaultdict(dict), defaultdict(list)
    for path, bucket, kind in catalog():
        if kind == 1 and 'VOC_' in str(path):
            groups[bucket, path.parent].append(path)
    for (bucket, folder), files in groups.items():
        lang = next((l for l in ('jp', 'kr') if 'VOC_'+l.upper() in folder.parts), None)
        if not lang or not any(f.stem.lower() in wanted for f in files):
            continue
        pack = root/('Preload' if bucket == 2 else 'GameData')/'MediaResources'/folder.with_suffix('.molru')
        if not pack.is_file():
            continue
        data = pack.read_bytes()
        i = 53
        for file in files:
            j = end(data, i)
            key = file.stem.lower()
            if key in wanted:
                name = f'{lang}_{key}.ogg'
                (out/name).write_bytes(data[i:j])
                found[key][lang] = name
            i = j
        if len(data)-i != int.from_bytes(data[-4:], 'little')+4:
            raise ValueError(f'Catalog mismatch in {pack}')
    return found

def main():
    rigs = json.loads(Path('.import/live2d.json').read_text(encoding='utf-8'))
    wanted = {clip_key(e) for rig in rigs.values() for e in rig['events']}
    found = voices(wanted)
    intros = {}
    for name in rigs:
        if name.endswith('_home'):
            pattern = re.escape(name.removesuffix('_home'))+r'_(?:scene(?:_\d+)?|\d\d)'
            intros[name] = sorted(n for n in rigs if re.fullmatch(pattern, n))
    intro_rigs = {n for parts in intros.values() for n in parts}
    scenes = {}
    for name, rig in rigs.items():
        if name.endswith('_bg') or name in intro_rigs:
            continue
        background = name.removesuffix('_home')+'_bg' if name.endswith('_home') else ''
        layers = [n for n in (background, name) if n in rigs]
        events = {e for n in layers+intros.get(name, []) for e in rigs[n]['events']}
        scenes[name+'.webp'] = {
            'layers': layers,
            'intro': intros.get(name, []),
            'animations': rig['animations'],
            'voices': {clip_key(e): found[clip_key(e)] for e in sorted(events) if clip_key(e) in found},
        }
    (out/'index.json').write_text(json.dumps(scenes), encoding='utf-8')
    print(sum(bool(s['intro']) for s in scenes.values()), 'scenes have an intro')
    missing = sorted(wanted - found.keys())
    print(f'{len(scenes)} animated scenes, {len(found)} of {len(wanted)} event names matched a voice clip')
    if missing:
        print('Unmatched event names (first 20):', ', '.join(missing[:20]))

if __name__ == '__main__':
    main()
