using System.Collections.Generic;
using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Infrastructure
{
    public class MemoryColorHistoryService : IColorHistoryService
    {
        private readonly List<ColorMixResult> _history = new();

        public void Record(ColorMixResult result)
            => _history.Add(result);

        public IReadOnlyList<ColorMixResult> GetHistory()
            => _history.AsReadOnly();
    }
}
