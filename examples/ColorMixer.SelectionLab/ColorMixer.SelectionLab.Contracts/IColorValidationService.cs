using System.Collections.Generic;

namespace ColorMixer.SelectionLab.Contracts
{
    public interface IColorValidationService
    {
        IReadOnlyList<ValidationIssue> Validate(ColorMixRequest request);
    }
}
