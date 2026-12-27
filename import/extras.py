from extract import root, out, catalog, end, work, load_bundle
from pathlib import Path
import UnityPy, xxhash, struct, json, sys
from collections import defaultdict

def voices():
    wanted=set()
    with (work/'ScenarioScript.bin').open('rb') as f:
        while size:=f.read(4):
            row=f.read(int.from_bytes(size,'little'))
            p=struct.unpack_from('<I',row)[0]
            vt=p-struct.unpack_from('<i',row,p)[0]
            if struct.unpack_from('<H',row,vt)[0]>=32:
                off=struct.unpack_from('<H',row,vt+30)[0]
                if off: wanted.add(struct.unpack_from('<I',row,p+off)[0])
    lobby_voices=defaultdict(dict)
    for lang in ('kr', 'jp'):
        (out/lang).mkdir(exist_ok=True)
    for lang, file, clip in recordings(lambda file: 'memoriallobby' in file.stem.lower() or voice_id(file) in wanted):
        path = f'{lang}/{voice_id(file)}.ogg'
        (out/path).write_bytes(clip)
        if 'memoriallobby' in file.stem.lower():
            lobby_voices[file.stem.lower()][lang] = path
    (out/'lobbies').mkdir(exist_ok=True)
    (out/'lobbies/voices.json').write_text(json.dumps(lobby_voices))

def voice_id(file):
    return xxhash.xxh32(file.stem.encode()).intdigest()


def recordings(wanted):
    groups = defaultdict(list)
    for path, bucket, kind in catalog():
        if kind == 1 and 'VOC_' in str(path):
            groups[bucket, path.parent].append((path, wanted(path)))
    for (bucket, folder), entries in groups.items():
        lang = folder.parts[1][-2:].lower()
        if lang not in ('kr', 'jp') or not any(match for _, match in entries):
            continue
        path = root/('Preload' if bucket == 2 else 'GameData')/'MediaResources'/folder.with_suffix('.molru')
        if not path.exists():
            continue
        data = path.read_bytes()
        i = 53
        for file, match in entries:
            j = end(data, i)
            if match:
                yield lang, file, data[i:j]
            i = j
        if len(data)-i != int.from_bytes(data[-4:], 'little')+4:
            raise ValueError(path)


def scene_voices():
    tracks = json.loads((work/'scene-speech.json').read_text())
    wanted = {name for cues in tracks.values() for name in cues}
    dest = out/'audio'
    dest.mkdir(exist_ok=True)
    clips = defaultdict(dict)
    for lang, file, data in recordings(lambda file: file.stem.lower() in wanted):
        key = file.stem.lower()
        path = f'audio/{lang}_{key}.ogg'
        (out/path).write_bytes(data)
        clips[key]['japanese' if lang == 'jp' else 'korean'] = path
    index = {}
    for track, cues in tracks.items():
        events = sorted((time, key) for key, time in cues.items() if key in clips)
        if events:
            # The reader starts with the spoken caption, skipping the animation lead-in.
            index[track] = [dict(time=time-events[0][0], **clips[key]) for time, key in events]
    (dest/'index.json').write_text(json.dumps(index))
    print(f'Found {len(clips)} scene voices on {len(index)} tracks', flush=True)


def covers():
    dest=out/'covers'
    dest.mkdir(exist_ok=True)
    for group in ['03_scenario-05_mode','03_scenario-06_event','01_common-01_character']:
        for f in sorted(root.glob('*/Windows/*uis-'+group+'-*.bundle')):
            for o in load_bundle(f).objects:
                if o.type.name!='Texture2D':continue
                obj=o.read()
                name=Path(obj.m_Name).name.lower()
                if not name or 'atlas' in name:continue
                img=obj.image
                img.thumbnail((1280,900))
                img.save(dest/(name+'.webp'),quality=92,method=2)
        print(group,flush=True)

if __name__=='__main__':
    if '--audio' in sys.argv:
        scene_voices()
    else:
        voices()
        covers()
