"""Read FMOD clips without opening an audio output device."""
from portraits import root, UnityPy, Path
from fmod_toolkit.fmod import pyfmodex,SYSTEM_INSTANCES
from threading import Lock
from extract import out, load_bundle
from extract import text

dest=out/'effects'
dest.mkdir(exist_ok=True)
wanted=set()
with open('.import/ScenarioScript.bin','rb') as f:
    while size:=f.read(4):
        b=f.read(int.from_bytes(size,'little'))
        wanted.add(text(b,4).lower())
for path in root.glob('*/Windows/*sfx_scenarioeffect-*.bundle'):
    for obj in load_bundle(path).objects:
        if obj.type.name!='AudioClip':continue
        d=obj.read()
        name=Path(d.m_Name.lower()).name
        if name not in wanted:continue
        key=(d.m_Channels or 2,pyfmodex.flags.INIT_FLAGS.NORMAL)
        if key not in SYSTEM_INSTANCES:
            sys=pyfmodex.System()
            sys.output=pyfmodex.enums.OUTPUTTYPE.NOSOUND_NRT
            sys.init(*key,None)
            SYSTEM_INSTANCES[key]=(sys,Lock())
        for data in d.samples.values():
            if data.startswith(b'RIFF'):(dest/(name+'.wav')).write_bytes(data)
print(len(list(dest.iterdir())),'sound effects')
