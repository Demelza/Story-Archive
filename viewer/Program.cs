using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using System.Diagnostics;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.RegularExpressions;

if (args.Contains("--check-runtime"))
{
    Console.WriteLine($"WebP codec ready ({Portrait.WebPGetDecoderVersion():x}).");
    return;
}
if (args.Contains("--help"))
{
    Console.WriteLine("Usage: run.sh / run.bat [--lan] [--no-browser] [--port=48931] [Assets folder]");
    Console.WriteLine("  --lan          Listen on all network interfaces on port 48931.");
    Console.WriteLine("  --no-browser   Run in the foreground without opening a browser or terminal.");
    return;
}
if (args.Contains("--memories"))
{
    const string dir = ".import/memories";
    Parallel.ForEach(Directory.GetFiles(dir, "*_home.json").Concat(Directory.GetFiles(dir, "sc*.json")), new ParallelOptions { MaxDegreeOfParallelism = 3 }, file =>
    {
        var model = Path.GetFileNameWithoutExtension(file);
        var path = "Assets/images/" + model + ".webp";
        if (File.Exists(path)) return;
        var image = new Portrait(dir, true).Render(model, "default");
        File.WriteAllBytes(path, image);
    });
    return;
}
if (args.Contains("--battles"))
{
    BattleIndex.Refresh();
    return;
}
if (args.Contains("--compile"))
{
    new LibraryCompiler().Compile();
    return;
}
// Recordings of the in-game cutscenes, supplied by the user.
string cutscenes = Path.GetFullPath(Path.Combine("UserAssets", "Cutscenes"));
string battleVideos = Path.GetFullPath(Path.Combine("UserAssets", "BattleVideos"));
string settings = Path.GetFullPath(Path.Combine("UserAssets", "settings.json"));
var writing = new SemaphoreSlim(1);
string assets = Path.GetFullPath(args.FirstOrDefault(x => !x.StartsWith("--")) ?? "Assets");
if (!File.Exists(Path.Combine(assets, "library.json")))
{
    Console.Error.WriteLine("Missing Assets/library.json. Run install.sh or install.bat, or pass your imported Assets folder.");
    Environment.ExitCode = 1;
    return;
}
try { BattleIndex.WriteBattleVideoGuide(Path.Combine(assets, "library.json"), battleVideos); }
catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException)
{ Console.Error.WriteLine($"Could not update BattleVideos README: {e.Message}"); }
var cast = new Portrait(Path.Combine(assets, "cast"));
var web = Path.Join(AppContext.BaseDirectory, "web");
int port = 48931;
string? portOption = args.FirstOrDefault(a => a.StartsWith("--port="));
if (portOption != null && (!int.TryParse(portOption[7..], out port) || port is < 1 or > 65535))
{
    Console.Error.WriteLine("--port must be a number from 1 through 65535.");
    Environment.ExitCode = 1;
    return;
}
string url = $"http://127.0.0.1:{port}/";
bool lan = args.Contains("--lan");
var builder = WebApplication.CreateSlimBuilder(new WebApplicationOptions
{
    Args = [],
    ContentRootPath = AppContext.BaseDirectory
});
builder.Logging.ClearProviders();
builder.WebHost.ConfigureKestrel(options =>
{
    if (lan) options.ListenAnyIP(port);
    else options.Listen(IPAddress.Loopback, port);
});
await using var server = builder.Build();
server.Run(Serve);
try { await server.StartAsync(); }
catch (IOException e)
{
    Console.Error.WriteLine($"Cannot start {url} ({e.Message}). If the viewer is already open, use its existing tab.");
    Environment.ExitCode = 1;
    return;
}
Console.WriteLine($"Story Viewer  {url}   •   Press Ctrl+C to close");
if (lan)
{
    Console.WriteLine($"LAN access enabled on port {port} (all network interfaces, no login).");
    foreach (var address in NetworkInterface.GetAllNetworkInterfaces()
        .Where(n => n.OperationalStatus == OperationalStatus.Up)
        .SelectMany(n => n.GetIPProperties().UnicastAddresses)
        .Select(a => a.Address)
        .Where(a => a.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(a))
        .Distinct())
        Console.WriteLine($"  Open http://{address}:{port}/ from another device.");
}
using var hangup = OperatingSystem.IsWindows() ? null :
    PosixSignalRegistration.Create(PosixSignal.SIGHUP, signal =>
    {
        signal.Cancel = true;
        server.Lifetime.StopApplication();
    });
