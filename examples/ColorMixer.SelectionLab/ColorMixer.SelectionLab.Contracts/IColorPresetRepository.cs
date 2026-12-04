using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;

namespace ColorMixer.SelectionLab.Contracts
{
    /// <summary>
    /// Persistence contract for color presets. Allows both synchronous
    /// and asynchronous access, because real implementations are either
    /// in-memory (sync) or backed by a file or database (async).
    /// </summary>
    public interface IColorPresetRepository
    {
        ColorPreset? GetByName(string name);
        IReadOnlyList<ColorPreset> GetAll();
        void Save(ColorPreset preset);

        /// <summary>
        /// Async variant of <see cref="GetByName"/>. Async API for
        /// IO-backed implementations; in-memory repositories complete at once.
        /// </summary>
        Task<ColorPreset?> GetByNameAsync(string name, CancellationToken cancellationToken = default);

        /// <summary>
        /// Async variant of <see cref="Save"/>.
        /// </summary>
        Task SaveAsync(ColorPreset preset, CancellationToken cancellationToken = default);
    }
}
