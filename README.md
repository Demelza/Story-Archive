# Story Archive

An offline reader for the Blue Archive main story, events, relationship stories, mini-stories, group stories, etc. Currently only supports the Global (Steam) release in English.

## Install and start

Linux:
- Clone this repo: `git clone https://github.com/Demelza/Story-Archive.git && cd Story-Archive`
- Run the installer: `./install.sh "/path/to/BlueArchive"` (default Steam install folder is ~/.steam/steam/steamapps/common/BlueArchive). This will extract the assets from your own game.
- Run the server: `./run.sh`. The run.sh script accepts the following arguments: --lan (to run and share it over your local network), --no-browser (to skip opening a browser window automatically), and --port=NUMBER to use a port of your choice from the server.
- Open your web browser and go to [127.0.0.1:48931](http://127.0.0.1:48931/). If running with the --lan argument, replace the local IP (127.0.0.1) with your server's IP on your local network (for example: 192.168.1.17).

Windows:
- Clone this repo: `git clone https://github.com/Demelza/Story-Archive.git & cd Story-Archive`
- Run the installer from a command prompt: `install.bat "C:\path\to\BlueArchive"` (default Steam install folder is C:\steam\steamapps\common\BlueArchive). This will extract the assets from your own game.
- Run the server from a command prompt: `run.bat`. The run.bat script accepts the following arguments: --lan (to run and share it over your local network), --no-browser (to skip opening a browser window automatically), and --port=NUMBER to use a port of your choice from the server.
- Open your web browser and go to [127.0.0.1:48931](http://127.0.0.1:48931/). If running with the --lan argument, replace the local IP (127.0.0.1) with your server's IP on your local network (for example: 192.168.1.17).

Please note that the Windows build is currently untested as I don't have a Windows machine on hand. If any issues are found during testing, they will be corrected asap.

## Update

If you already have installed Story Archive and would like to update it without installing the game assets again, you can run the command `./install.sh --skip-import` (Linux) or `install.bat --skip-import` (Windows) after pulling an updated version of the repo. Note that to update after new stories are added to the game, you will have to import assets again.

To refresh the stories and enable animated Memorial Lobbies on an older installation, stop the viewer and run the full installer again with the updated game folder. Allow about 20 GiB of free space during import. The installer verifies the new library and keeps the previous one in `.backups/`.

To refresh MemoLobbies touch controls for an existing animated library, run `./install.sh --interactions-only "/path/to/BlueArchive"` on Linux or `install.bat --interactions-only "C:\path\to\BlueArchive"` on Windows. This imports each student's drag and release speeds. Older libraries use default speeds until refreshed. It also removes the second copy of the lobby artwork that earlier versions kept in `Assets/lobbies`.

To add battle interludes to an existing library from the same game version, run `./install.sh --battles-only "/path/to/BlueArchive"` on Linux or `install.bat --battles-only "C:\path\to\BlueArchive"` on Windows. Full installs include them automatically. Battles advance on their own. Click or press Space to reveal the outcome early, then again to continue. Music and sound effects use the reader's volume settings.

To replace a battle interlude with your own recording, place an `.mp4` or `.webm` in `UserAssets/BattleVideos`. After starting the viewer, see the generated `UserAssets/BattleVideos/README.md` for filenames and the list of battles in your imported game version.

## Animated scenes and effects

Stories play their animated scenes with the game's openings, particle effects, flashes and screen filters. Ordinary scenes have the game's character motions, emotes, camera moves, fades and weather. Full installs include all of this. To add it to an existing library from the same game version, or to refresh it, run `./install.sh --live2d-only "/path/to/BlueArchive"` on Linux or `install.bat --live2d-only "C:\path\to\BlueArchive"` on Windows. The importer lists the few effects it leaves out, and the first import takes longer while it indexes the game files.

## Settings

Your settings are saved in `UserAssets/settings.json`, so they are the same in every browser on your computer. Delete the file to go back to the defaults. A setting that the viewer cannot make sense of is replaced by its default. With `--lan`, other devices keep settings of their own in their browser. Reading progress stays in the browser.

## In-game cutscenes

A few episodes contain cutscenes that the game draws in 3D. Story Archive cannot play those itself, and shows a black screen that says "In-Game Cutscene" instead. To watch them, put your own recordings in `UserAssets/Cutscenes`, named as listed in [the README there](UserAssets/Cutscenes/README.md).

To add these cutscenes to an existing library from the same game version, run `./install.sh --scripts-only "/path/to/BlueArchive"` on Linux or `install.bat --scripts-only "C:\path\to\BlueArchive"` on Windows. Full installs include them automatically.

## Copyright

This repo does not host or redistribute any of the game files. It allows anyone to provide a copy of their own game files and read the story of Blue Archive offline. All trademarks belong to their respective owners, and the author of this repo does not mean to infringe on copyright or intellectual property.