if (!args.Contains("--no-browser"))
{
    try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
    catch (System.ComponentModel.Win32Exception) { Console.WriteLine($"Open {url} in a browser."); }
}
await server.WaitForShutdownAsync();
Console.WriteLine("Story Archive stopped.");

async Task Serve(HttpContext ctx)
{
    var response = ctx.Response;
    var request = ctx.Request;
    try
    {
        bool put = request.Method == "PUT" && request.Path == "/settings";
        if (!(put || request.Method is "GET" or "HEAD") || (!lan && request.Host.Value != $"127.0.0.1:{port}"))
        { response.StatusCode = 403; return; }
        string path = request.Path.Value ?? "/";
        if (path == "/") path = "/index.html";
        response.Headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
        response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
        if (path == "/settings")
        {
            await Settings(ctx, put);
            return;
        }
        var pose = Regex.Match(path, @"^/pose/([a-z0-9_-]+)/([a-zA-Z0-9_-]+)\.webp$");
        if (pose.Success)
        {
            if (!File.Exists(Path.Join(assets, "cast", pose.Groups[1].Value + ".json")))
            {
                response.StatusCode = 404;
                return;
            }
            int height = int.TryParse(request.Query["height"].ToString(), out int requested) ? requested : 1664;
            var bytes = cast.Render(pose.Groups[1].Value, pose.Groups[2].Value, height);
            response.ContentType = "image/webp";
            response.Headers["Cache-Control"] = "private, max-age=86400";
            response.ContentLength = bytes.Length;
            if (request.Method == "GET") await response.Body.WriteAsync(bytes);
            return;
        }
        string file;
        if (path == "/fonts.css")
        {
            response.ContentType = "text/css; charset=utf-8";
            file = Path.Join(assets, "fonts", "story.css");
            // Older imported libraries can still open without the optional fonts.
            if (!File.Exists(file)) return;
        }
        else if (Regex.IsMatch(path, @"^/fonts/[a-zA-Z0-9_-]+\.ttf$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/lobbies/[a-z0-9_-]+\.(?:json|atlas|skel|webp)$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/(?:index\.html|style\.css|[a-z]+\.js)$")) file = Path.Join(web, path);
        else if (Regex.IsMatch(path, @"^/(?:library\.json|(?:scenes|images|music|effects|kr|jp|covers|video|live)/[^/]+\.(?:json|webp|jpg|png|ogg|wav|mp4)|live/[^/]+\.(?:skel|atlas))$"))
        {
            var relative = Uri.UnescapeDataString(path[1..]);
            if (relative.Contains("..") || relative.Count(c => c == '/') > 1) { response.StatusCode = 400; return; }
            file = Path.Join(assets, relative);
        }
        else if (Regex.Match(path, @"^/battlevideos/([a-zA-Z0-9_-]+)$") is { Success: true } battleVideo)
        {
            response.Headers["Cache-Control"] = "no-cache";
            file = !Directory.Exists(battleVideos) ? "" : Directory.EnumerateFiles(battleVideos)
                .Where(f => Path.GetExtension(f).ToLowerInvariant() is ".webm" or ".mp4"
                    && Path.GetFileNameWithoutExtension(f).Equals(battleVideo.Groups[1].Value, StringComparison.OrdinalIgnoreCase))
                .OrderDescending(StringComparer.OrdinalIgnoreCase).FirstOrDefault() ?? "";
            if (request.Method == "HEAD" && !File.Exists(file)) { response.StatusCode = 204; return; }
        }
        else if (Regex.Match(path, @"^/cutscenes/([a-zA-Z0-9_]+)$") is { Success: true } cutscene)
        {
            // Looked up each time, so new files work without a restart.
            response.Headers["Cache-Control"] = "no-cache";
            file = !Directory.Exists(cutscenes) ? "" : Directory.EnumerateFiles(cutscenes)
                .Where(f => Path.GetExtension(f).ToLowerInvariant() is ".webm" or ".mp4"
                    && Path.GetFileNameWithoutExtension(f).Equals(cutscene.Groups[1].Value, StringComparison.OrdinalIgnoreCase))
                .OrderDescending(StringComparer.OrdinalIgnoreCase).FirstOrDefault() ?? "";
        }
        else { response.StatusCode = 404; return; }
        if (!File.Exists(file)) { response.StatusCode = 404; return; }
        response.ContentType = Path.GetExtension(file).ToLowerInvariant() switch
        {
            ".html" => "text/html; charset=utf-8",
            ".js" => "text/javascript",
            ".css" => "text/css",
            ".webp" => "image/webp",
            ".jpg" => "image/jpeg",
            ".png" => "image/png",
            ".wav" => "audio/wav",
            ".ogg" => "audio/ogg",
            ".mp4" => "video/mp4",
            ".webm" => "video/webm",
            ".ttf" => "font/ttf",
            ".atlas" => "text/plain; charset=utf-8",
            ".skel" => "application/octet-stream",
            _ => "application/json"
        };
        await using var stream = File.OpenRead(file);
        long end = stream.Length - 1;
        response.Headers["Accept-Ranges"] = "bytes";
        var range = Regex.Match(request.Headers.Range.ToString(), @"^bytes=(\d+)-(\d*)$");
        if (range.Success)
        {
            long start = long.Parse(range.Groups[1].Value);
            if (long.TryParse(range.Groups[2].Value, out long stop)) end = Math.Min(end, stop);
            if (start > end) { response.StatusCode = 416; return; }
            stream.Position = start;
            response.StatusCode = 206;
            response.Headers["Content-Range"] = $"bytes {start}-{end}/{stream.Length}";
        }
        long left = end - stream.Position + 1;
        response.ContentLength = left;
        if (request.Method == "HEAD") return;
        if (end == stream.Length - 1) await stream.CopyToAsync(response.Body);
        else
        {
            byte[] buffer = new byte[65536];
            while (left > 0)
            {
                int n = await stream.ReadAsync(buffer.AsMemory(0, (int)Math.Min(left, buffer.Length)));
                if (n == 0) break;
                await response.Body.WriteAsync(buffer.AsMemory(0, n));
                left -= n;
            }
        }
    }
    catch (Exception e) when (e is IOException or OperationCanceledException or ObjectDisposedException) { }
    catch (Exception e) { Console.Error.WriteLine(e.Message); if (!response.HasStarted) response.StatusCode = 500; }
}

