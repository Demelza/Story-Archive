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
