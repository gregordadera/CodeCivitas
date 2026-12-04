using System.Collections.Generic;

namespace ColorMixer.SelectionLab.Contracts
{
    public interface IColorHistoryService
    {
        void Record(ColorMixResult result);
        IReadOnlyList<ColorMixResult> GetHistory();
    }
}
