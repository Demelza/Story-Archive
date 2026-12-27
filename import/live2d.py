"""Export the Spine rigs behind the animated story scenes. Reads the game, writes Assets/live."""
import os, re, shutil
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from extract import root, load_bundle

raw = Path('.import/live')
out = Path('Assets/live')
# The same rigs the importer bakes into still images (see poses.mjs --memories).
# Intro rigs are separate: name_scene, name_scene_0, or numbered name_00, name_01.
SCENE = re.compile(r'^(?:sc[0-9_]+|.*_(?:home|bg|scene(?:_\d+)?|\d\d))$')

def export(path):
    for obj in load_bundle(path).objects:
        if obj.type.name not in ('TextAsset', 'Texture2D'):
            continue
        data = obj.read()
        name = Path(data.m_Name.lower()).name
        # As in memories.py: CH9996's atlas uses the original texture prefix CH0996.
        if name == 'ch0996_home.atlas':
            name = 'ch9996_home.atlas'
        if obj.type.name == 'Texture2D':
            data.image.save(raw/(name+'.png'))
        elif name.endswith(('.skel', '.atlas')):
            (raw/name).write_bytes(data.m_Script.encode('utf-8', 'surrogateescape'))

def publish():
    for skel in sorted(raw.glob('*.skel')):
        name = skel.stem
        atlas = raw/(name+'.atlas')
        if not SCENE.match(name) or not atlas.is_file():
            continue
        lines, pages = [], []
        for line in atlas.read_text(encoding='utf-8').splitlines():
            if line.strip().lower().endswith('.png'):
                line = line.strip().lower()
                pages.append(line)
            lines.append(line)
        missing = [p for p in pages if not (raw/p).is_file()]
        if missing:
            print('Skipping', name, 'missing textures', missing)
            continue
        for page in pages:
            shutil.copyfile(raw/page, out/page)
        (out/(name+'.atlas')).write_text('\n'.join(lines)+'\n', encoding='utf-8')
        shutil.copyfile(skel, out/(name+'.skel'))

if __name__ == '__main__':
    raw.mkdir(parents=True, exist_ok=True)
    out.mkdir(parents=True, exist_ok=True)
    paths = sorted(root.glob('*/Windows/*-spinelobbies-*.bundle')) + sorted(root.glob('*/Windows/*spinebackground-spinebg-*.bundle'))
    with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 2, 4)) as pool:
        for _ in pool.map(export, paths):
            pass
    publish()
    print(len(list(out.glob('*.skel'))), 'animated rigs')
