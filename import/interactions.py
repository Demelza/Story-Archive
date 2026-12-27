"""Import the Memorial Lobby selection and its per-student touch controls."""
from concurrent.futures import ProcessPoolExecutor
import json
import math
import os
from pathlib import Path
from PIL import Image

from extract import load_bundle, root


def read_zones(path):
    env = load_bundle(path)
    objects = {o.path_id: o for o in env.objects}
    bundle = next(o.read() for o in objects.values() if o.type.name == 'AssetBundle')
    names = [Path(p).stem.lower().removeprefix('lobby') for p, _ in bundle.m_Container
             if p.lower().endswith('.prefab')]
    zones = []
    for obj in objects.values():
        if obj.type.name != 'BoxCollider':
            continue
        box = obj.read()
        owner = box.m_GameObject.read()
        if not box.m_Enabled or not owner.m_IsActive:
            continue
        transform = owner.m_Component[0].component.read()
        pos, rot, scale = transform.m_LocalPosition, transform.m_LocalRotation, transform.m_LocalScale
        angle = 2 * math.atan2(rot.z, rot.w)
        dx, dy = box.m_Center.x * scale.x, box.m_Center.y * scale.y
        # Lobby prefab positions are relative to the camera centre.
        zone = dict(kind=owner.m_Name,
                    x=round(pos.x + dx*math.cos(angle) - dy*math.sin(angle), 2),
                    y=round(pos.y + dx*math.sin(angle) + dy*math.cos(angle), 2),
                    angle=round(angle, 5),
                    w=round(abs(box.m_Size.x * scale.x), 2),
                    h=round(abs(box.m_Size.y * scale.y), 2))
        for component in owner.m_Component[1:]:
            if component.component.type.name != 'MonoBehaviour':
                continue
            data = component.component.read_typetree()
            if 'MinLocalPos' not in data:
                continue
            bone = objects.get(data['Bone']['m_PathID'])
            if bone:
                zone['bone'] = bone.read().m_GameObject.read().m_Name
                # Unity stores the drag limits in units of 100 Spine pixels.
                zone['limits'] = [round(data[key][axis] * 100, 3)
                                  for key in ('MinLocalPos', 'MaxLocalPos') for axis in ('x', 'y')]
                for key, field in (('dragSpeed', 'FollowDragSpeed01'),
                                   ('releaseSpeed', 'FollowReleaseSpeed01')):
                    if field in data and 0 < data[field] <= 1:
                        zone[key] = round(data[field], 5)
        zones.append(zone)
    return names, zones


def lobby_music(steps, start, music):
    # A fade to silence can precede the actual track by several wait cues.
    # Don't borrow music from the next background or another story branch.
    if not music or music == 'mute.ogg':
        for cue in steps[start+1:]:
            if cue.get('reset') or cue.get('branch') or cue.get('bg') or cue.get('text'):
                break
            track = cue.get('music')
            if track and track != 'mute.ogg':
                return track
    return music


def gallery(zones):
    assets = Path('Assets')
    dest = assets/'lobbies'
    entries = {}
    for episode in json.loads((assets/'library.json').read_text(encoding='utf-8')):
        if episode.get('kind') != 'relationship':
            continue
        for group in episode['groups']:
            music = ''
            steps = json.loads((assets/f'scenes/{group}.json').read_text(encoding='utf-8'))
            for i, step in enumerate(steps):
                music = step.get('music', music)
                if step.get('lobbyAnimation') != 'Idle_01':
                    continue
                model = Path(step['bg']).stem
                if model in entries:
                    continue
                boxes = zones.get(model.removesuffix('_home'), [])
                if not boxes:
                    print('Missing touch regions for', model, flush=True)
                entries[model] = dict(model=model, name=episode['book'], title=episode['title'],
                                      music=lobby_music(steps, i, music), zones=boxes)
                with Image.open(assets/'images'/step['bg']) as preview:
                    preview.thumbnail((480, 270))
                    preview.save(dest/(model+'_preview.webp'), quality=85, method=2)
    index = sorted(entries.values(), key=lambda entry: entry['name'].casefold())
    temp = dest/'index.json.tmp'
    temp.write_text(json.dumps(index, separators=(',', ':')))
    temp.replace(dest/'index.json')
    print(f'Indexed {len(index)} interactive Memorial Lobbies', flush=True)


if __name__ == '__main__':
    paths = sorted(root.glob('*/Windows/ui-uilobbyelement-*.bundle'))
    with ProcessPoolExecutor(max_workers=min(4, os.cpu_count() or 2)) as pool:
        zones = {name: boxes for names, boxes in pool.map(read_zones, paths) for name in names}
    gallery(zones)
