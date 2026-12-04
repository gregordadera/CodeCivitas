using ColorMixer.SelectionLab.Core.Models;

namespace ColorMixer.SelectionLab.Core.Services
{
    public class ColorContrastAnalyzer
    {
        public bool IsDark(RgbColor color)
        {
            double brightness = 0.299 * color.Red + 0.587 * color.Green + 0.114 * color.Blue;
            return brightness < 128;
        }

        public string DescribeBrightness(RgbColor color)
        {
            return IsDark(color) ? "Dark" : "Light";
        }
    }
}
