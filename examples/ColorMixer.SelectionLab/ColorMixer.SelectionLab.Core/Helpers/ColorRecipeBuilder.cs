using ColorMixer.SelectionLab.Contracts;
using ColorMixer.SelectionLab.Core.Models;

namespace ColorMixer.SelectionLab.Core.Helpers
{
    public class ColorRecipeBuilder
    {
        public RgbColor BuildFirst(ColorMixRequest request)
        {
            return ColorNormalizationHelper.Normalize(new RgbColor
            {
                Red = request.RedA,
                Green = request.GreenA,
                Blue = request.BlueA
            });
        }

        public RgbColor BuildSecond(ColorMixRequest request)
        {
            return ColorNormalizationHelper.Normalize(new RgbColor
            {
                Red = request.RedB,
                Green = request.GreenB,
                Blue = request.BlueB
            });
        }

        public ColorMixRequest CreateRequestFromPreset(ColorPreset preset)
        {
            return new ColorMixRequest
            {
                RedA = preset.RedA,
                GreenA = preset.GreenA,
                BlueA = preset.BlueA,
                RedB = preset.RedB,
                GreenB = preset.GreenB,
                BlueB = preset.BlueB,
                Mode = preset.Mode,
                PresetName = preset.Name
            };
        }
    }
}