// The reader's settings, for this computer only: other devices on the network keep their own in the browser.
async Task Settings(HttpContext ctx, bool put)
{
    var response = ctx.Response;
    response.Headers["Cache-Control"] = "no-store";
    if (ctx.Connection.RemoteIpAddress is not { } from || !(IPAddress.IsLoopback(from) || from.IsIPv4MappedToIPv6 && IPAddress.IsLoopback(from.MapToIPv4()))
        || ctx.Request.Host.Host is not ("127.0.0.1" or "localhost"))
    { response.StatusCode = 403; return; }
    if (put)
    {
        var buffer = new byte[16384];
        int size = await ctx.Request.Body.ReadAtLeastAsync(buffer, buffer.Length, false);
        if (ctx.Request.ContentType != "application/json" || size == buffer.Length) { response.StatusCode = 400; return; }
        string text;
        try
        {
            using var sent = JsonDocument.Parse(buffer.AsMemory(0, size));
            if (sent.RootElement.ValueKind != JsonValueKind.Object) { response.StatusCode = 400; return; }
            text = JsonSerializer.Serialize(sent.RootElement, new JsonSerializerOptions
            { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        }
        catch (JsonException) { response.StatusCode = 400; return; }
        await writing.WaitAsync();
        try
        {
            // Written beside the old file first, so that a crash cannot leave half of one.
            Directory.CreateDirectory(Path.GetDirectoryName(settings)!);
            await File.WriteAllTextAsync(settings + ".tmp", text + "\n");
            File.Move(settings + ".tmp", settings, true);
            response.StatusCode = 204;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            Console.Error.WriteLine($"Cannot save {settings}: {e.Message}");
            response.StatusCode = 500;
        }
        finally { writing.Release(); }
        return;
    }
    string stored = "{}";
    if (!Path.Exists(settings)) { response.StatusCode = 204; return; }
    try
    {
        // Forgiving about the slips that people make in a text editor.
        using var file = JsonDocument.Parse(await File.ReadAllTextAsync(settings),
            new JsonDocumentOptions { AllowTrailingCommas = true, CommentHandling = JsonCommentHandling.Skip });
        stored = JsonSerializer.Serialize(file.RootElement);
    }
    catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
    { Console.Error.WriteLine($"Using default settings, cannot read {settings}: {e.Message}"); }
    response.ContentType = "application/json";
    if (ctx.Request.Method == "GET") await response.WriteAsync(stored);
}
