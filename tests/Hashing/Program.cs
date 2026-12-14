using System.Text.Json;
var vectors = JsonSerializer.Deserialize<Dictionary<string, uint>>(
    File.ReadAllText(Path.Join(AppContext.BaseDirectory, "vectors.json")))!;
foreach (var (text, expected) in vectors)
    if (unchecked((uint)FlatRow.Hash(text)) != expected)
        throw new Exception($"xxHash32 mismatch for a string of length {text.Length}.");
Console.WriteLine($"Managed xxHash32 passed {vectors.Count} reference vectors.");
