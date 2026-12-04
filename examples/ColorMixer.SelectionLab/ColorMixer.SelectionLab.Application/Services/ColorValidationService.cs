using System.Collections.Generic;
using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Application.Services
{
    public class ColorValidationService : IColorValidationService
    {
        public IReadOnlyList<ValidationIssue> Validate(ColorMixRequest request)
        {
            var issues = new List<ValidationIssue>();
            ValidateChannel("RedA",   request.RedA,   issues);
            ValidateChannel("GreenA", request.GreenA, issues);
            ValidateChannel("BlueA",  request.BlueA,  issues);
            ValidateChannel("RedB",   request.RedB,   issues);
            ValidateChannel("GreenB", request.GreenB, issues);
            ValidateChannel("BlueB",  request.BlueB,  issues);
            ValidatePresetName(request, issues);
            return issues;
        }

        public void ValidateChannel(string name, int value, List<ValidationIssue> issues)
        {
            if (value < 0 || value > 255)
            {
                issues.Add(new ValidationIssue
                {
                    Code     = "InvalidChannelValue",
                    Message  = $"{name} ({value}) is out of range (0-255).",
                    Severity = "Error"
                });
            }
        }

        public void ValidatePresetName(ColorMixRequest request, List<ValidationIssue> issues)
        {
            if (request.PresetName != null && string.IsNullOrWhiteSpace(request.PresetName))
            {
                issues.Add(new ValidationIssue
                {
                    Code     = "InvalidPresetName",
                    Message  = "PresetName must not be whitespace.",
                    Severity = "Warning"
                });
            }
        }
    }
}
