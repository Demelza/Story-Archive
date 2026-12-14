from extract import root,out,database
import shutil,struct,json
from extract import text
db=database()
paths={p.stem.lower():p for p in root.glob('*/MediaResources/Scenario/*/*') if p.is_file()}
dest=out/'video'
dest.mkdir(exist_ok=True)
videos={}
def copy(name):
    if name not in paths:return ''
    target=dest/paths[name].name.lower()
    if not target.exists():shutil.copyfile(paths[name],target)
    return target.name
en={i:text(b,8) for i,b in db.execute('select * from Video_Global_JPDBSchema')}
for i,b in db.execute('select * from VideoDBSchema'):
    original=text(b,3,True)
    base=original.split('/')[-1].lower()
    name=en.get(i,'').split('/')[-1].lower()
    if not (en.get(i,'') or original).startswith('Scenario/'):continue
    video=copy(name) or copy(base+'_en') or copy(base)
    if not video:continue
    sound=copy(text(b,5,True).split('/')[-1].lower()) or copy(base.replace('_video','_sound'))
    videos[str(i)]=videos[base]=[video,sound]
(dest/'index.json').write_text(json.dumps(videos))
print(len([k for k in videos if k.isnumeric()]),'videos')
