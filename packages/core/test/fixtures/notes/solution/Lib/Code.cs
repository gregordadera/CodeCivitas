using System.Diagnostics.CodeAnalysis;
using JetBrains.Annotations;

namespace Notes.Lib;

/// <ai role="Service" stability="stable" />
public class OrderService
{
    public int Total(int count) => new PriceTable().Price * count;

    /// <ai caution="Rounding is fixed by the tax office." />
    public int Rounded(int value) => value;

    internal int Unused() => 0;
}

internal sealed class PriceTable
{
    public int Price => 5;
}

internal sealed class Forgotten
{
    public void Run() { }
}

/// <ai keep="Loaded by name from plugins.json." />
internal sealed class PluginLoader
{
    public void Load() => new PluginHelper().Help();
}

internal sealed class PluginHelper
{
    public void Help() { }
}

internal sealed class IslandA
{
    public void Ping() => new IslandB().Pong();
}

internal sealed class IslandB
{
    public void Pong() => new IslandA();
}

[UsedImplicitly]
internal sealed class Reflected
{
}

[SuppressMessage("Performance", "CA1812")]
internal sealed class Suppressed
{
}

internal sealed class OnlyTests
{
    public int Answer() => 42;
}

internal sealed class Text
{
    public const string Note = "/// <ai keep=\"not a note\" />";
}
