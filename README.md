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

## Story videos

The reader plays the game's video files at their scripted points in main, event and relationship stories. The **Music** slider controls the soundtrack. Open Settings or the story log to pause playback. Click the video or press Space to skip it. Returning to a video with Back or Continue starts it from the beginning.

If the browser blocks automatic playback, select **Play video**.

## Animated story illustrations

The viewer plays Spine illustrations at their scripted points in stories and events. Opening animations, idle loops, expressions and effects use the same WebGL 2 renderer as Memorial Lobbies. Reduced motion and browsers without WebGL 2 use the still illustrations. Battles and other sequences that require the game engine are separate.

Full installs include these animations. For an existing library, stop the server and use the same game version you imported originally. This also refreshes scene voice clips and emotes while preserving story positions.

- Linux — `./install.sh --illustrations-only "/path/to/BlueArchive"`
- Windows — `install.bat --illustrations-only "C:\path\to\BlueArchive"`

## Update

If you already have installed Story Archive and would like to update it without installing the game assets again, you can run the command `./install.sh --skip-import` (Linux) or `install.bat --skip-import` (Windows) after pulling an updated version of the repo. Note that to update after new stories are added to the game, you will have to import assets again.

To refresh the stories and enable animated Memorial Lobbies on an older installation, stop the viewer and run the full installer again with the updated game folder. Allow about 20 GiB of free space during import. The installer verifies the new library and keeps the previous one in `.backups/`.

Full installs include scene voice clips, standalone emote sounds and language-specific songs. To add them to an existing library, stop the viewer and use the same game version you imported originally.

- Linux — `./install.sh --audio-only "/path/to/BlueArchive"`
- Windows — `install.bat --audio-only "C:\path\to\BlueArchive"`

In Settings, **Voice** also selects the song version. **Korean** uses Korean vocals where available. **Japanese**, **Any available** and **Off** use the default song for the English story. **Any available** prefers Japanese dialogue and falls back to Korean. **Off** silences dialogue and leaves music and sound effects at their own volume settings.

Full installs include environmental effects, camera movement, radio portraits, character animations and emotes. To add all of them to an existing library, stop the server and use the same game version you imported originally.

- Linux — `./install.sh --story-fx-only "/path/to/BlueArchive"`
- Windows — `install.bat --story-fx-only "C:\path\to\BlueArchive"`

WebGL 2 draws rain, snow, dust, lighting, screen filters and radio scanlines. On browsers without WebGL 2, radio portraits use a static tint and the reader skips particle effects. Reduced motion disables environmental animations and screen shake and moves straight to the camera's destination. Adjust ambient sounds with the sound effects slider.

To refresh just character animations and emotes, use the smaller update.

- Linux — `./install.sh --emotes-only "/path/to/BlueArchive"`
- Windows — `install.bat --emotes-only "C:\path\to\BlueArchive"`

The installer checks that existing story lines and save positions match before updating the scenes and keeps a backup in `.backups`. Restart the server and refresh the browser. The effects volume controls emote sounds. Reduced motion keeps the symbols visible without animating them. The story effects, camera, radio, emote importer, movement paths, voice markers and music selection adapt [Moffein’s contribution](https://github.com/Demelza/Story-Archive/pull/2).

To refresh an existing MemoLobbies gallery, run `./install.sh --interactions-only "/path/to/BlueArchive"` on Linux or `install.bat --interactions-only "C:\path\to\BlueArchive"` on Windows. This updates music cues, thumbnails and touch controls. If you already imported visual effects, it also adds missing opening animations for relationship stories.

Full installs include the MemoLobbies visual effects. To add them to an existing gallery, stop the server and run the command for your platform with the same game version you imported.

- Linux — `./install.sh --memo-fx-only "/path/to/BlueArchive"`
- Windows — `install.bat --memo-fx-only "C:\path\to\BlueArchive"`

The installer checks the new effects before replacing `Assets/memo-fx` and refreshes the gallery as part of the same update. Your story library and reading progress are preserved. Restart the server and refresh the browser after the update.

The MemoLobbies tab and relationship stories share a WebGL 2 renderer for particles, lighting, flashes, color grading and distortion. Bloom requires floating-point render targets. Stories play the opening animation and follow the captions. The gallery preloads one student when you hover or focus a card and opens directly into interactive playback. Reduced motion and browsers without WebGL 2 use the still image. The effects importer and renderer adapt [Moffein’s contribution](https://github.com/Demelza/Story-Archive/pull/2).

To add battle interludes to an existing library from the same game version, run `./install.sh --battles-only "/path/to/BlueArchive"` on Linux or `install.bat --battles-only "C:\path\to\BlueArchive"` on Windows. Full installs include them automatically. Battles advance on their own. Click or press Space to reveal the outcome early, then again to continue. Music and sound effects use the reader's volume settings.

## Copyright

This repo does not host or redistribute any of the game files. It allows anyone to provide a copy of their own game files and read the story of Blue Archive offline. All trademarks belong to their respective owners, and the author of this repo does not mean to infringe on copyright or intellectual property.
