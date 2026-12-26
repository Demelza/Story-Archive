using System.Text.Json;
using System.Text.Json.Serialization;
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
            r => r.Id(1), r => Asset("music", Path.GetFileName(r.FirstString(3)).ToLowerInvariant() + ".ogg"));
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
