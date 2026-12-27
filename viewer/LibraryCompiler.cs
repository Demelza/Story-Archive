using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using static FlatRow;

sealed record Episode(string Id, string Category, string Book, string Chapter, string Title,
    long[] Groups, string Art, string Icon = "", string? Kind = null, Battle? Battle = null);
sealed record Actor(string Name, string Club, string Model, bool Radio);
sealed record Cue(int Slot, string Model, string Face, string Action, string? Emote = null, bool Radio = false);
sealed record Camera(int X, int Y, int Width, int Time);
sealed record Burst(string Effect, int Slot, int X, int Y);
sealed record SceneClip(int Time, string? Korean, string? Japanese);
sealed class Step
{
    public int Branch { get; set; }
    public string? Bg { get; set; }
    public string? LobbyAnimation { get; set; }
    public string? Illustration { get; set; }
    public string[]? Weather { get; set; }
    public Camera? Camera { get; set; }
    public bool Shake { get; set; }
    public List<Burst>? Bursts { get; set; }
    public List<Step>? Before { get; set; }
    public string? Music { get; set; }
    public string? MusicKorean { get; set; }
    public string? MusicEnglish { get; set; }
    public string? EmoteSound { get; set; }
    public SceneClip[]? Speech { get; set; }
    public int SpeechOffset { get; set; }
    public int? SpeechDelay { get; set; }
    [JsonIgnore] public SceneClip[]? Track { get; set; }
    [JsonIgnore] public bool IsCaption { get; set; }
    [JsonIgnore] public int CaptionWait { get; set; }
    [JsonIgnore] public bool CaptionLabel { get; set; }
    public string? Popup { get; set; }
    public string? Sound { get; set; }
    public string? Video { get; set; }
    public string? Type { get; set; }
    public string? Text { get; set; }
    public string? Name { get; set; }
    public string? Club { get; set; }
    public string? Korean { get; set; }
    public string? Japanese { get; set; }
    public int Speaker { get; set; }
    public List<Cue>? Cues { get; set; }
    public int Wait { get; set; }
    public void Cue(int slot, string model = "", string face = "", string action = "", string? emote = null, bool radio = false) =>
        (Cues ??= []).Add(new(slot, model, face, action, emote, radio));
}
sealed class LibraryCompiler(string assets = "Assets")
{
    const string Scenes = "Assets/scenes";
    readonly Dictionary<int, string> local = Rows("Localize").ToDictionary(r => r.Id(1), r => r.Text(6));
    readonly Dictionary<int, string> names = Rows("LocalizeEtc").ToDictionary(r => r.Id(1), r => r.Text(10));
    readonly Dictionary<int, Actor> actors = [];
    readonly Dictionary<int, string> emotes = [];
    readonly Dictionary<int, string[]> weather = [];
    readonly Dictionary<long, string> titles = [];
    readonly Dictionary<int, string> backgrounds = [];
    readonly Dictionary<int, string> lobbyAnimations = [];
    readonly Dictionary<int, string> illustrations = [];
    readonly Dictionary<int, string> music = [];
    readonly Dictionary<int, string> koreanMusic = [], englishMusic = [];
    readonly Dictionary<int, SceneClip[]> sceneVoices = [];
    readonly HashSet<long> available = [], linked = [];
    readonly List<Episode> library = [];
    readonly HashSet<string> files = Directory.EnumerateFiles(assets, "*", SearchOption.AllDirectories)
        .Select(p => Path.GetRelativePath(assets, p).Replace('\\', '/')).ToHashSet();
    static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingDefault };
    static void Write(string file, object value) => File.WriteAllText(file, JsonSerializer.Serialize(value, Options));
    static string Leaf(string path) => Path.GetFileName(path).ToLowerInvariant();
    string Loc(string key) => local.GetValueOrDefault(Hash(key), "");
    static string Pick(params string?[] values) => values.FirstOrDefault(x => !string.IsNullOrWhiteSpace(x)) ?? "";
    string Asset(string folder, string name, string ext) => files.Contains($"{folder}/{name}.{ext}") ? $"{name}.{ext}" : "";
    string Cover(string key) => Asset("covers", key.ToLowerInvariant(), "webp");
    static readonly Regex Markup = new(@"\[(?:/?log(?:=[^\]]+)?|wa:\d+|/?[ib]|-|[0-9a-f]{6,8}|/?color[^\]]*|/?size[^\]]*)\]", RegexOptions.IgnoreCase);
    static string Clean(string s) => Markup.Replace(s, "").Replace("#n", "\n").Replace("\\n", "\n").Trim();

    void LoadResources()
    {
        if (File.Exists(".import/ScenarioBGEffect.bin"))
            foreach (var r in Rows("ScenarioBGEffect"))
                weather[r.Id(1)] = [.. new[] { r.Text(2), r.Text(3) }.Where(s => s != "")
                    .Select(s => s.ToLowerInvariant().Replace('.', '_'))];
        if (File.Exists(".import/ScenarioCharacterEmotion.bin"))
            foreach (var r in Rows("ScenarioCharacterEmotion"))
                emotes[r.Id(2)] = r.Text(1).ToLowerInvariant();
        foreach (var r in Rows("ScenarioCharacterName"))
        {
            string model = Leaf(r.Text(14)).Replace("characterspine_", "");
            var alternatives = new[] { model, Regex.Replace(model, @"(nd|_npc|_mask)$", ""), r.Text(11).ToLowerInvariant() };
            var sprite = alternatives.Select(x => x.EndsWith("spr") ? x : x + "_spr").FirstOrDefault(x => files.Contains($"cast/{x}.json")) ?? "";
            actors[r.Id(1)] = new(r.Text(11), r.Text(12), sprite, r.Id(13) == 1);
        }
        var index = "Assets/audio/index.json";
        if (!File.Exists(index)) index = Path.Combine(assets, "audio/index.json");
        var speech = File.Exists(index)
            ? JsonSerializer.Deserialize<Dictionary<string, SceneClip[]>>(File.ReadAllText(index), Options) : null;
        foreach (var r in Rows("ScenarioBGName"))
        {
            var key = Leaf(r.Text(3));
            var image = Pick(Asset("images", key + "_en", "jpg"), Asset("images", key, "jpg"));
            if (key.StartsWith("spinebg_lobby"))
            {
                var name = Regex.Replace(key[13..], @"_(gl|teen)$", "");
                image = Asset("images", name + "_home", "webp");
                if (image != "" && files.Contains($"lobbies/{name}_home.skel"))
                    lobbyAnimations[r.Id(1)] = Pick(r.Text(6), "Idle_01");
            }
            else if (key.StartsWith("spinebg_sc"))
            {
                var name = key[8..];
                if (name.StartsWith("sc12000_01_")) name = "sc12000_01";
                image = Asset("images", name, "webp");
                if (image != "" && (files.Contains($"illustrations/{name}.json") || File.Exists($"Assets/illustrations/{name}.json")))
                    illustrations[r.Id(1)] = Pick(r.Text(6), "Idle_01");
                if (speech?.TryGetValue(name + "/" + r.Text(6), out var track) == true)
                    sceneVoices[r.Id(1)] = track;
            }
            if (image != "") backgrounds[r.Id(1)] = image;
        }
        foreach (var r in Rows("BGM"))
        {
            var key = Leaf(r.FirstString(3));
            music[r.Id(1)] = Asset("music", key, "ogg");
            string alternate = Asset("music", Leaf(r.StringAtIndex(3, 1)), "ogg");
            if (alternate != "") koreanMusic[r.Id(1)] = alternate;
        }
        // Some regional releases use separate BGM IDs instead of a second file.
        if (File.Exists(".import/BGM_Global.bin"))
            foreach (var r in Rows("BGM_Global"))
            {
                if (music.GetValueOrDefault(r.Id(2)) is { Length: > 0 } kr) koreanMusic[r.Id(1)] = kr;
                if (music.GetValueOrDefault(r.Id(6)) is { Length: > 0 } en) englishMusic[r.Id(1)] = en;
            }
    }

    // Scenario commands and the corresponding UI_FX prefab names.
    static readonly Dictionary<string, string> Effects = new(StringComparer.OrdinalIgnoreCase)
    {
        ["NKUltra"] = "nk_ultra", ["NKUltraBreak"] = "nk_ultra_break",
        ["shot"] = "p_shot", ["shot_center"] = "p_shot_center", ["glitch"] = "p_glitch",
        ["kei"] = "kei_emotion", ["AronaTouch"] = "arona_touch", ["PlanaTouch"] = "plana_touch"
    };
    static int Number(string? s) => int.TryParse(s, out int n) ? n : 0;
    static Camera? View(string[] fields)
    {
        if (fields.Length < 4 || fields[2].Split(',') is not [var horizontal, var vertical] ||
            !int.TryParse(horizontal, out int x) || !int.TryParse(vertical, out int y) ||
            !int.TryParse(fields[3], out int width) || width <= 0) return null;
        var duration = fields[1].Equals("move", StringComparison.OrdinalIgnoreCase) ? Number(fields.ElementAtOrDefault(4)) : 0;
        return new(x, y, width, duration);
    }

    Step Decode(FlatRow row)
    {
        var step = new Step { Branch = row.Id(2) };
        if (row.Text(4) != "")
        {
            const string prefix = "sfx_emoticon_motion_";
            string key = Leaf(row.Text(4));
            if (key.StartsWith(prefix)) step.EmoteSound = key[prefix.Length..];
            string sound = Asset("effects", key, "wav");
            if (sound != "") step.Sound = sound;
        }
        if (row.Id(6) != 0) step.Bg = backgrounds.GetValueOrDefault(row.Id(6));
        step.LobbyAnimation = lobbyAnimations.GetValueOrDefault(row.Id(6));
        step.Illustration = illustrations.GetValueOrDefault(row.Id(6));
        step.Weather = weather.GetValueOrDefault(row.Id(7));
        step.Track = sceneVoices.GetValueOrDefault(row.Id(6));
        if (row.Id(3) != 0)
        {
            step.Music = music.GetValueOrDefault(row.Id(3), "");
            step.MusicKorean = koreanMusic.GetValueOrDefault(row.Id(3));
            step.MusicEnglish = englishMusic.GetValueOrDefault(row.Id(3));
        }
        if (row.Text(8) != "") step.Popup = Asset("images", Leaf(row.Text(8)), "png");
        var voice = unchecked((uint)row.Id(14)).ToString();
        if (voice != "0")
        {
            if (files.Contains($"kr/{voice}.ogg")) step.Korean = $"kr/{voice}.ogg";
            if (files.Contains($"jp/{voice}.ogg")) step.Japanese = $"jp/{voice}.ogg";
        }
        var text = Clean(row.Text(13));
        if (text != "") step.Text = text;
        foreach (var line in row.Text(9).Split('\n', StringSplitOptions.TrimEntries))
        {
            var fields = line.Split(';', StringSplitOptions.TrimEntries);
            var cmd = fields[0].ToLowerInvariant();
            string arg = fields.ElementAtOrDefault(1) ?? "";
            if (int.TryParse(cmd, out int slot) && fields.Length >= 3)
            {
                var actor = actors.GetValueOrDefault(Hash(arg));
                step.Cue(slot, actor?.Model ?? "", fields[2], radio: actor?.Radio ?? false);
                if (fields.Length > 3 && fields[3] != "")
                {
                    step.Speaker = slot;
                    step.Name = actor?.Name;
                    step.Club = actor?.Club;
                }
            }
            else if (cmd.StartsWith('#') && int.TryParse(cmd.AsSpan(1), out slot))
            {
                var action = arg.ToLowerInvariant();
                if (action == "fx" && fields.Length > 2 && Effects.TryGetValue(fields[2].Trim('{', '}'), out var effect))
                    (step.Bursts ??= []).Add(new(effect, slot, 0, 0));
                string? emote = null;
                if (action == "em" && fields.Length > 2)
                {
                    var token = fields[2];
                    // A few bracketed markers include sentence punctuation outside the token.
                    if (token.EndsWith("].", StringComparison.Ordinal)) token = token[..^1];
                    emote = emotes.GetValueOrDefault(Hash(token));
                }
                step.Cue(slot, action: action, emote: emote);
            }
            else switch (cmd)
                {
                    case "#zmc": step.Camera = View(fields); break;
                    case "#bgshake": step.Shake = true; break;
                    case "#fx":
                        if (Effects.TryGetValue(arg, out var key))
                            (step.Bursts ??= []).Add(new(key, 0, Number(fields.ElementAtOrDefault(2)), Number(fields.ElementAtOrDefault(3))));
                        break;
                    case "#all": if (arg.Equals("hide", StringComparison.OrdinalIgnoreCase)) step.Cue(0, action: "hide"); break;
                    case "#q":
                        step.Name = actors.GetValueOrDefault(Hash(arg))?.Name;
                        step.Text = Regex.Replace(text, @"^#Q;[^;]*;", "", RegexOptions.IgnoreCase);
                        break;
                    case "#na":
                        step.Speaker = 0;
                        var speaker = fields.Length > 2 ? actors.GetValueOrDefault(Hash(arg)) : null;
                        step.Name = speaker?.Name ?? (fields.Length > 2 && arg.Contains('?') ? "???" : null);
                        step.Club = speaker?.Club;
                        break;
                    case "#title":
                        if (text != "") titles.TryAdd(row.Group(1), text.Split(';').Last().Trim());
                        step.Type = "title"; break;
                    case "#nextepisode": step.Type = "next"; break;
                    case "#place": step.Type = "place"; break;
                    case "#st": case "#stm": case "#str":
                        step.IsCaption = true;
                        if (cmd != "#str") step.Type = "caption";
                        if (Regex.Match(row.Text(13), @"^(?:\[log=[^\]]+\])?\[wa:(\d+)\]") is { Success: true } wait)
                            step.CaptionWait = Number(wait.Groups[1].Value);
                        step.CaptionLabel = fields.ElementAtOrDefault(2) == "instant" && fields.ElementAtOrDefault(3) is "90" or "70";
                        break;
                    case "#wait": if (int.TryParse(arg, out int ms)) step.Wait = ms; break;
                    case "#video": case "#videons": case "#videons2": step.Video = Leaf(arg); break;
                }
        }
        return step;
    }
    // Dialogue in a scene animation may start several rows after the background
    // change and span multiple captions. Preserve the waits for seeking and Auto.
    static void LinkSpeech(List<Step> steps)
    {
        SceneClip[]? track = null;
        Step? previous = null;
        string? speaker = null;
        int offset = 0;
        foreach (var s in steps)
        {
            if (s.Bg != null)
            {
                track = s.Track;
                previous = null;
                speaker = null;
                offset = 0;
            }
            if (track == null) continue;
            if (s.Text != null)
            {
                if (!s.IsCaption) { track = null; continue; }
                if (s.CaptionLabel)
                {
                    if (previous == null) { speaker ??= s.Text; continue; }
                    if (!previous.CaptionLabel && speaker != s.Text) { track = null; continue; }
                }
                if (previous != null)
                {
                    offset += s.CaptionWait;
                    previous.SpeechDelay = offset - previous.SpeechOffset;
                }
                s.Speech = track;
                s.SpeechOffset = offset;
                previous = s;
            }
            if (previous != null) offset += s.Wait;
        }
    }

    public void RefreshScripts()
    {
        LoadResources();
        CompileScripts();
    }
    void CompileScripts()
    {
        Directory.CreateDirectory(Scenes);
        var scenes = new Dictionary<long, List<Step>>();
        // Keep script offsets stable for existing saves. An otherwise empty row
        // can set up the starting position of a pan on the following line.
        var pending = new Dictionary<long, List<Step>>();
        foreach (var row in Rows("ScenarioScript"))
        {
            long id = row.Group(1);
            if (!scenes.TryGetValue(id, out var steps)) scenes[id] = steps = [];
            var s = Decode(row);
            if (s.Text != null || s.Bg != null || s.Music != null || s.Sound != null || s.Cues != null || s.Wait > 0 || s.Popup != null || s.Video != null)
            {
                if (pending.Remove(id, out var before)) s.Before = before;
                steps.Add(s);
            }
            else if (s.EmoteSound != null || s.Camera != null || s.Shake || s.Bursts != null || s.Weather != null)
            {
                if (!pending.TryGetValue(id, out var before)) pending[id] = before = [];
                before.Add(s);
            }
        }
        foreach (var (id, steps) in scenes)
        {
            if (!steps.Any(s => !string.IsNullOrEmpty(s.Text) || (id >= 100 && s.Video != null))) continue;
            LinkSpeech(steps);
            available.Add(id);
            Write($"{Scenes}/{id}.json", steps);
        }
    }
    void Add(string id, string category, string book, string chapter, string title, IEnumerable<long> groups, string art = "", string icon = "", string? kind = null)
    {
        long[] actual = groups.Where(available.Contains).Distinct().ToArray();
        if (actual.Length == 0) return;
        linked.UnionWith(actual);
        library.Add(new(id, category, Clean(book), Clean(chapter), Clean(Pick(title, titles.GetValueOrDefault(actual[0]), $"Scene {actual[0]}")), actual, art, icon, kind));
    }
    void Modes()
    {
        foreach (var r in Rows("ScenarioMode"))
        {
            int id = r.Id(1), v = r.Id(5), ch = r.Id(6), ep = r.Id(7);
            if (v == 0) continue; // alternate tutorial records
            var (kind, category) = r.Id(2) switch
            {
                1 => ("Main", "Main Story"),
                2 => ("Sub", "Group Stories"),
                4 => ("Mini", "Mini Stories"),
                5 => ("SpecialOperation", "Main Story"),
                6 => ("Prologue", "Main Story"),
                _ => ("Other", "Extras")
            };
            var second = r.Id(3) == 3;
            var volume = (second ? "Series2_" : "") + v;
            string book = Pick(Loc($"{kind}_Volume_Title_{volume}"), kind == "Prologue" ? "Prologue" : null,
                kind == "SpecialOperation" ? second ? "Lore Pursuit" : "Decagrammaton" : null, $"Volume {v}");
            if (second) book = "Act 2 · " + book;
            string chapter = Loc($"{kind}_Chapter_Title_{volume}_{ch}");
            chapter = chapter != "" ? $"Chapter {ch} · {chapter}" : $"Chapter {ch}";
            var ids = r.Ids(15).Concat(r.Ids(21)).ToArray();
            // The tutorial's in-battle dialogue is separate from the mode replay.
            if (id == 10002) ids = [11002, 11003, 11004, 11006, 11007, 11005, 11008];
            Add($"m{id}", category, book, chapter, Pick(Loc($"{kind}_Episode_Title_{volume}_{ch}_{ep}"),
                titles.GetValueOrDefault(ids.FirstOrDefault()), $"Episode {ep}"), ids, Cover($"{kind}_Volume_{volume}"));
        }
        foreach (var r in Rows("EventContentScenario").OrderBy(r => r.Id(2)).ThenBy(r => r.Id(5)))
        {
            int ev = r.Id(2), ep = r.Id(5);
            var groups = r.Ids(10).ToArray();
            // These sets have no English volume title in the supplied release.
            var fallback = ev switch
            {
                50822 => "Ark Conquest",
                80000 or 80001 => "Valentine Stories",
                _ => $"Event {ev}"
            };
            var book = Pick(Loc($"Event_Title_{ev}"), Loc($"Event_Name_{ev}"), fallback);
            Add($"e{ev}-{r.Id(1)}", "Events", book, $"Event {ev}", Pick(titles.GetValueOrDefault(groups.FirstOrDefault()),
                Loc($"Event_Episode_Title_{ev}_{ep}"), $"Episode {ep}"), groups, Cover($"Event_Image_{ev}"));
        }
    }
    void Students()
    {
        var students = Rows("Character").ToDictionary(r => r.Id(1), r => (name: names.GetValueOrDefault(r.Id(11)), dev: r.Text(2).ToLowerInvariant().Replace("_default", "")));
        var profiles = Rows("LocalizeCharProfile").ToDictionary(r => r.Id(1), r => r.Text(30));
        string Name(int id) => Pick(students.GetValueOrDefault(id).name, profiles.GetValueOrDefault(id), $"Student {id}");
        string Icon(int id)
        {
            var dev = students.GetValueOrDefault(id).dev;
            dev = id switch { 20005 => "ch0058", 16005 => "ch0060", _ => Regex.Replace(dev ?? "", "_[0-9]{2}$", "") };
            return Pick(Cover("student_portrait_" + dev), Cover("student_portrait_" + Name(id)), Cover("npc_portrait_" + dev));
        }
        foreach (var r in Rows("AcademyFavorSchedule").OrderBy(r => Name(r.Id(2))).ThenBy(r => r.Id(4)))
        {
            int student = r.Id(2);
            Add("r" + r.Id(1), "MomoTalk", Name(student), "Relationship Stories", local.GetValueOrDefault(r.Id(6), ""),
                [r.Group(9)], icon: Icon(student), kind: "relationship");
        }
        foreach (var chat in Rows("AcademyMessanger").GroupBy(r => r.Id(3)).OrderBy(g => Name(g.Key)))
        {
            if (chat.Key == 0) continue;
            var messages = chat.OrderBy(r => r.Id(2)).Select(r => new
            {
                group = r.Id(1),
                reply = r.Id(4) == 3,
                next = r.Id(9),
                story = r.Id(8),
                text = Clean(r.Text(17)),
                image = Asset("images", Leaf(r.Text(12)), "png")
            }).ToArray();
            var id = "t" + chat.Key;
            Write($"{Scenes}/{id}.json", messages);
            library.Add(new(id, "MomoTalk", Name(chat.Key), "Messages", Name(chat.Key), [], "", Icon(chat.Key), "chat"));
        }
    }
    public void Compile()
    {
        RefreshScripts();
        Modes();
        Students();
        foreach (long id in available.Except(linked).Order().ToArray())
        {
            if (id / 100000000 is 833 or 843)
            {
                var ev = id / 100000000;
                var book = Pick(Loc($"Event_Title_{ev}"), Loc($"Event_Name_{ev}"), $"Event {ev}");
                Add($"x{id}", "Events", book, $"Field stories · Area {id / 100000 % 1000}", $"Scene {id % 100000:00000}", [id], Cover($"Event_Image_{ev}"));
                continue;
            }
            if (id / 10000000 == 90101)
            {
                Add($"x{id}", "Main Story", "Act 2 · Ex. Lore Pursuit", "Field stories", $"Scene {id % 10000000:0000000}", [id], Cover("SpecialOperation_Volume_Series2_1"));
                continue;
            }
            string label = id switch { < 100 => "Other scenes", < 1000 => "Activities", >= 80000000000 and < 90000000000 or >= 10000000 and < 20000000 => "Event extras", _ => "Additional scenes" };
            Add($"x{id}", "Extras", label, $"Scenes {id / 100000 * 100000}–{id / 100000 * 100000 + 99999}", "", [id]);
        }
        BattleIndex.Write(library, Options);
        foreach (var g in library.GroupBy(e => e.Category)) Console.WriteLine($"{g.Key} · {g.Count()}");
        Console.WriteLine($"{available.Count} scenes · {actors.Count} speaker entries · {backgrounds.Count} background entries");
    }
}
