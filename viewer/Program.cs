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
if (args is ["--refresh-scripts", var sourceAssets])
{
    new LibraryCompiler(sourceAssets).RefreshScripts();
    return;
}
if (args.Contains("--compile"))
{
    new LibraryCompiler().Compile();
    return;
}
string assets = Path.GetFullPath(args.FirstOrDefault(x => !x.StartsWith("--")) ?? "Assets");
if (!File.Exists(Path.Combine(assets, "library.json")))
{
    Console.Error.WriteLine("Missing Assets/library.json. Run install.sh or install.bat, or pass your imported Assets folder.");
    Environment.ExitCode = 1;
    return;
}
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
        if (request.Method is not ("GET" or "HEAD") || (!lan && request.Host.Value != $"127.0.0.1:{port}"))
        { response.StatusCode = 403; return; }
        string path = request.Path.Value ?? "/";
        if (path == "/") path = "/index.html";
        response.Headers["Content-Security-Policy"] = "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
        response.Headers["Cross-Origin-Resource-Policy"] = "same-origin";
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
        else if (Regex.IsMatch(path, @"^/weather/(?:index\.json|scanlines\.png|weather_[a-z0-9_-]+\.(?:json|wav)|fxtex_[a-f0-9]{24}\.png)$"))
        {
            file = Path.Join(assets, path);
            if (path == "/weather/index.json" && !File.Exists(file))
            {
                response.ContentType = "application/json";
                if (request.Method == "GET") await response.WriteAsync("[]");
                return;
            }
        }
        else if (Regex.IsMatch(path, @"^/emotes/(?:index\.json|motions\.css|emote_[a-z0-9_-]+\.(?:png|wav))$"))
        {
            file = Path.Join(assets, path);
            if (!File.Exists(file) && path == "/emotes/motions.css")
            {
                response.ContentType = "text/css";
                return;
            }
            if (!File.Exists(file) && path == "/emotes/index.json")
            {
                response.ContentType = "application/json";
                if (request.Method == "GET") await response.WriteAsync("{}");
                return;
            }
        }
        else if (Regex.IsMatch(path, @"^/fonts/[a-zA-Z0-9_-]+\.ttf$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/lobbies/[a-z0-9_-]+\.(?:json|atlas|skel|webp)$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/illustrations/(?:sc[0-9_]+\.(?:json|atlas|skel|webp)|fx_sc[0-9_]+\.json|fxtex_[a-f0-9]{24}\.png)$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/memo-fx/(?:(?:index|fx_[a-z0-9_-]+)\.json|fxtex_[a-f0-9]{24}\.png|[a-z0-9_-]+_background[a-z0-9_-]*\.(?:atlas|skel|webp))$"))
        {
            file = Path.Join(assets, path);
            if (path == "/memo-fx/index.json" && !File.Exists(file))
            {
                response.ContentType = "application/json";
                if (request.Method == "GET") await response.WriteAsync("{}");
                return;
            }
        }
        else if (Regex.IsMatch(path, @"^/audio/(?:jp|kr)_[a-z0-9_-]+\.ogg$")) file = Path.Join(assets, path);
        else if (Regex.IsMatch(path, @"^/(?:index\.html|style\.css|[a-z]+\.js)$")) file = Path.Join(web, path);
        else if (Regex.IsMatch(path, @"^/(?:library\.json|(?:scenes|images|music|effects|kr|jp|covers|video)/[^/]+\.(?:json|webp|jpg|png|ogg|wav|mp4))$"))
        {
            var relative = Uri.UnescapeDataString(path[1..]);
            if (relative.Contains("..") || relative.Count(c => c == '/') > 1) { response.StatusCode = 400; return; }
            file = Path.Join(assets, relative);
        }
        else { response.StatusCode = 404; return; }
        if (!File.Exists(file)) { response.StatusCode = 404; return; }
        response.ContentType = Path.GetExtension(file) switch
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
