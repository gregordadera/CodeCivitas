using System.Collections.Generic;
using System.Linq;
using ColorMixer.SelectionLab.Contracts;
using ColorMixer.SelectionLab.Application.Services;

namespace ColorMixer.SelectionLab.Application.UseCases
{
    public class MixColorUseCase
    {
        private readonly IColorValidationService _validationService;
        private readonly IColorMixerService      _mixerService;
        private readonly IColorHistoryService    _historyService;
        private readonly ColorResultFormatter    _formatter;

        public MixColorUseCase(
            IColorValidationService validationService,
            IColorMixerService      mixerService,
            IColorHistoryService    historyService,
            ColorResultFormatter    formatter)
        {
            _validationService = validationService;
            _mixerService      = mixerService;
            _historyService    = historyService;
            _formatter         = formatter;
        }

        public string Execute(ColorMixRequest request)
        {
            var issues = Validate(request);
            if (issues.Count > 0)
                return $"Validation failed: {string.Join("; ", issues.Select(i => i.Message))}";

            var result = Mix(request);
            RecordHistory(result);
            return FormatResult(result);
        }

        public IReadOnlyList<ValidationIssue> Validate(ColorMixRequest request)
            => _validationService.Validate(request);

        public ColorMixResult Mix(ColorMixRequest request)
            => _mixerService.Mix(request);

        public void RecordHistory(ColorMixResult result)
            => _historyService.Record(result);

        public string FormatResult(ColorMixResult result)
            => _formatter.Format(result);
    }
}
