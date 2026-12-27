"""Read-only import of the Global PC release. Run from the project root."""
from pathlib import Path
import os, shutil, struct, re, json
import sqlcipher3

root = Path(os.environ.get('BA_RESOURCE_ROOT', 'BlueArchive/BlueArchive_Data/StreamingAssets/PUB/Resource')).resolve()
stream = root.parent.parent
out = Path('Assets')
work = Path('.import')

def load_bundle(path):
    """Read bundled Unity resources, including long Windows installation paths."""
    import UnityPy
    name = os.path.abspath(path)
    if os.name == 'nt' and not name.startswith('\\\\?\\'):
        name = '\\\\?\\UNC\\'+name[2:] if name.startswith('\\\\') else '\\\\?\\'+name
    # Resource streams are embedded inside these bundles. Loading the bytes
    # avoids filesystem adapters removing the Windows extended-path prefix.
    return UnityPy.load(Path(name).read_bytes())

def text(b,k,vector=False):
    num=lambda i:struct.unpack_from('<I',b,i)[0]
    p=num(0)
    vt=p-num(p)
    if int.from_bytes(b[vt:vt+2],'little')<4+2*k:return ''
    off=int.from_bytes(b[vt+2+2*k:vt+4+2*k],'little')
    if not off:return ''
    i=p+off
    i+=num(i)
    if vector:
        if not num(i):return ''
        i+=4
        i+=num(i)
    return b[i+4:i+4+num(i)].decode()

def database():
    path = root / 'Preload/TableBundles/ExcelDB.db'
    db = sqlcipher3.connect(path.resolve().as_uri()+'?mode=ro&immutable=1', uri=True)
    if path.open('rb').read(16) != b'SQLite format 3\0':
        value = os.getenv('BA_TABLE_KEY')
        if not value and Path('.table-format').is_file():
            value = Path('.table-format').read_text().strip()
        formats = json.loads(Path(__file__).with_name('table-formats.json').read_text())
        keys = [value] if value else [entry['key'] for entry in formats['formats']]
        for key in keys:
            if not re.fullmatch('[a-fA-F0-9]{64}', key):
                raise ValueError('Expected a 64 hex digit Global data format key')
            db.execute(f"""PRAGMA key="x'{key}'" """)
            try:
                db.execute('SELECT count(*) FROM sqlite_master').fetchone()
                break
            except sqlcipher3.DatabaseError:
                db.close()
                db = sqlcipher3.connect(path.resolve().as_uri()+'?mode=ro&immutable=1', uri=True)
        else:
            db.close()
            raise ValueError('This database uses an unrecognized format key. Supply --table-key or BA_TABLE_KEY for this game build.')
    db.execute('PRAGMA query_only=ON')
    return db

def tables(names=None):
    work.mkdir(exist_ok=True)
    db = database()
    for name in names or ('ScenarioMode','ScenarioCharacterName','ScenarioBGName','BGM','BGM_Global','AcademyFavorSchedule',
                 'Character','Localize','LocalizeEtc','LocalizeCharProfile','AcademyMessanger','EventContentScenario','EventContentStage',
                 'ScenarioTransition','ScenarioBGEffect','ScenarioCharacterEmotion','ScenarioScript'):
        print('Reading', name, flush=True)
        with (work/(name+'.bin')).open('wb') as f:
            for (row,) in db.execute(f'SELECT Bytes FROM {name}DBSchema ORDER BY rowid'):
                f.write(struct.pack('<I', len(row)))
                f.write(row)
    db.close()

def catalog():
    with (root/'Catalog/MediaResources/MediaCatalog.bytes').open('rb') as f:
        def number():
            return int.from_bytes(f.read(4),'little')
        def string():
            number()
            return f.read(number()).decode()
        assert f.read(1)==b'\x02'
        for _ in range(number()):
            string()
            f.read(1)
            yield Path(string()), number(), number()

def end(b,i):
    if b.startswith(b'\xff\xd8',i):
        # Skip APP/EXIF segments, which can contain complete JPEG thumbnails.
        j=i+2
        while b[j]==255 and b[j+1]!=218:
            j+=2+int.from_bytes(b[j+2:j+4],'big')
        return b.index(b'\xff\xd9',j)+2
    if b.startswith(b'\x89PNG',i):
        return b.index(b'IEND\xaeB\x60\x82',i)+8
    if b.startswith(b'OggS',i):
        j=b.index(b'OggS\x00\x04',i)
        return j+27+b[j+26]+sum(b[j+27:j+27+b[j+26]])
    raise ValueError(f'Unexpected media at offset {i}')

def media():
    paths=list(catalog())
    for bucket,code in [('Preload',2),('GameData',3)]:
        base=root/bucket/'MediaResources'
        for f in [*base.glob('UIs/**/*.molru'),base/'Audio/BGM.molru']:
            folder=f.relative_to(base).with_suffix('')
            files=[p for p,c,_ in paths if c==code and p.parent==folder]
            dest=out/('music' if f.stem=='BGM' else 'images')
            dest.mkdir(exist_ok=True,parents=True)
            data=f.read_bytes()
            i=53
            for path in files:
                j=end(data,i)
                (dest/path.name.lower()).write_bytes(data[i:j])
                i=j
            if len(data)-i != int.from_bytes(data[-4:],'little')+4:
                raise ValueError(f'Catalog mismatch in {f}')
            print(f.name,len(files),flush=True)
    # Themes come from the extracted BGM bundle; loose files are only a fallback.
    for name in ('theme_01.ogg','theme_12.ogg'):
        target=out/'music'/name
        loose=stream/'Audio/BGM'/name.capitalize()
        if not target.is_file() and loose.is_file():
            shutil.copyfile(loose,target)
        if not target.is_file():
            print(f'Warning: {name} was not found in the extracted music', flush=True)

if __name__=='__main__':
    tables()
    media()
