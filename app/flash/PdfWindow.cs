using System;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Automation;
using Windows.Data.Pdf;

namespace LabWeaveFlash
{
    internal static class PdfWindow
    {
        internal static int? PageNumber(string value)
        {
            value = (value ?? "").Trim();
            if (value.Length == 0 || value.Length > 10) return null;
            foreach (char c in value) if (c < '0' || c > '9') return null;
            int number;
            if (Int32.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out number) && number > 0)
                return number;
            return null;
        }

        // The Chromium PDF toolbar may be drawn with no accessible page field. Only
        // trust an unambiguous "current / total" whose total agrees with this file.
        internal static int? ToolbarPage(string text, uint count)
        {
            if (count == 0 || count > Int32.MaxValue) return null;
            if (count == 1) return 1;
            int? result = null;
            foreach (Match pair in Regex.Matches(text ?? "",
                @"(?<![0-9/.：:])(?:第[ ]*)?([0-9]{1,7})[ \t]*页?[ \t]*(?:[/／]|共|of)[ \t]*([0-9]{1,7})[ \t]*页?(?![0-9/.：:])",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
            {
                int? current = PageNumber(pair.Groups[1].Value);
                if (PageNumber(pair.Groups[2].Value) != count) continue;
                if (!current.HasValue || current > count || (result.HasValue && result != current)) return null;
                result = current;
            }
            return result;
        }

        internal static int? ReadToolbar(string file, byte[] strip)
        {
            if (strip == null) return null;
            var read = Task.Run(async delegate {
                using (var input = new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite | FileShare.Delete))
                {
                    if (input.Length > 128 * 1024 * 1024) return "";
                    using (var stream = input.AsRandomAccessStream())
                    {
                        var document = await PdfDocument.LoadFromStreamAsync(stream);
                        var count = document.PageCount;
                        return ToolbarPage(count == 1 ? "" : FlashOcr.Read(strip),count).ToString();
                    }
                }
            });
            return PageNumber(WindowSource.Finish(read,1200));
        }

        internal static byte[] Toolbar(Bitmap desktop, Rectangle screen, Rectangle window, float scale)
        {
            int width = Math.Min(window.Width,(int)(600 * scale));
            var area = Rectangle.Intersect(screen,new Rectangle(window.Left + (window.Width - width)/2,
                window.Top + (int)(62 * scale),width,(int)(124 * scale)));
            if (area.Width < 100 || area.Height < 20) return null;
            area.Offset(-screen.Left,-screen.Top);
            using (var crop = desktop.Clone(area,System.Drawing.Imaging.PixelFormat.Format32bppRgb))
            using (var png = new MemoryStream())
            {
                crop.Save(png,System.Drawing.Imaging.ImageFormat.Png);
                return png.ToArray();
            }
        }

        // A fragment records the initial navigation target. It does not track subsequent scrolling.
        static int? FragmentPage(string fragment)
        {
            int? page = null;
            foreach (string part in fragment.Split('&'))
            {
                if (!part.StartsWith("page=", StringComparison.OrdinalIgnoreCase)) continue;
                if (page.HasValue) return null;
                page = PageNumber(Uri.UnescapeDataString(part.Substring(5)));
                if (!page.HasValue) return null;
            }
            return page;
        }

        static string Verified(string path)
        {
            try { return FlashStorage.VerifiedPdfPath(path); }
            catch (FormatException) { return ""; }
            catch (ArgumentException) { return ""; }
            catch (InvalidDataException) { return ""; }
            catch (IOException) { return ""; }
            catch (UnauthorizedAccessException) { return ""; }
            catch (NotSupportedException) { return ""; }
            catch (System.Security.SecurityException) { return ""; }
        }

        internal static string PathFromAddress(string raw, string windowTitle, out int? fragmentPage)
        {
            fragmentPage = null;
            if (String.IsNullOrWhiteSpace(raw) || raw.Length > 8192 || raw.IndexOfAny(new[] { '\0', '\r', '\n', '\t' }) >= 0)
                return "";
            string address = raw.Trim();
            bool fileUri = address.StartsWith("file:", StringComparison.OrdinalIgnoreCase);
            if (fileUri)
            {
                // Never give an authority, UNC share or device namespace to filesystem APIs.
                if (address.StartsWith("file:///", StringComparison.OrdinalIgnoreCase)) address = address.Substring(8);
                else if (address.StartsWith("file:/", StringComparison.OrdinalIgnoreCase)) address = address.Substring(6);
                else return "";
            }
            if (!Regex.IsMatch(address, @"^[a-zA-Z]:[\\/]")) return "";

            int hash = address.IndexOf('#');
            // A drive path, unlike a file URI, can have an unescaped '#' in a directory or filename.
            if (!fileUri && hash >= 0)
            {
                int marker = address.IndexOf(".pdf#", StringComparison.OrdinalIgnoreCase);
                if (marker >= 0) hash = marker + 4;
                else if (address.IndexOf('?') < 0) hash = -1;
            }
            string fragment = hash < 0 ? "" : address.Substring(hash + 1);
            if (hash >= 0) address = address.Substring(0, hash);
            int query = address.IndexOf('?');
            if (query >= 0) address = address.Substring(0, query);

            // Decode once, before checking for traversal, alternate streams and device aliases.
            // '+' is a literal filename character, never an encoded space in a path.
            string decoded = Uri.UnescapeDataString(address);
            string path = Verified(decoded);
            if (!fileUri && decoded != address)
            {
                string literal = Verified(address);
                if (path.Length != 0 && literal.Length != 0 && !path.Equals(literal, StringComparison.OrdinalIgnoreCase))
                    return "";
                if (path.Length == 0) path = literal;
            }
            if (path.Length == 0) return "";

            // Edge may display the document metadata title. Only reject an explicit contradictory filename.
            var title = Regex.Match((windowTitle ?? "").Trim(), @"^(.+?\.pdf)(?:$| - | 和其他| and \d+ more )",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
            if (title.Success)
            {
                string label = title.Groups[1].Value;
                label = label.Substring(Math.Max(label.LastIndexOf('/'), label.LastIndexOf('\\')) + 1);
                string name = Path.GetFileName(path);
                if (!name.Equals(label, StringComparison.OrdinalIgnoreCase) &&
                    !name.Equals(Uri.UnescapeDataString(label), StringComparison.OrdinalIgnoreCase)) return "";
            }
            fragmentPage = FragmentPage(fragment);
            return path;
        }

        static AutomationElementCollection VisibleInputs(AutomationElement browser)
        {
            return browser.FindAll(TreeScope.Descendants, new AndCondition(
                new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Spinner)),
                new PropertyCondition(AutomationElement.IsOffscreenProperty, false),
                new PropertyCondition(AutomationElement.IsEnabledProperty, true),
                new PropertyCondition(AutomationElement.IsPasswordProperty, false)));
        }

