using Notes.Lib;

namespace Notes.App;

public static class Program
{
    public static void Main()
    {
        var shop = new OrderService();
        Console.WriteLine(shop.Total(3));
        Console.WriteLine("PluginLoader");
    }
}
