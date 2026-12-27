using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using static FlatRow;

sealed record Episode(string Id, string Category, string Book, string Chapter, string Title,
    long[] Groups, string Art, string Icon = "", string? Kind = null, Battle? Battle = null, string? BannerKey = null,
    int EpisodeNumber = 0);
// Radio: seen over a transmission, drawn blue with moving lines.
sealed record Actor(string Name, string Club, string Model, bool Radio);
// Effect: the emote beside a character (action "em"), or what to set off at one (action "fx"), or at X, Y from the middle of the screen if there is no slot.
sealed record Cue(int Slot, string Model, string Face, string Action, bool Radio, string? Effect = null, int X = 0, int Y = 0);
// How one background gives way to the next: the screen fades to black or white and back, or one picture melts into
// the other, or a black sheet is drawn across the screen: 1 to the right, -1 to the left. In milliseconds.
sealed record Fade(bool White, bool Cross, int Out, int In, int? Swipe);
// Where the script points the camera on an ordinary picture: the middle and the width of the view, in units of which every
// picture is 3160 wide, y up. It gets there evenly in Time milliseconds, or at once.
sealed record Camera(int X, int Y, int Width, int Time);
// A timed subtitle: pause for Wait milliseconds, then type Text, white unless it has a colour. Position is its left end, or the middle or right end
// by Align. A smooth one fades in and an instant one is simply there, instead of being typed.
sealed record Part(int Wait, string Text, string? Colour);
sealed record Subtitle(int X, int Y, int Size, List<Part> Parts, string? Align, string? Style);
// A song can have a second version for Korean.
sealed record Song(string File, string? Korean);
sealed class Step
{
    public int Branch { get; set; }
    public string? Bg { get; set; }
    public string? Anim { get; set; }
    public double Zoom { get; set; }
    public Fade? Fade { get; set; }
    public string[]? Weather { get; set; } // Effects over the picture from here on, such as rain. Empty: none.
    public Camera? Camera { get; set; }
    public bool Shake { get; set; }
    // The script hides or brings back the menu around passages that play by themselves.
    public string? Menu { get; set; }
    // The script takes the last line's box away during a pause.
    public bool Boxless { get; set; }
    public string? Music { get; set; }
    public string? MusicKorean { get; set; }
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
    public Subtitle? Timed { get; set; }
    public bool Clear { get; set; }
    public void Cue(int slot, string model = "", string face = "", string action = "", bool radio = false) =>
        (Cues ??= []).Add(new(slot, model, face, action, radio));
}
sealed class LibraryCompiler
{
    const string Scenes = "Assets/scenes";
    readonly Dictionary<int, string> local = Rows("Localize").ToDictionary(r => r.Id(1), r => r.Text(6));
    readonly Dictionary<int, string> names = Rows("LocalizeEtc").ToDictionary(r => r.Id(1), r => r.Text(10));
    readonly Dictionary<int, Actor> actors = [];
    readonly Dictionary<int, string> emotes = [];
    readonly Dictionary<long, string> titles = [];
    readonly Dictionary<int, string> backgrounds = [];
    readonly Dictionary<int, Song> music = [];
    readonly Dictionary<int, string> animations = [];
    readonly Dictionary<int, Fade> fades = [];
    readonly Dictionary<int, string[]> weathers = [];
    readonly HashSet<long> available = [], linked = [];
    readonly List<Episode> library = [];
    readonly HashSet<string> files = Directory.EnumerateFiles("Assets", "*", SearchOption.AllDirectories)
        .Select(p => p.Replace('\\', '/')[7..]).ToHashSet();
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

    // A pause, a colour, or the end of a colour.
    static readonly Regex Turn = new(@"\[(?:wa:(\d+)|([0-9a-f]{6}(?:[0-9a-f]{2})?)|-)\]", RegexOptions.IgnoreCase);
    // Position is "[x,y]" from the centre of the game's canvas, y up.
    static Subtitle? Timing(string[] fields, string raw)
    {
        var position = fields.ElementAtOrDefault(1)?.Trim('[', ']').Split(',');
        if (position is not { Length: 2 } || !int.TryParse(position[0], out int x) || !int.TryParse(position[1], out int y))
            return null;
        _ = int.TryParse(fields.ElementAtOrDefault(3), out int size);
        var parts = new List<Part>();
        int from = 0, wait = 0;
        string? colour = null;
        void Add(int to)
        {
            var text = Markup.Replace(raw[from..to], "").Replace("#n", "\n").Replace("\\n", "\n");
            if (text != "" || wait > 0) parts.Add(new(wait, text, text == "" ? null : colour));
            wait = 0;
        }
        foreach (Match turn in Turn.Matches(raw))
        {
            Add(turn.Index);
            from = turn.Index + turn.Length;
            if (turn.Groups[1].Success) wait = int.Parse(turn.Groups[1].Value);
            else colour = turn.Groups[2].Success ? "#" + turn.Groups[2].Value.ToLowerInvariant() : null;
        }
        Add(raw.Length);
        var align = fields[0].ToLowerInvariant() switch { "#stm" => "middle", "#str" => "right", _ => null };
        var style = fields.ElementAtOrDefault(2)?.ToLowerInvariant();
        return new(x, y, size, parts, align, style is "smooth" or "instant" ? style : null);
    }