        internal static bool IsPageField(string name, string id)
        {
            const RegexOptions options = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
            return Regex.IsMatch((name ?? "").Trim(),
                @"^(?:页码|当前页码|输入页码|页码输入框|转到页(?:面)?|页面编号|(?:current )?page number(?: input)?|go to page|enter page number)[:：]?$", options)
                || Regex.IsMatch(id ?? "", @"^(?:pdf[-_]?)?(?:current[-_]?)?page[-_]?(?:num(?:ber)?|selector)(?:[-_]?(?:input|box|field))?$", options);
        }

        static bool InToolbar(AutomationElement field)
        {
            for (int i = 0; i < 12; ++i)
            {
                field = TreeWalker.RawViewWalker.GetParent(field);
                if (field == null) return false;
                var type = field.Current.ControlType;
                if (type == ControlType.Document || type == ControlType.Window) return false;
                if (type == ControlType.ToolBar || Regex.IsMatch(field.Current.AutomationId ?? "",
                    @"^(?:(?:pdf|viewer|main|top)[-_]?)?toolbar$|^page[-_]?selector$",
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)) return true;
            }
            return false;
        }

        static int? ReadPage(AutomationElement field)
        {
            object pattern;
            if (field.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
                return PageNumber(((ValuePattern)pattern).Current.Value);
            if (field.TryGetCurrentPattern(RangeValuePattern.Pattern, out pattern))
            {
                var range = ((RangeValuePattern)pattern).Current;
                double v = range.Value;
                if (v > 0 && v <= Int32.MaxValue && v == Math.Truncate(v) && v >= range.Minimum && v <= range.Maximum)
                    return (int)v;
            }
            if (field.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                return PageNumber(((TextPattern)pattern).DocumentRange.GetText(12));
            return null;
        }

        // Called only after validating a local PDF in the active browser's own address bar.
        internal static int? Page(AutomationElement browser)
        {
            if (browser == null) return null;
            try
            {
                int? result = null;
                var bounds = browser.Current.BoundingRectangle;
                foreach (AutomationElement field in VisibleInputs(browser))
                {
                    if (!IsPageField(field.Current.Name, field.Current.AutomationId)) continue;
                    var rect = field.Current.BoundingRectangle;
                    if (rect.IsEmpty || rect.Width <= 0 || rect.Height <= 0 || !rect.IntersectsWith(bounds) ||
                        !InToolbar(field)) continue;
                    // A focused field can contain a page the user has not confirmed yet.
                    if (field.Current.HasKeyboardFocus) return null;
                    int? page = ReadPage(field);
                    if (!page.HasValue || (result.HasValue && result != page)) return null;
                    result = page;
                }
                return result;
            }
            catch (ElementNotAvailableException) { return null; }
            catch (InvalidOperationException) { return null; }
            catch (System.Runtime.InteropServices.COMException) { return null; }
        }

    }
}
