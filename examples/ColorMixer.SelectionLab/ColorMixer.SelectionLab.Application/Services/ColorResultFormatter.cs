using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Application.Services
{
    public class ColorResultFormatter
    {
        public string BuildSummary(ColorMixResult result, string brightnessDescription)
        {
            return $"Mode: {result.Mode}, Brightness: {brightnessDescription}";
        }

        public string Format(ColorMixResult result)
        {
            string summary = BuildSummary(result, result.Summary);
            return $"Hex: {result.Hex}, RGB: ({result.Red},{result.Green},{result.Blue}), {summary}";
        }
    }
}