    void LoadResources()
    {
        foreach (var r in Rows("ScenarioCharacterName"))
        {
            string model = Leaf(r.Text(14)).Replace("characterspine_", "");
            var alternatives = new[] { model, Regex.Replace(model, @"(nd|_npc|_mask)$", ""), r.Text(11).ToLowerInvariant() };
            var sprite = alternatives.Select(x => x.EndsWith("spr") ? x : x + "_spr").FirstOrDefault(x => files.Contains($"cast/{x}.json")) ?? "";
            actors[r.Id(1)] = new(r.Text(11), r.Text(12), sprite, r.Id(13) == 1);
        }
        foreach (var r in Rows("ScenarioBGName"))
        {
            var key = Leaf(r.Text(3));
            var image = Pick(Asset("images", key + "_en", "jpg"), Asset("images", key, "jpg"));
            if (key.StartsWith("spinebg_lobby"))
            {
                var name = Regex.Replace(key[13..], @"_(gl|teen)$", "");
                image = Asset("images", name + "_home", "webp");
            }
            else if (key.StartsWith("spinebg_sc"))
            {
                var name = key[8..];
                if (name.StartsWith("sc12000_01_")) name = "sc12000_01";
                image = Asset("images", name, "webp");
            }
            if (image != "") backgrounds[r.Id(1)] = image;
            // Animated backgrounds share one still; the animation name tells them apart.
            if (key.StartsWith("spinebg_")) animations[r.Id(1)] = r.Text(6);
        }
        // The table also lists kinds that only its own test stories use, which are not drawn.
        foreach (var r in Rows("ScenarioTransition"))
            if (r.Text(2) is var kind && kind is "fade" or "fade_white" or "bgoverlap" or "1" or "2")
                fades[r.Id(1)] = new(kind == "fade_white", kind == "bgoverlap", r.Id(3), r.Id(6),
                    kind == "1" ? 1 : kind == "2" ? -1 : null);
        // Rows that hold numbers instead of names move the camera of old test scenes.
        if (File.Exists(".import/ScenarioBGEffect.bin"))
            foreach (var r in Rows("ScenarioBGEffect"))
                weathers[r.Id(1)] = [.. new[] { r.Text(2), r.Text(3) }.Where(n => n != "").Select(n => n.ToLowerInvariant())];
        if (File.Exists(".import/ScenarioCharacterEmotion.bin"))
            foreach (var r in Rows("ScenarioCharacterEmotion"))
                emotes[r.Id(2)] = r.Text(1).ToLowerInvariant();
        foreach (var r in Rows("BGM"))
        {
            string file = Asset("music", Leaf(r.String(3, 0)), "ogg"), korean = Asset("music", Leaf(r.String(3, 1)), "ogg");
            music[r.Id(1)] = new(file, korean == "" ? null : korean);
        }
        // Songs with a track of their own for each language: 1 the one scripts name, 2 Korean, 6 English.
        if (File.Exists(".import/BGM_Global.bin"))
            foreach (var r in Rows("BGM_Global"))
                if (music.GetValueOrDefault(r.Id(6))?.File is { Length: > 0 } english)
                    music[r.Id(1)] = new(english, music.GetValueOrDefault(r.Id(2))?.File);
    }

