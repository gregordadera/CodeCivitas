using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Application.UseCases
{
    public class SavePresetUseCase
    {
        private readonly IColorPresetRepository _repository;

        public SavePresetUseCase(IColorPresetRepository repository)
        {
            _repository = repository;
        }

        public void Execute(ColorPreset preset)
            => _repository.Save(preset);
    }
}
