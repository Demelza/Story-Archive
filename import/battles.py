"""Extract the campaign victory and defeat lettering from the local installation."""
import sys
from extract import root, out, load_bundle, tables


def badges():
    wanted = {'Campaign_Imgfont_Victory': 'battle_win.png', 'Campaign_Imgfont_Defeat': 'battle_lose.png'}
    for path in sorted(root.glob('*/Windows/*-uis-00_images-imagefont-*.bundle')):
        for obj in load_bundle(path).objects:
            if obj.type.name != 'Texture2D':
                continue
            name = obj.peek_name()
            if name in wanted:
                obj.read().image.save(out/'images'/wanted.pop(name))
        if not wanted:
            break
    if wanted:
        print('Using text for unavailable battle badges:', ', '.join(wanted))


if __name__ == '__main__':
    if '--tables' in sys.argv:
        tables(('ScenarioMode', 'EventContentStage', 'BGM'))
    badges()
