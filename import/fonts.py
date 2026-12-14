"""Import the original English story fonts from a user-supplied installation."""
from pathlib import Path
from extract import root, load_bundle

FONTS = {'NotoSans-Regular': 400, 'NotoSans-Bold': 700}


def fonts():
    found = {}
    # These preload bundles also work when only the Resource folder was supplied.
    candidates = sorted((root/'Preload/Windows').glob('*-uis-_mxcommon-*.bundle'))
    candidates += sorted((root/'GameData/Windows').glob('*-.ttf-*.bundle'))
    for path in candidates:
        for obj in load_bundle(path).objects:
            if obj.type.name != 'Font':
                continue
            font = obj.read()
            if font.m_Name in FONTS and font.m_FontData:
                found[font.m_Name] = bytes(font.m_FontData)
        if found.keys() == FONTS.keys():
            break
    missing = FONTS.keys() - found.keys()
    if missing:
        raise ValueError('Cannot find the English story fonts: '+', '.join(sorted(missing)))
    for name, data in found.items():
        if data[:4] not in (b'\x00\x01\x00\x00', b'OTTO', b'true'):
            raise ValueError('Invalid font data for '+name)
    out = Path('Assets/fonts')
    out.mkdir(parents=True, exist_ok=True)
    css = []
    for name, weight in FONTS.items():
        (out/(name+'.ttf')).write_bytes(found[name])
        css.append(
            '@font-face {\n'
            "  font-family: 'Archive Story';\n"
            f"  src: url('/fonts/{name}.ttf') format('truetype');\n"
            f'  font-weight: {weight};\n'
            '  font-style: normal;\n'
            '  font-display: block;\n'
            '}\n')
        print(f'Imported {name} ({len(found[name])} bytes)', flush=True)
    # Publish the stylesheet last, after both fonts are ready to be served.
    (out/'story.css').write_text('\n'.join(css), encoding='utf-8')


if __name__ == '__main__':
    fonts()
