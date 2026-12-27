import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'setup'))
import importer
spec = importlib.util.spec_from_file_location('viewer_setup', root/'setup/install.py')
setup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(setup)


class SetupTests(unittest.TestCase):
    def test_illustrations_require_matching_tracks_and_textures(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing imported story library'):
                setup.main(['--illustrations-only'])
            folder = Path(tmp)
            rig = {'pages': ['sc1_01_2'], 'animations': ['Idle_01', 'Talk_01_M']}
            (folder/'sc1_01.json').write_text(json.dumps({'rigs': {'sc1_01': rig}}))
            for ext in ('.skel', '.atlas'):
                (folder/('sc1_01'+ext)).write_bytes(b'fixture')
            with self.assertRaises(FileNotFoundError):
                importer.verify_illustrations(folder)
            (folder/'sc1_01_2.webp').write_bytes(b'fixture')
            models = importer.verify_illustrations(folder)
            importer.verify_illustration_cue({'bg': 'sc1_01.webp', 'illustration': 'Talk_01_M'}, models)
            for animation in (None, 'Talk_02_M'):
                with self.assertRaisesRegex(ValueError, 'Missing illustration'):
                    importer.verify_illustration_cue({'bg': 'sc1_01.webp', 'illustration': animation}, models)

    def test_audio_update_requires_a_library_and_valid_clips(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing imported story library'):
                setup.main(['--audio-only'])
            folder = Path(tmp)/'audio'
            folder.mkdir()
            path = folder/'jp_clip.ogg'
            tracks = {'sc01/Talk': [{'time': 0, 'japanese': 'audio/jp_clip.ogg'}]}
            (folder/'index.json').write_text(json.dumps(tracks))
            with self.assertRaises(FileNotFoundError):
                importer.verify_audio(folder)
            path.write_bytes(b'bad')
            with self.assertRaisesRegex(ValueError, 'Invalid recording'):
                importer.verify_audio(folder)
            path.write_bytes(b'OggS')
            self.assertEqual(importer.verify_audio(folder), tracks)

    def test_story_effects_require_complete_assets(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing imported story library'):
                setup.main(['--story-fx-only'])
            folder = Path(tmp)
            (folder/'index.json').write_text('["bg_rain"]')
            (folder/'scanlines.png').write_bytes(b'fixture')
            texture = 'fxtex_' + '0'*24 + '.png'
            material = {'textures': {'main': {'file': texture}}}
            (folder/'weather_bg_rain.json').write_text(json.dumps({
                'systems': [{'layer': 0, 'material': material}],
                'sound': {'file': 'weather_bg_rain.wav'},
            }))
            with self.assertRaises(FileNotFoundError):
                importer.verify_weather(folder)
            (folder/texture).write_bytes(b'fixture')
            with self.assertRaises(FileNotFoundError):
                importer.verify_weather(folder)
            (folder/'weather_bg_rain.wav').write_bytes(b'fixture')
            effects = importer.verify_weather(folder)
            importer.verify_scene_effects({'weather': ['shader_gray', 'bg_rain']}, effects)
            with self.assertRaisesRegex(ValueError, 'Missing story effect'):
                importer.verify_scene_effects({'before': [{'bursts': [{'effect': 'missing'}]}]}, effects)

    def test_emotes_only_requires_a_library(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing imported story library'):
                setup.main(['--emotes-only'])

    def test_emotes_update_preserves_story_positions_and_chats(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            scenes = root/'Assets/scenes'
            scenes.mkdir(parents=True)
            original = '[{"text":"Hi","cues":[{"action":"em"}]}]'
            (scenes/'1.json').write_text(original)
            (scenes/'t1.json').write_text('[{"chat":1}]')

            def export(command, cwd, **_):
                assets = Path(cwd)/'Assets'
                if '--tables' in command:
                    folder = assets/'emotes'
                    folder.mkdir(parents=True)
                    part = {'image': 'emote_a.png', 'frames': [[1, 0, 0, 1, 0, 0, 1]]}
                    (folder/'index.json').write_text(json.dumps({'a': {'length': 1, 'parts': [part]}}))
                    (folder/'motions.css').write_text('/* test */')
                    (folder/'emote_a.png').write_bytes(b'fixture')
                else:
                    (assets/'scenes').mkdir()
                    (assets/'scenes/1.json').write_text(json.dumps(rows))

            with patch.object(importer.subprocess, 'run', side_effect=export):
                rows = json.loads(original)
                with self.assertRaisesRegex(ValueError, 'Unknown emote'):
                    importer.import_emotes(root, root, sys.executable, 'dotnet')
                rows[0]['cues'][0]['emote'] = 'a'
                rows.append({'text': 'New line'})
                with self.assertRaisesRegex(ValueError, 'differs'):
                    importer.import_emotes(root, root, sys.executable, 'dotnet')
                self.assertEqual((scenes/'1.json').read_text(), original)
                rows.pop()
                importer.import_emotes(root, root, sys.executable, 'dotnet')
                self.assertEqual(json.loads((scenes/'1.json').read_text()), rows)
                self.assertEqual((scenes/'t1.json').read_text(), '[{"chat":1}]')
                self.assertEqual(next((root/'.backups').glob('emotes-*/scenes/1.json')).read_text(), original)

    def test_memo_effects_require_gallery(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing MemoLobbies gallery'):
                setup.main(['--memo-fx-only'])

    def test_memo_effects_refresh_is_isolated_and_verified(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            gallery = root/'Assets/lobbies/index.json'
            gallery.parent.mkdir(parents=True)
            gallery.write_text('[{"model":"a_home"},{"model":"b_home"}]')
            other = gallery.with_name('unrelated.txt')
            other.write_text('leave me here')
            target = root/'Assets/memo-fx'
            target.mkdir()
            old = '{"a_home":"fx_a_home.json"}'
            (target/'index.json').write_text(old)
            texture = 'fxtex_' + '1'*24 + '.png'

            def export(command, cwd, **_):
                self.assertEqual(command[-1], gallery)
                folder = Path(cwd)/'Assets/memo-fx'
                folder.mkdir(parents=True)
                name = model + '_home'
                filename = 'fx_' + name + '.json'
                (folder/'index.json').write_text(json.dumps({name: filename}))
                (folder/filename).write_text(json.dumps({
                    'rigs': {name: {}}, 'systems': [{'material': {'textures': {'main': {'file': texture}}}}],
                }))
                if complete:
                    (folder/texture).write_bytes(b'fixture')

            with patch.object(importer.subprocess, 'run', side_effect=export):
                model, complete = 'a', False
                with self.assertRaises(FileNotFoundError):
                    importer.import_memo_effects(root, root, sys.executable)
                model, complete = 'b', True
                with self.assertRaisesRegex(ValueError, 'lost existing scenes'):
                    importer.import_memo_effects(root, root, sys.executable)
                self.assertEqual((target/'index.json').read_text(), old)
                model = 'a'
                importer.import_memo_effects(root, root, sys.executable)
                self.assertTrue((target/texture).is_file())
                self.assertEqual(next((root/'.backups').glob('memo-fx-*/index.json')).read_text(), old)
                self.assertEqual(other.read_text(), 'leave me here')
                self.assertFalse(list(root.glob('.import-*')))

    def test_fonts_only_requires_an_existing_library(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(setup, 'ROOT', Path(tmp)):
            with self.assertRaisesRegex(ValueError, 'existing imported story library'):
                setup.main(['--fonts-only'])

    def resource(self, folder):
        resource = folder/'BlueArchive_Data/StreamingAssets/PUB/Resource'
        for file in ('Preload/TableBundles/ExcelDB.db','Catalog/MediaResources/MediaCatalog.bytes'):
            path = resource/file
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'fixture')
        (resource/'GameData/Windows').mkdir(parents=True)
        return resource

    def test_external_install_paths(self):
        with tempfile.TemporaryDirectory(prefix='story with spaces ') as tmp:
            folder = Path(tmp)
            resource = self.resource(folder)
            for candidate in (folder, folder/'BlueArchive_Data', resource, resource.parent.parent):
                self.assertEqual(importer.locate_resource(candidate), resource)

    def test_failed_import_preserves_active_library(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            resource = self.resource(folder/'source')
            (folder/'Assets').mkdir()
            (folder/'Assets/library.json').write_text('["existing"]')
            with patch.object(importer.shutil, 'disk_usage') as disk, patch.object(importer.subprocess, 'run') as command:
                disk.return_value.free = 32*1024**3
                command.side_effect = subprocess.CalledProcessError(1, ['fixture'])
                with self.assertRaises(subprocess.CalledProcessError):
                    importer.import_assets(folder, resource, sys.executable, 'node', 'dotnet')
            self.assertEqual((folder/'Assets/library.json').read_text(), '["existing"]')
            self.assertTrue(list(folder.glob('.import-*')))

    def test_archive_cannot_escape_destination(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            archive = folder/'test.zip'
            with zipfile.ZipFile(archive,'w') as stream:
                stream.writestr('../escaped.txt','fixture')
            with self.assertRaises(ValueError):
                setup.unpack(archive, folder/'out')
            self.assertFalse((folder/'escaped.txt').exists())

    def test_successful_import_keeps_previous_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            resource = self.resource(folder/'source')
            (folder/'Assets').mkdir()
            (folder/'Assets/library.json').write_text('["old"]')
            def step(command, cwd, **_):
                stage = Path(cwd)/'Assets'
                stage.mkdir(exist_ok=True)
                (stage/'library.json').write_text('["new"]')
            with patch.object(importer.shutil, 'disk_usage') as disk, patch.object(importer.subprocess, 'run', side_effect=step):
                disk.return_value.free = 32*1024**3
                importer.import_assets(folder, resource, sys.executable, 'node', 'dotnet')
            self.assertEqual((folder/'Assets/library.json').read_text(), '["new"]')
            self.assertEqual(next((folder/'.backups').glob('Assets-*/library.json')).read_text(), '["old"]')
            self.assertFalse(list(folder.glob('.import-*')))


if __name__ == '__main__':
    unittest.main()
