using ColorMixer.SelectionLab.Core.Models;

namespace ColorMixer.SelectionLab.Core.Helpers
{
    public static class ColorNormalizationHelper
    {
        public static int Clamp(int value)
        {
            if (value < 0) return 0;
            if (value > 255) return 255;
            return value;
        }

        public static RgbColor Normalize(RgbColor color)
        {
            return new RgbColor
            {
                Red = Clamp(color.Red),
                Green = Clamp(color.Green),
                Blue = Clamp(color.Blue)
            };
        }
    }
}
