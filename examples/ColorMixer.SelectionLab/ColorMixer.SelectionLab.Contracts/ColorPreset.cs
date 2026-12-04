namespace ColorMixer.SelectionLab.Contracts
{
    public class ColorPreset
    {
        public string Name { get; set; } = string.Empty;
        public int RedA { get; set; }
        public int GreenA { get; set; }
        public int BlueA { get; set; }
        public int RedB { get; set; }
        public int GreenB { get; set; }
        public int BlueB { get; set; }
        public MixMode Mode { get; set; }
    }
}
