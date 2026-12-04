namespace ColorMixer.SelectionLab.Contracts
{
    public interface IColorMixerService
    {
        ColorMixResult Mix(ColorMixRequest request);
    }
}
