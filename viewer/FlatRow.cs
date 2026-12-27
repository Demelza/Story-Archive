using System.Buffers.Binary;
using System.Numerics;
using System.Text;

// Each database row is a FlatBuffer root. Field indices are one-based as in
// the Global Excel schemas. Only the columns used by the viewer are decoded.
sealed class FlatRow
{
    readonly byte[] data;
    readonly int root, table, count;
    FlatRow(byte[] bytes)
    {
        data = bytes;
        root = Int(0);
        table = root - Int(root);
        count = BitConverter.ToUInt16(data, table) / 2 - 2;
    }
    int Int(int p) => BitConverter.ToInt32(data, p);
    int Position(int field)
    {
        int offset = field > count ? 0 : BitConverter.ToUInt16(data, table + 2 + field * 2);
        return offset == 0 ? 0 : root + offset;
    }
    int Indirect(int p) => p == 0 ? 0 : p + Int(p);
    string StringAt(int p) => p == 0 ? "" : Encoding.UTF8.GetString(data, p + 4, Int(p));
    public long Group(int field) => Position(field) is > 0 and var p ? BitConverter.ToInt64(data, p) : 0;
    public int Id(int field) => Position(field) is > 0 and var p ? Int(p) : 0;
    public bool Flag(int field) => Position(field) is > 0 and var p && data[p] != 0;
    public string Text(int field) => StringAt(Indirect(Position(field)));
    public string StringAtIndex(int field, int index)
    {
        var p = Indirect(Position(field));
        return p == 0 || (uint)index >= Int(p) ? "" : StringAt(Indirect(p + 4 + index * 4));
    }
    public string FirstString(int field) => StringAtIndex(field, 0);
    public IEnumerable<long> Ids(int field)
    {
        var p = Indirect(Position(field));
        if (p != 0)
            for (int i = 0; i < Int(p); i++) yield return BitConverter.ToInt64(data, p + 4 + 8 * i);
    }
    public static IEnumerable<FlatRow> Rows(string name)
    {
        using var input = new BinaryReader(File.OpenRead($".import/{name}.bin"));
        while (input.BaseStream.Position < input.BaseStream.Length)
            yield return new(input.ReadBytes(input.ReadInt32()));
    }

    public static int Hash(string s)
    {
        var bytes = Encoding.UTF8.GetBytes(s);
        return unchecked((int)XxHash32(bytes));
    }
    // The game uses xxHash32 with seed zero for string identifiers.
    internal static uint XxHash32(ReadOnlySpan<byte> bytes)
    {
        const uint p1 = 2654435761, p2 = 2246822519, p3 = 3266489917, p4 = 668265263, p5 = 374761393;
        static uint Round(uint value, uint word) => BitOperations.RotateLeft(unchecked(value + word * p2), 13) * p1;
        uint hash;
        int i = 0;
        if (bytes.Length >= 16)
        {
            uint v1 = unchecked(p1 + p2), v2 = p2, v3 = 0, v4 = unchecked(0u - p1);
            do
            {
                v1 = Round(v1, BinaryPrimitives.ReadUInt32LittleEndian(bytes[i..]));
                v2 = Round(v2, BinaryPrimitives.ReadUInt32LittleEndian(bytes[(i + 4)..]));
                v3 = Round(v3, BinaryPrimitives.ReadUInt32LittleEndian(bytes[(i + 8)..]));
                v4 = Round(v4, BinaryPrimitives.ReadUInt32LittleEndian(bytes[(i + 12)..]));
                i += 16;
            } while (i <= bytes.Length - 16);
            hash = BitOperations.RotateLeft(v1, 1) + BitOperations.RotateLeft(v2, 7)
                + BitOperations.RotateLeft(v3, 12) + BitOperations.RotateLeft(v4, 18);
        }
        else hash = p5;
        hash += (uint)bytes.Length;
        while (i <= bytes.Length - 4)
        {
            hash = BitOperations.RotateLeft(hash + BinaryPrimitives.ReadUInt32LittleEndian(bytes[i..]) * p3, 17) * p4;
            i += 4;
        }
        while (i < bytes.Length) hash = BitOperations.RotateLeft(hash + bytes[i++] * p5, 11) * p1;
        hash ^= hash >> 15;
        hash *= p2;
        hash ^= hash >> 13;
        hash *= p3;
        return hash ^ (hash >> 16);
    }
}
