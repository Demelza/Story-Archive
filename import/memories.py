"""Decode Spine lobbies for playback and their fallback stills."""
from portraits import root, UnityPy, Path, os, ProcessPoolExecutor
import struct, sys
from extract import load_bundle
out=Path('.import/memories')
def extract(path):
    for obj in load_bundle(path).objects:
        if obj.type.name not in ('TextAsset','Texture2D'):continue
        if '--audio' in sys.argv and obj.type.name!='TextAsset':continue
        d=obj.read()
        name=Path(d.m_Name.lower()).name
        if obj.type.name=='TextAsset' and name.endswith(('.atlas','.skel')):
            # CH9996's atlas uses the original texture prefix CH0996.
            if name=='ch0996_home.atlas': name='ch9996_home.atlas'
            (out/name).write_bytes(d.m_Script.encode('utf-8','surrogateescape'))
        if obj.type.name=='Texture2D':
            img=d.image.convert('RGBA')
            with (out/(name+'.rgba')).open('wb') as f:
                f.write(struct.pack('<II',*img.size))
                f.write(img.tobytes())
if __name__=='__main__':
    out.mkdir(exist_ok=True,parents=True)
    with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 2,4)) as pool:
        paths=sorted(root.glob('*/Windows/*-spinelobbies-*.bundle'))
        if '--audio' in sys.argv or '--illustrations' in sys.argv:
            paths=sorted(root.glob('*/Windows/*spinebackground-spinebg-*.bundle'))
        elif len(sys.argv) > 1:
            models = set(sys.argv[1:])
            paths = [p for p in paths if p.name.split('-spinelobbies-')[1].split('-')[0] in models]
        else:
            paths += sorted(root.glob('*/Windows/*spinebackground-spinebg-*.bundle'))
        for _ in pool.map(extract,paths):pass
