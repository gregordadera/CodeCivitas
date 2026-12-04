namespace ColorMixer.SelectionLab.Contracts
{
    public class ColorMixResult
    {
        public int Red { get; set; }
        public int Green { get; set; }
        public int Blue { get; set; }
        public string Hex { get; set; } = string.Empty;
        public string Summary { get; set; } = string.Empty;
        public MixMode Mode { get; set; }
    }
}
