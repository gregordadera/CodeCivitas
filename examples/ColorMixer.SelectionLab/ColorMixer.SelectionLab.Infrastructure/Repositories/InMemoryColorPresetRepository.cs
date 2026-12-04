using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using ColorMixer.SelectionLab.Contracts;

namespace ColorMixer.SelectionLab.Infrastructure
{
    public class InMemoryColorPresetRepository : IColorPresetRepository
    {
        private readonly List<ColorPreset> _presets = new();

        public InMemoryColorPresetRepository()
        {
            SeedDefaults();
        }

        public ColorPreset? GetByName(string name)
            => _presets.Find(p => p.Name.Equals(name, StringComparison.OrdinalIgnoreCase));

        public IReadOnlyList<ColorPreset> GetAll()
            => _presets.AsReadOnly();

        public void Save(ColorPreset preset)
        {
            var existing = _presets.Find(p => p.Name.Equals(preset.Name, StringComparison.OrdinalIgnoreCase));
            if (existing != null)
            {
                existing.RedA   = preset.RedA;
                existing.GreenA = preset.GreenA;
                existing.BlueA  = preset.BlueA;
                existing.RedB   = preset.RedB;
                existing.GreenB = preset.GreenB;
                existing.BlueB  = preset.BlueB;
                existing.Mode   = preset.Mode;
            }
            else
            {
                _presets.Add(preset);
            }
        }

        public async Task<ColorPreset?> GetByNameAsync(string name, CancellationToken cancellationToken = default)
        {
            // The in-memory lookup is synchronous, but we keep to the async API
            // so that callers can await consistently. Yield forces a real
            // async path (instead of a synchronous fast path), so the
            // compiler-generated state machine is actually used.
            await Task.Yield();
            cancellationToken.ThrowIfCancellationRequested();
            return GetByName(name);
        }

        public Task SaveAsync(ColorPreset preset, CancellationToken cancellationToken = default)
        {
            cancellationToken.ThrowIfCancellationRequested();
            Save(preset);
            return Task.CompletedTask;
        }

        private void SeedDefaults()
        {
            _presets.Add(new ColorPreset
            {
                Name   = "PurpleMix",
                RedA   = 255, GreenA = 0,   BlueA = 0,
                RedB   = 0,   GreenB = 0,   BlueB = 255,
                Mode   = MixMode.Additive
            });
            _presets.Add(new ColorPreset
            {
                Name   = "GrayAverage",
                RedA   = 100, GreenA = 100, BlueA = 100,
                RedB   = 50,  GreenB = 50,  BlueB = 50,
                Mode   = MixMode.Average
            });
        }
    }
}
