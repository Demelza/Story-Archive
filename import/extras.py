from extract import root, out, catalog, end, work, load_bundle
from pathlib import Path
import UnityPy, xxhash, struct, json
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
    groups=defaultdict(list)
    lobby_voices=defaultdict(dict)
    for path,bucket,kind in catalog():
        if kind==1 and 'VOC_' in str(path):
            key=xxhash.xxh32(path.stem.encode()).intdigest()
            if 'memoriallobby' in path.stem.lower():
                wanted.add(key)
            groups[bucket,path.parent].append((path,key))
    for lang in ['kr','jp']:
        dest=out/lang
        dest.mkdir(exist_ok=True)
        for (bucket,folder),entries in groups.items():
            if lang.upper()!=folder.parts[1][-2:] or not any(k in wanted for _,k in entries): continue
            path=root/('Preload' if bucket==2 else 'GameData')/'MediaResources'/folder.with_suffix('.molru')
            if not path.exists(): continue
            b=path.read_bytes()
            i=53
            for file,key in entries:
                j=end(b,i)
                if key in wanted:
                    (dest/f'{key}.ogg').write_bytes(b[i:j])
                    if 'memoriallobby' in file.stem.lower():
                        lobby_voices[file.stem.lower()][lang]=f'{lang}/{key}.ogg'
                i=j
            if len(b)-i!=int.from_bytes(b[-4:],'little')+4: raise ValueError(path)
        print(lang,len(list(dest.iterdir())),flush=True)
    (out/'lobbies').mkdir(exist_ok=True)
    (out/'lobbies/voices.json').write_text(json.dumps(lobby_voices))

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
    voices()
    covers()
