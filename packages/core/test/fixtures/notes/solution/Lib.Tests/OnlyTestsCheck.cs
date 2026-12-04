using Notes.Lib;

namespace Notes.Lib.Tests;

public sealed class OnlyTestsCheck
{
    public bool Check() => new OnlyTests().Answer() == 42;
}