    Step Decode(FlatRow row)
    {
        var step = new Step { Branch = row.Id(2) };
        if (row.Text(4) != "")
        {
            string sound = Asset("effects", Leaf(row.Text(4)), "wav");
            if (sound != "") step.Sound = sound;
        }
        if (row.Id(6) != 0)
        {
            step.Bg = backgrounds.GetValueOrDefault(row.Id(6));
            step.Anim = animations.GetValueOrDefault(row.Id(6));
        }
        step.Weather = weathers.GetValueOrDefault(row.Id(7), []);
        if (row.Id(5) != 0) step.Fade = fades.GetValueOrDefault(row.Id(5));
        if (row.Id(3) != 0)
        {
            var song = music.GetValueOrDefault(row.Id(3));
            step.Music = song?.File ?? "";
            step.MusicKorean = song?.Korean;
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
            // Some rows name a character without a face. The player keeps the one it had.
            else if (fields.Length == 2 && int.TryParse(cmd, out slot) && actors.GetValueOrDefault(Hash(arg)) is { Model: not "" } plain)
                step.Cue(slot, plain.Model, radio: plain.Radio);
            else if (cmd.StartsWith('#') && (cmd == "#fx" || int.TryParse(cmd.AsSpan(1), out _)
                && arg.Equals("fx", StringComparison.OrdinalIgnoreCase)))
            {
                // #3;fx;{shot} or #fx;Shot_Center;-600;0
                var own = cmd == "#fx";
                var which = fields.ElementAtOrDefault(own ? 1 : 2)?.Trim('{', '}').ToLowerInvariant() ?? "";
                if (!Bursts.TryGetValue(which, out var burst)) continue;
                _ = int.TryParse(own ? fields.ElementAtOrDefault(2) : "", out int x);
                _ = int.TryParse(own ? fields.ElementAtOrDefault(3) : "", out int y);
                (step.Cues ??= []).Add(new(own ? 0 : int.Parse(cmd.AsSpan(1)), "", "", "fx", false, burst, x, y));
            }
            else if (cmd.StartsWith('#') && int.TryParse(cmd.AsSpan(1), out slot) && arg.Equals("em", StringComparison.OrdinalIgnoreCase))
            {
                // #3;em;[!]
                if (emotes.TryGetValue(Hash(fields.ElementAtOrDefault(2) ?? ""), out var emote))
                    (step.Cues ??= []).Add(new(slot, "", "", "em", false, emote));
            }
            else if (cmd.StartsWith('#') && int.TryParse(cmd.AsSpan(1), out slot))
                step.Cue(slot, action: arg.ToLowerInvariant());
            else switch (cmd)
                {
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
                        step.Type = "caption";
                        step.Timed = Timing(fields, row.Text(13));
                        break;
                    // Only animated scenes are zoomed so far. Measured from the one that uses it, always around the middle.
                    case "#zmc":
                        if (!string.IsNullOrEmpty(step.Anim) && double.TryParse(fields.ElementAtOrDefault(3), out double span) && span > 0)
                            step.Zoom = Math.Round(3141 / span, 3);
                        else if (string.IsNullOrEmpty(step.Anim) && View(fields) is { } view)
                            step.Camera = view;
                        break;
                    case "#bgshake": step.Shake = true; break;
                    case "#hidemenu": step.Menu = "hide"; break;
                    case "#showmenu": step.Menu = "show"; break;
                    case "#clearst": step.Clear = true; break;
                    case "#hidetextbox": step.Boxless = true; break;
                    case "#wait": if (int.TryParse(arg, out int ms)) step.Wait = ms; break;
                    case "#video": case "#videons": case "#videons2":
                    // Scenes that the game draws in 3D, such as ScCutScene_13000_01. The player shows a recording instead.
                    // Some of these rows repeat the command as their text.
                    case "#timeline": case "#timelinens": step.Video = Leaf(arg); step.Text = null; break;
                }
        }
        return step;
    }
    static readonly Camera Whole = new(0, 0, 3160, 0);
    // What scripts call the effects they set off, and their files.
    static readonly Dictionary<string, string> Bursts = new()
    {
        ["nkultra"] = "nk_ultra", ["nkultrabreak"] = "nk_ultra_break",
        ["shot"] = "p_shot", ["shot_center"] = "p_shot_center", ["glitch"] = "p_glitch", ["kei"] = "kei_emotion",
        ["aronatouch"] = "arona_touch", ["planatouch"] = "plana_touch",
    };
    static Camera? View(string[] fields)
    {
        var middle = fields[2].Split(',');
        if (middle.Length != 2 || !int.TryParse(middle[0], out int x) || !int.TryParse(middle[1], out int y)
            || !int.TryParse(fields.ElementAtOrDefault(3), out int width) || width <= 0)
            return null;
        // Some scripts misspell "instant"; in the game that changes nothing.
        _ = int.TryParse(fields.ElementAtOrDefault(4), out int time);
        return new(x, y, width, fields[1].Equals("move", StringComparison.OrdinalIgnoreCase) ? time : 0);
    }
    // Scripts repeat the camera on every row, and a row without it shows the whole picture again. Keep only the changes.
    static void Aim(Step step, ref Camera now, ref int branch, ref bool animated, ref bool used)
    {
        if (step.Bg != null) animated = !string.IsNullOrEmpty(step.Anim);
        var next = animated ? Whole : step.Camera ?? Whole;
        bool same = next with { Time = 0 } == now && step.Branch == branch;
        used |= next != Whole;
        step.Camera = same || !used ? null : next;
        (now, branch) = (next with { Time = 0 }, step.Branch);
    }
    // Every row names its effects too, and one that names none ends them.
    static void Blow(Step step, ref string[] now, ref int branch)
    {
        var next = step.Weather!;
        bool same = next.SequenceEqual(now) && step.Branch == branch;
        (now, branch) = (next, step.Branch);
        if (same) step.Weather = null;
    }
    void CompileScripts()
    {
        Directory.CreateDirectory(Scenes);
        var scenes = new Dictionary<long, List<Step>>();
        var (now, branch, animated, used, last) = (Whole, 0, false, false, 0L);
        var (weather, windy) = (Array.Empty<string>(), 0);
        foreach (var row in Rows("ScenarioScript"))
        {
            long id = row.Group(1);
            if (id != last) (now, branch, animated, used, last, weather, windy) = (Whole, 0, false, false, id, [], 0);
            if (!scenes.TryGetValue(id, out var steps)) scenes[id] = steps = [];
            var s = Decode(row);
            Aim(s, ref now, ref branch, ref animated, ref used);
            bool calm = weather.Length == 0 && s.Weather!.Length == 0;
            Blow(s, ref weather, ref windy);
            if (calm) s.Weather = null;
            if (s.Text != null || s.Bg != null || s.Music != null || s.Sound != null || s.Cues != null || s.Wait > 0 || s.Popup != null || s.Video != null || s.Clear
                || s.Fade != null || s.Camera != null || s.Shake || s.Menu != null || s.Boxless || s.Weather != null)
                steps.Add(s);
        }
        foreach (var (id, steps) in scenes)
        {
            if (!steps.Any(s => !string.IsNullOrEmpty(s.Text) || (id >= 100 && s.Video != null))) continue;
            available.Add(id);
            Write($"{Scenes}/{id}.json", steps);
        }
    }
    void Add(string id, string category, string book, string chapter, string title, IEnumerable<long> groups,
        string art = "", string icon = "", string? kind = null, string? bannerKey = null, int episodeNumber = 0)
    {
        long[] actual = groups.Where(available.Contains).Distinct().ToArray();
        if (actual.Length == 0) return;
        linked.UnionWith(actual);
        library.Add(new(id, category, Clean(book), Clean(chapter), Clean(Pick(title, titles.GetValueOrDefault(actual[0]), $"Scene {actual[0]}")),
            actual, art, icon, kind, null, bannerKey, episodeNumber));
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
            string? bannerKey = kind switch
            {
                "Main" => book.StartsWith("Final:", StringComparison.Ordinal) ? "act1-final" : $"act{(second ? 2 : 1)}-volume{v}",
                "Prologue" => $"act{(second ? 2 : 1)}-prologue",
                "SpecialOperation" => $"special-operation-act{(second ? 2 : 1)}-volume{v}",
                _ => null
            };
            string chapter = Loc($"{kind}_Chapter_Title_{volume}_{ch}");
            chapter = chapter != "" ? $"Chapter {ch} · {chapter}" : $"Chapter {ch}";
            var ids = r.Ids(15).Concat(r.Ids(21)).ToArray();
            // The tutorial's in-battle dialogue is separate from the mode replay.
            if (id == 10002) ids = [11002, 11003, 11004, 11006, 11007, 11005, 11008];
            Add($"m{id}", category, book, chapter, Pick(Loc($"{kind}_Episode_Title_{volume}_{ch}_{ep}"),
                titles.GetValueOrDefault(ids.FirstOrDefault()), $"Episode {ep}"), ids, Cover($"{kind}_Volume_{volume}"),
                bannerKey: bannerKey, episodeNumber: ep);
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
        LoadResources();
        CompileScripts();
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
                Add($"x{id}", "Main Story", "Ex. Lore Pursuit", "Field stories", $"Scene {id % 10000000:0000000}",
                    [id], Cover("SpecialOperation_Volume_Series2_1"), bannerKey: "special-operation-act2-volume1");
                continue;
            }
            string? label = id switch { < 100 => "Other scenes", < 1000 => "Activities", >= 80000000000 and < 90000000000 or >= 10000000 and < 20000000 => "Event extras", _ => null };
            if (label is null) continue; // "Additional scenes" are intentionally hidden
            Add($"x{id}", "Extras", label, $"Scenes {id / 100000 * 100000}–{id / 100000 * 100000 + 99999}", "", [id]);
        }
        BattleIndex.Write(library, Options);
        foreach (var g in library.GroupBy(e => e.Category)) Console.WriteLine($"{g.Key} · {g.Count()}");
        Console.WriteLine($"{available.Count} scenes · {actors.Count} speaker entries · {backgrounds.Count} background entries");
    }
}
