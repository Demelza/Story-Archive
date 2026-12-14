"""Extract the character texture sheets and pose data from Unity bundles."""
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import UnityPy
from extract import root, load_bundle

out = Path('Assets/cast')

def extract(path):
    names = []
    for obj in load_bundle(path).objects:
        if obj.type.name not in ('Texture2D', 'TextAsset'):
            continue
        data = obj.read()
        name = Path(data.m_Name.lower()).name
        if obj.type.name == 'Texture2D':
            dest = out / (name + '.webp')
            if not dest.exists():
                data.image.save(dest, quality=91, method=2)
        elif name.endswith(('.skel', '.atlas')):
            (out / name).write_bytes(data.m_Script.encode('utf-8','surrogateescape'))
        names.append(name)
    return names

if __name__ == '__main__':
    out.mkdir(parents=True, exist_ok=True)
    for folder in ('Preload','GameData'):
        paths = sorted((root/folder/'Windows').glob('*-spinecharacters-*.bundle'))
        with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 2, 5)) as pool:
            for i, names in enumerate(pool.map(extract, paths)):
                if names and (i < 10 or i%100==0):
                    print(i,names[:5],flush=True)
