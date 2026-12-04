namespace ColorMixer.SelectionLab.Core.Models
{
    public class RgbColor
    {
        public int Red { get; set; }
        public int Green { get; set; }
        public int Blue { get; set; }

        public string ToHex()
        {
            return $"#{Red:X2}{Green:X2}{Blue:X2}";
        }
    }
}
