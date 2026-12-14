using System.Runtime.InteropServices;
using System.Text.Json;
using System.Diagnostics;

var folder = Path.Join(Path.GetTempPath(), "story-portrait-" + Guid.NewGuid());
Directory.CreateDirectory(folder);
try
{
    void Sheet(string name, byte[] pixels)
    {
        var size = WebP.Encode(pixels, 2, 2, 8, out var output);
        File.WriteAllBytes(Path.Join(folder, name + ".webp"), WebP.Copy(output, (int)size));
    }
    void Model(string name, int[] triangles)
    {
        var model = new
        {
            poses = new Dictionary<string, int[]> { ["default"] = [0], ["01"] = [0] },
            layers = new[] { new {
                page = name,
                xy = new[] { -960, 1600, -896, 1600, -896, 1536, -960, 1536 },
                uv = new[] { 0, 0, 2, 0, 2, 2, 0, 2 },
                triangles, opacity = 1, add = false
            } }
        };
        File.WriteAllText(Path.Join(folder, name + ".json"), JsonSerializer.Serialize(model));
    }
    void Check(bool condition, string message)
    {
        if (!condition) throw new Exception(message);
    }
    byte[] Decode(byte[] encoded, int expectedWidth, int expectedHeight)
    {
        var output = WebP.Decode(encoded, (nuint)encoded.Length, out int w, out int h);
        Check(w == expectedWidth && h == expectedHeight, $"Unexpected output dimensions {w} x {h}");
        return WebP.Copy(output, w * h * 4);
    }
    foreach (var name in new[] { "gradient", "reverse", "translucent", "outline" })
        Model(name, name == "reverse" ? [2, 1, 0, 3, 2, 0] : [0, 1, 2, 0, 2, 3]);
    byte[] gradient = [255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 0, 0, 255, 255];
    Sheet("gradient", gradient);
    Sheet("reverse", gradient);
    Sheet("translucent", Enumerable.Range(0, 4).SelectMany(_ => new byte[] { 200, 30, 70, 128 }).ToArray());
    Sheet("outline", [255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255, 0, 255, 0, 0]);
    var renderer = new Portrait(folder);
    var smooth = Decode(renderer.Render("gradient", "01", 832), 1024, 832);
    int Pixel(int x, int y) => (x + 1024 * y) * 4;
    var middle = Pixel(48, 48);
    Check(Math.Abs(smooth[middle] - 120) <= 2 && Math.Abs(smooth[middle + 2] - 135) <= 2,
        "Texture interpolation must produce intermediate red and blue values");
    Check(Enumerable.Range(32, 32).Select(x => smooth[Pixel(x, 40)]).Distinct().Count() >= 16,
        "Scaled texture must have a smooth gradient");
    var reverse = Decode(renderer.Render("reverse", "01", 832), 1024, 832);
    Check(smooth.SequenceEqual(reverse), "Both mesh winding orders must render the same image");
    var alpha = Decode(renderer.Render("translucent", "01", 832), 1024, 832);
    for (int y = 32; y < 64; y++)
        for (int x = 32; x < 64; x++)
            Check(alpha[Pixel(x, y) + 3] == 128, $"Shared triangle edge has an alpha seam at {x},{y}");
    var outline = Decode(renderer.Render("outline", "01", 832), 1024, 832);
    Check(outline[middle] == 255 && outline[middle + 1] == 0 && Math.Abs(outline[middle + 3] - 120) <= 2,
        "Transparent texture padding must not darken or tint the outline");
    Decode(renderer.Render("gradient", "01"), 2048, 1664);
    Decode(renderer.Render("gradient", "01", 2400), 3072, 2496);
    Check(ReferenceEquals(renderer.Render("gradient", "missing", 832), renderer.Render("gradient", "01", 832)),
        "Fallback expression must use the matching resolution cache");
    if (args.Length != 0)
    {
        var real = new Portrait(Path.Join(args[0], "cast"));
        foreach (int height in new[] { 832, 1248, 1664, 2496 })
        {
            var elapsed = Stopwatch.StartNew();
            var bytes = real.Render("momoi_spr", "03", height);
            File.WriteAllBytes($"/tmp/story-momoi-{height}.webp", bytes);
            Console.WriteLine($"Momoi at {height} px rendered in {elapsed.ElapsedMilliseconds} ms ({bytes.Length / 1024} KiB)");
        }
    }
    Console.WriteLine("Portrait filtering, alpha edges, mesh seams, display resolutions and cache passed.");
}
finally { Directory.Delete(folder, true); }

static class WebP
{
    [DllImport("libwebp", EntryPoint = "WebPEncodeLosslessRGBA")]
    public static extern nuint Encode(byte[] pixels, int w, int h, int stride, out IntPtr output);
    [DllImport("libwebp", EntryPoint = "WebPDecodeRGBA")]
    public static extern IntPtr Decode(byte[] bytes, nuint len, out int w, out int h);
    [DllImport("libwebp")] static extern void WebPFree(IntPtr p);
    public static byte[] Copy(IntPtr ptr, int length)
    {
        if (ptr == IntPtr.Zero) throw new Exception("WebP operation failed");
        try
        {
            var bytes = new byte[length];
            Marshal.Copy(ptr, bytes, 0, length);
            return bytes;
        }
        finally { WebPFree(ptr); }
    }
}
