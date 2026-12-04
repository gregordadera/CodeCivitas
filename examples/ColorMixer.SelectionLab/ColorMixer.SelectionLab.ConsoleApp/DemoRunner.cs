using System;
using ColorMixer.SelectionLab.Contracts;
using ColorMixer.SelectionLab.Application.UseCases;

namespace ColorMixer.SelectionLab.ConsoleApp
{
    public class DemoRunner
    {
        private readonly MixColorUseCase      _mixUseCase;
        private readonly LoadPresetUseCase    _loadUseCase;
        private readonly SavePresetUseCase    _saveUseCase;
        private readonly IColorHistoryService _historyService;

        public DemoRunner(
            MixColorUseCase      mixUseCase,
            LoadPresetUseCase    loadUseCase,
            SavePresetUseCase    saveUseCase,
            IColorHistoryService historyService)
        {
            _mixUseCase     = mixUseCase;
            _loadUseCase    = loadUseCase;
            _saveUseCase    = saveUseCase;
            _historyService = historyService;
        }

        public void RunAll()
        {
            RunSimpleMix();
            RunPresetMix();
            RunHistoryScenario();
            RunValidationFailureScenario();
        }

        public void RunSimpleMix()
        {
            Console.WriteLine("=== Simple Mix Scenario ===");
            var request = new ColorMixRequest
            {
                RedA   = 100, GreenA = 150, BlueA = 200,
                RedB   = 50,  GreenB = 50,  BlueB = 50,
                Mode   = MixMode.Additive
            };
            Console.WriteLine(_mixUseCase.Execute(request));
            Console.WriteLine();
        }

        public void RunPresetMix()
        {
            Console.WriteLine("=== Preset Mix Scenario ===");
            var preset = _loadUseCase.Execute("PurpleMix");
            if (preset != null)
            {
                var request = _loadUseCase.CreateRequest(preset);
                var output  = _mixUseCase.Execute(request);
                Console.WriteLine($"Loaded preset '{preset.Name}': {output}");
            }
            else
            {
                Console.WriteLine("Preset not found.");
            }
            Console.WriteLine();
        }

        public void RunHistoryScenario()
        {
            Console.WriteLine("=== History Scenario ===");
            var request = new ColorMixRequest
            {
                RedA   = 0,   GreenA = 0,   BlueA = 255,
                RedB   = 255, GreenB = 255, BlueB = 0,
                Mode   = MixMode.Average
            };
            _mixUseCase.Execute(request);
            var history = _historyService.GetHistory();
            Console.WriteLine($"History contains {history.Count} entries:");
            foreach (var result in history)
                Console.WriteLine($"  - Hex: {result.Hex}, Summary: {result.Summary}");
            Console.WriteLine();
        }

        public void RunValidationFailureScenario()
        {
            Console.WriteLine("=== Validation Failure Scenario ===");
            var badRequest = new ColorMixRequest
            {
                RedA   = -10, GreenA = 100, BlueA = 100,
                RedB   = 300, GreenB = 0,   BlueB = 0,
                Mode   = MixMode.Multiply
            };
            Console.WriteLine(_mixUseCase.Execute(badRequest));
            Console.WriteLine();
        }
    }
}
