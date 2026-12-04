using ColorMixer.SelectionLab.Contracts;
using ColorMixer.SelectionLab.Core.Helpers;
using ColorMixer.SelectionLab.Core.Models;
using ColorMixer.SelectionLab.Core.Services;

namespace ColorMixer.SelectionLab.Application.Services
{
    public class ColorMixerService : IColorMixerService
    {
        private readonly ColorBlendCalculator _calculator;
        private readonly ColorContrastAnalyzer _contrastAnalyzer;
        private readonly ColorRecipeBuilder _builder;

        public ColorMixerService(
            ColorBlendCalculator calculator,
            ColorContrastAnalyzer contrastAnalyzer,
            ColorRecipeBuilder builder)
        {
            _calculator      = calculator;
            _contrastAnalyzer = contrastAnalyzer;
            _builder         = builder;
        }

        public ColorMixResult Mix(ColorMixRequest request)
        {
            RgbColor first   = _builder.BuildFirst(request);
            RgbColor second  = _builder.BuildSecond(request);
            RgbColor blended = _calculator.Blend(first, second, request.Mode);
            string hex        = blended.ToHex();
            string brightness = _contrastAnalyzer.DescribeBrightness(blended);
            return new ColorMixResult
            {
                Red     = blended.Red,
                Green   = blended.Green,
                Blue    = blended.Blue,
                Hex     = hex,
                Summary = brightness,
                Mode    = request.Mode
            };
        }

        public RgbColor CreateFirstColor(ColorMixRequest request)  => _builder.BuildFirst(request);
        public RgbColor CreateSecondColor(ColorMixRequest request) => _builder.BuildSecond(request);
    }
}
