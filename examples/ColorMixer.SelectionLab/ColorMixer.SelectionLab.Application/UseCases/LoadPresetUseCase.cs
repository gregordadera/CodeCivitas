using System.Threading;
using System.Threading.Tasks;
using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Application.UseCases
{
    public class LoadPresetUseCase
    {
        private readonly IColorPresetRepository _repository;

        public LoadPresetUseCase(IColorPresetRepository repository)
        {
            _repository = repository;
        }

        public ColorPreset? Execute(string name)
            => _repository.GetByName(name);

        /// <summary>
        /// Asynchronous variant of <see cref="Execute"/>. Delegates to
        /// <see cref="IColorPresetRepository.GetByNameAsync"/>, so that
        /// IO-backed repositories can use a real async path.
        /// </summary>
        public async Task<ColorPreset?> ExecuteAsync(string name, CancellationToken cancellationToken = default)
            => await _repository.GetByNameAsync(name, cancellationToken).ConfigureAwait(false);

        public ColorMixRequest CreateRequest(ColorPreset preset)
        {
            return new ColorMixRequest
            {
                RedA       = preset.RedA,
                GreenA     = preset.GreenA,
                BlueA      = preset.BlueA,
                RedB       = preset.RedB,
                GreenB     = preset.GreenB,
                BlueB      = preset.BlueB,
                Mode       = preset.Mode,
                PresetName = preset.Name
            };
        }
    }
}
