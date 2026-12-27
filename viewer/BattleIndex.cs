using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text;
using System.Text.RegularExpressions;
using static FlatRow;

// Boundary is the number of scene groups before the fight. Zero means
// the episode starts in combat, and Groups.Length means it ends there.
sealed record Battle(int Boundary, bool Defeat, string? Opponent, string? Badge, string? Music, string? Sound);

static class BattleIndex
{
    const string Library = "Assets/library.json";

    public static void Refresh()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingDefault };
        var episodes = JsonSerializer.Deserialize<List<Episode>>(File.ReadAllText(Library), options)!;
        Write(episodes, options);
    }

    public static void Write(List<Episode> episodes, JsonSerializerOptions options)
    {
        var modes = Rows("ScenarioMode").ToDictionary(r => r.Id(1));
        var stages = new Dictionary<long, (bool before, bool defeat)>();
        foreach (var row in Rows("EventContentStage"))
        {
            // Only story stages with a strategy map or a battle ground.
            // Narrative-only stages also have scene IDs and a time limit.
            if (row.Id(4) != 1 || row.Id(33) is not (4 or 7)) continue;
            var front = row.Ids(22).LastOrDefault();
            var back = row.Ids(23).FirstOrDefault();
            if (front == 0 && back == 0) continue;
            // Reruns and permanent versions share the same scene groups.
            stages.TryAdd(front != 0 ? front : back, (front == 0, row.Flag(41)));
        }

        static string? Asset(string folder, string name) =>
            File.Exists(Path.Combine("Assets", folder, name)) ? name : null;
        // The game's Victory and Defeat BGM IDs refer to the BGM table.
        var tracks = Rows("BGM").Where(r => r.Id(1) is 23 or 27).ToDictionary(
            r => r.Id(1), r => Asset("music", Path.GetFileName(r.String(3, 0)).ToLowerInvariant() + ".ogg"));
        Battle Make(int boundary, bool defeat, string? opponent) => new(
            boundary, defeat, opponent, Asset("images", defeat ? "battle_lose.png" : "battle_win.png"),
            tracks.GetValueOrDefault(defeat ? 27 : 23), Asset("effects", "se_mgshot_01.wav"));

        Battle? Find(Episode episode)
        {
            if (episode.Id.StartsWith('m') && int.TryParse(episode.Id.AsSpan(1), out int id))
            {
                // The prologue's replay records refer to separate tutorial battles.
                var mode = modes.GetValueOrDefault(id switch { 10000 => 11000, 10002 => 11002, _ => id });
                if (mode == null || (mode.Id(16) == 0 && mode.Id(17) == 0)) return null;
                var post = mode.Ids(21).ToHashSet();
                int boundary = Array.FindIndex(episode.Groups, post.Contains);
                if (boundary < 0) boundary = episode.Groups.Length;
                // The second tutorial contains extra in-combat dialogue. Keep
                // the result immediately before the post-battle conversation.
                return Make(boundary, mode.Flag(18), Opponent(id));
            }
            if (episode.Category == "Events")
            {
                for (int i = 0; i < episode.Groups.Length; i++)
                {
                    var group = episode.Groups[i];
                    if (!stages.TryGetValue(group, out var stage)) continue;
                    return Make(stage.before ? i : i + 1, stage.defeat, group switch
                    {
                        10038050 => "Kai",
                        10049050 => "the Splash Helmet Gang",
                        _ => null
                    });
                }
            }
            return null;
        }

        var updated = episodes.Select(e => e with { Battle = Find(e) }).ToArray();
        File.WriteAllText(Library + ".tmp", JsonSerializer.Serialize(updated, options));
        File.Move(Library + ".tmp", Library, true);
        Console.WriteLine($"{updated.Count(e => e.Battle != null)} story battles, " +
                          $"{updated.Count(e => e.Battle?.Defeat == true)} scripted defeats");
    }

    public static void WriteBattleVideoGuide(string library, string directory)
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var episodes = JsonSerializer.Deserialize<List<Episode>>(File.ReadAllText(library), options)
            ?? throw new InvalidDataException("Battle video guide: library is empty.");
        Directory.CreateDirectory(directory);
        var guide = new StringBuilder("""
            # Battle video overrides

            Place your own `.mp4` or `.webm` recordings in this folder to replace the corresponding battle interlude in Story Archive. Name each file with the episode ID shown in the table below, for example `m10002.mp4`. The recording plays in place of the generated battle and result screens, and its audio comes from the video.

            The table below lists the story and event battles recognized by Story Archive in your imported library. The list is refreshed when the viewer starts.

            Use only one video per battle. The viewer checks for a recording each time the battle is reached, so adding or removing a file does not require a restart. Files in this folder, including this generated README, are ignored by git; do not commit recordings.

            | File name | Battle in Story Archive |
            |---|---|
            """);
        guide.AppendLine();
        static int Number(string? text, string pattern, int fallback)
        {
            var match = Regex.Match(text ?? "", pattern, RegexOptions.IgnoreCase);
            return match.Success && int.TryParse(match.Groups[1].Value, out var value) ? value : fallback;
        }
        static int Act(Episode episode) =>
            Number(episode.BannerKey, @"(?:^|-)act(\d+)(?:-|$)",
                Number(episode.Book, @"^Act (\d+)\b", 1));
        static int Volume(Episode episode)
        {
            if (episode.BannerKey?.Contains("prologue", StringComparison.OrdinalIgnoreCase) == true) return 0;
            if (episode.BannerKey?.Contains("special-operation", StringComparison.OrdinalIgnoreCase) == true) return int.MaxValue;
            if (episode.BannerKey?.Contains("final", StringComparison.OrdinalIgnoreCase) == true) return int.MaxValue - 1;
            return Number(episode.BannerKey, @"(?:^|-)volume(\d+)(?:-|$)",
                Number(episode.Book, @"^(\d+)\.", int.MaxValue - 2));
        }
        foreach (var episode in episodes
            .Where(e => e.Battle != null && e.Category is "Main Story" or "Events")
            .OrderBy(e => e.Category == "Main Story" ? 0 : 1)
            .ThenBy(e => e.Category == "Main Story" ? Act(e) : 0)
            .ThenBy(e => e.Category == "Main Story" ? Volume(e) : 0)
            .ThenBy(e => e.Book, StringComparer.Ordinal)
            .ThenBy(e => Number(e.Chapter, @"^Chapter\s+(\d+)\b", int.MaxValue))
            .ThenBy(e => e.EpisodeNumber > 0 ? e.EpisodeNumber : int.MaxValue))
        {
            static string Cell(string value) => value.Replace("|", "\\|").Replace("\r", " ").Replace("\n", " ");
            string story = episode.Category == "Events" ? "Event: " : "Main Story: ";
            guide.Append("| `").Append(Cell(episode.Id)).Append("` | ")
                .Append(Cell(story + episode.Book + " — " + episode.Chapter
                    + (episode.EpisodeNumber > 0 ? $" — Episode {episode.EpisodeNumber}" : "")
                    + " — " + episode.Title))
                .AppendLine(" |");
        }
        var path = Path.Combine(directory, "README.md");
        var text = guide.ToString();
        if (!File.Exists(path) || File.ReadAllText(path) != text) File.WriteAllText(path, text);
    }

    // ScenarioMode specifies the encounter and result, but has no enemy
    // display name. Name opponents identified by the surrounding dialogue.
    static string? Opponent(int episode) => episode switch
    {
        10002 => "Wakamo",
        11020 or 11030 or 11060 => "the Kata-Kata Helmet Gang",
        11090 or 11190 => "Problem Solver 68",
        11200 or 12010 => "the Prefect Team",
        12090 or 12130 or 12140 or 12150 or 12170 or 12180 or 12190 => "Kaiser PMC",
        13030 => "Hikari and Nozomi",
        13180 or 13190 or 13210 or 13220 => "Kaiser PMC",
        13230 => "Suou",
        13250 or 13260 => "Hoshino",
        13350 or 13360 => "Hoshino (Terror)",
        21030 or 21100 or 21110 => "the robots in the ruins",
        21070 => "the Engineering Department",
        21130 or 21150 => "C&C",
        22090 => "Toki",
        22150 or 22170 => "the Avant Guard",
        22180 => "Toki in Abi-Eshuh",
        32060 => "the Gourmet Research Society",
        32170 or 32180 or 34150 => "Mika",
        33090 or 33190 => "Arius Squad",
        33220 or 33230 => "Saori",
        33240 => "Hieronymus",
        34190 or 34200 => "Saintess Barbara",
        34220 or 34240 => "Beatrice",
        41020 => "RABBIT Squad",
        42180 => "Kaiser Security",
        42200 or 42210 or 42220 => "FOX Squad",
        51080 or 52030 => "Arata and her gang",
        51090 => "Renge",
        51120 => "Kikyou",
        51180 => "a Phantom Fable",
        52080 => "Shuro",
        52120 => "Kokuriko",
        52140 => "Azami",
        62020 or 62030 or 62110 => "the Angels of Revelation",
        63030 or 63050 => "the Trumpeting Angel",
        101110 or 101120 or 101130 or 101140 => "Kaiser PMC",
        90000020 or 90000030 => "Kaiser PMC",
        90000040 => "Binah",
        90000060 => "Chesed",
        90000090 or 90000100 => "Kether",
        90001030 or 90001040 => "Geburah",
        90001080 => "Chokmah",
        90001280 => "Tiphareth",
        90002040 => "Yesod",
        _ => null
    };
}
