using ColorMixer.SelectionLab.Application.Services;
using ColorMixer.SelectionLab.Application.UseCases;
using ColorMixer.SelectionLab.Core.Helpers;
using ColorMixer.SelectionLab.Core.Services;
using ColorMixer.SelectionLab.Infrastructure;

namespace ColorMixer.SelectionLab.ConsoleApp
{
    public class DemoCompositionRoot
    {
        public DemoRunner BuildRunner()
        {
            // Core services
            var calculator      = new ColorBlendCalculator();
            var contrastAnalyzer = new ColorContrastAnalyzer();
            var recipeBuilder   = new ColorRecipeBuilder();

            // Application services
            var mixerService      = new ColorMixerService(calculator, contrastAnalyzer, recipeBuilder);
            var validationService = new ColorValidationService();
            var historyService    = new MemoryColorHistoryService();
            var resultFormatter   = new ColorResultFormatter();

            // Use cases
            var mixUseCase  = new MixColorUseCase(validationService, mixerService, historyService, resultFormatter);
            var presetRepo  = new InMemoryColorPresetRepository();
            var loadUseCase = new LoadPresetUseCase(presetRepo);
            var saveUseCase = new SavePresetUseCase(presetRepo);

            return new DemoRunner(mixUseCase, loadUseCase, saveUseCase, historyService);
        }
    }
}
