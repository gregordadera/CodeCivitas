using ColorMixer.SelectionLab.Contracts;
using ColorMixer.SelectionLab.Core.Helpers;
using ColorMixer.SelectionLab.Core.Models;

namespace ColorMixer.SelectionLab.Core.Services
{
    public class ColorBlendCalculator
    {
        public RgbColor Blend(RgbColor first, RgbColor second, MixMode mode)
        {
            return mode switch
            {
                MixMode.Average  => BlendAverage(first, second),
                MixMode.Additive => BlendAdditive(first, second),
                MixMode.Multiply => BlendMultiply(first, second),
                _                => BlendAverage(first, second),
            };
        }

        public RgbColor BlendAverage(RgbColor first, RgbColor second)
        {
            int r = (first.Red   + second.Red)   / 2;
            int g = (first.Green + second.Green) / 2;
            int b = (first.Blue  + second.Blue)  / 2;
            return ColorNormalizationHelper.Normalize(new RgbColor { Red = r, Green = g, Blue = b });
        }

        public RgbColor BlendAdditive(RgbColor first, RgbColor second)
        {
            int r = first.Red   + second.Red;
            int g = first.Green + second.Green;
            int b = first.Blue  + second.Blue;
            return ColorNormalizationHelper.Normalize(new RgbColor { Red = r, Green = g, Blue = b });
        }

        public RgbColor BlendMultiply(RgbColor first, RgbColor second)
        {
            int r = first.Red   * second.Red   / 255;
            int g = first.Green * second.Green / 255;
            int b = first.Blue  * second.Blue  / 255;
            return ColorNormalizationHelper.Normalize(new RgbColor { Red = r, Green = g, Blue = b });
        }
    }
}
