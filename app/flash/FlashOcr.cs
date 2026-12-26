using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;

namespace LabWeaveFlash
{
    internal static class FlashOcr
    {
        internal static string Read(byte[] image)
        {
            return Task.Run(async () => {
                var engine = OcrEngine.TryCreateFromUserProfileLanguages();
                if (engine == null) throw new InvalidOperationException("Windows 未安装可用的文字识别语言。");
                using (var input = new MemoryStream(image))
                using (var stream = input.AsRandomAccessStream())
                {
                    var decoder = await BitmapDecoder.CreateAsync(stream);
                    if ((long)decoder.PixelWidth * decoder.PixelHeight > 25000000)
                        throw new InvalidDataException("Image too large");
                    uint side = Math.Max(decoder.PixelWidth, decoder.PixelHeight);
                    var transform = new BitmapTransform();
                    if (side > OcrEngine.MaxImageDimension)
                    {
                        transform.ScaledWidth = Math.Max(1U, decoder.PixelWidth * OcrEngine.MaxImageDimension / side);
                        transform.ScaledHeight = Math.Max(1U, decoder.PixelHeight * OcrEngine.MaxImageDimension / side);
                    }
                    using (var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8,
                        BitmapAlphaMode.Premultiplied, transform, ExifOrientationMode.RespectExifOrientation,
                        ColorManagementMode.DoNotColorManage))
                    {
                        var result = await engine.RecognizeAsync(bitmap);
                        string text = String.Join("\n", result.Lines.Select(line => line.Text)).Trim();
                        text = Regex.Replace(text, @"(?<=[\u3400-\u9fff])[ \t]+(?=[\u3400-\u9fff])", "");
                        if (text.Length <= 16000) return text;
                        return text.Substring(0, char.IsHighSurrogate(text[15999]) ? 15999 : 16000);
                    }
                }
            }).GetAwaiter().GetResult();
        }
    }
}
