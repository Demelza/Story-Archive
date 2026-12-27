"""Pack animated scenario backgrounds independently from Memorial Lobbies."""
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from pathlib import Path
import json
import os
import re
import shutil

from extract import root, load_bundle
from lobbies import source, texture
from scene_fx import cab_index, export_bundle


def export():
    dest = Path('Assets/illustrations')
    dest.mkdir(exist_ok=True, parents=True)
    models = {}
    pages = set()
    for path in sorted(source.glob('sc*.rig')):
        if not re.fullmatch(r'sc[0-9_]+', path.stem):
            continue
        rig = json.loads(path.read_text())
        for page in rig['pages']:
            if not re.fullmatch(r'[a-z0-9_-]+', page):
                raise ValueError(f'Unexpected illustration page {page}')
            pages.add(page)
        for ext in ('.skel', '.atlas'):
            shutil.copyfile(path.with_suffix(ext), dest/(path.stem + ext))
        models[path.stem] = rig

    print(f'Packing {len(models)} illustrations with {len(pages)} texture sheets', flush=True)
    with ProcessPoolExecutor(max_workers=min(os.cpu_count() or 2, 4)) as pool:
        list(pool.map(partial(texture, folder=dest), sorted(pages)))

    # Only open dependencies of the story prefabs. The same directory also
    # contains hundreds of much larger MemoLobby scenes.
    index = cab_index()
    effects = {}
    for path in sorted(root.glob('*/Windows/uis-03_scenario-01_background-*.bundle')):
        probe = load_bundle(path)
        files = {obj.assets_file for obj in probe.objects}
        if any('spinebackground-spinebg-' in index.get(ref.path.split('/')[-1].lower(), '')
               for file in files for ref in file.externals):
            effects.update(export_bundle(path, index, models, dest))
    for model, rig in models.items():
        data = {'rigs': {model: rig}, 'voices': {}, 'effects': effects.get(model)}
        (dest/(model+'.json')).write_text(json.dumps(data))
    print(f'Packed effects for {len(effects)} illustrations', flush=True)


if __name__ == '__main__':
    export()
