using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Automation;
using System.Web;

namespace LabWeaveFlash
{
    internal sealed class WindowSource
    {
        [StructLayout(LayoutKind.Sequential)]
        struct Bounds { public int Left, Top, Right, Bottom; }
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
        [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Bounds bounds);
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int id);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetWindowText(IntPtr hwnd, StringBuilder title, int max);

        private IntPtr handle;
        private int process;
        private Rectangle bounds;
        private string title, application;
        private Task<string> address;
        private byte[] toolbar;
        private bool player;
        private static readonly int Self = CurrentId();
        private static int CurrentId() { using (var p = Process.GetCurrentProcess()) return p.Id; }
        private static int ProcessId(IntPtr hwnd)
        {
            int id;
            return GetWindowThreadProcessId(hwnd, out id) == 0 ? 0 : id;
        }

        private static string WindowTitle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return "";
            StringBuilder text = new StringBuilder(1024);
            GetWindowText(hwnd, text, text.Capacity);
            return text.ToString().Trim();
        }

        private static string ApplicationName(int id)
        {
            if (id <= 0 || id == Self) return "";
            try { using (Process app = Process.GetProcessById(id)) return app.ProcessName; }
            catch (ArgumentException) { return ""; }
            catch (InvalidOperationException) { return ""; }
            catch (System.ComponentModel.Win32Exception) { return ""; }
        }

        #if FLASH_UI_TESTS
        internal static bool CheckActivePlayer(IntPtr target, out string url)
        {
            url = "";
            if (target == IntPtr.Zero || GetForegroundWindow() != target) return false;
            var source = BeforeSelection();
            if (source.handle != target || source.bounds.IsEmpty) return false;
            string label;
            source.Resolve(source.bounds, out label, out url);
            return true;
        }
        #endif

        public static WindowSource BeforeSelection()
        {
            var source = new WindowSource();
            source.handle = GetForegroundWindow();
            source.process = ProcessId(source.handle);
            source.application = ApplicationName(source.process);
            source.title = WindowTitle(source.handle);
            Bounds rect;
            if (GetWindowRect(source.handle, out rect))
                source.bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
            string app = source.application.ToLowerInvariant();
            // The player log is only checked after the user completes a selection.
            source.player = app == "哔哩哔哩" || app == "bilibili";
            if (IsBrowser(app)) source.address = Task.Run(() => Query(source.handle,source.process,source.title));
            return source;
        }

        static bool IsBrowser(string app)
        {
            return app == "chrome" || app == "msedge" || app == "firefox" || app == "brave" ||
                app == "vivaldi" || app == "opera";
        }

        internal void KeepPdfToolbar(Bitmap desktop, Rectangle screen)
        {
            if (address == null || bounds.IsEmpty || title.IndexOf(".pdf",StringComparison.OrdinalIgnoreCase) < 0) return;
            try
            {
                var center = new Point(bounds.Left + bounds.Width/2, bounds.Top + 90);
                toolbar = PdfWindow.Toolbar(desktop,screen,bounds,SaveCard.ScaleAt(center));
            }
            catch (Exception ex) { Trace.TraceInformation("Toolbar crop: " + ex.GetType().Name); }
        }

        internal int? PageFromToolbar(string path)
        {
            var strip = toolbar;
            toolbar = null;
            return PdfWindow.ReadToolbar(path,strip);
        }

        // UI Automation sometimes blocks inside a native provider indefinitely. A bounded,
        // per-capture worker leaves subsequent captures independent of that provider.
        internal static string Query(IntPtr hwnd, int pid, string expectedTitle)
        {
            if (ProcessId(hwnd) != pid || WindowTitle(hwnd) != expectedTitle) return "";
            var info = new ProcessStartInfo(System.Windows.Forms.Application.ExecutablePath,
                "--source-window " + hwnd.ToInt64() + " " + pid) {
                UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true,
                StandardOutputEncoding = Encoding.UTF8
            };
            using (var worker = Process.Start(info))
            {
                var output = worker.StandardOutput.ReadToEndAsync();
                if (!worker.WaitForExit(5700))
                {
                    try { worker.Kill(); } catch (InvalidOperationException) { }
                    return "";
                }
                if (worker.ExitCode != 0 || !output.Wait(200) || ProcessId(hwnd) != pid ||
                    WindowTitle(hwnd) != expectedTitle) return "";
                return output.Result.Trim();
            }
        }

        internal static bool Worker(string[] args)
        {
            if (args.Length == 0 || args[0] != "--source-window") return false;
            try
            {
                long number;
                int pid;
                if (args.Length != 3 || !Int64.TryParse(args[1],out number) || !Int32.TryParse(args[2],out pid) || pid <= 0)
                    return true;
                var hwnd = new IntPtr(number);
                if (ProcessId(hwnd) != pid) return true;
                string title = WindowTitle(hwnd), app = ApplicationName(pid).ToLowerInvariant();
                var task = Task.Run(delegate {
                    if (app == "哔哩哔哩" || app == "bilibili") return ReadPlayer(hwnd,title);
                    return IsBrowser(app) ? AddressBar(hwnd) : "";
                });
                string result = Finish(task,5200);
                if (result.Length > 0 && WindowTitle(hwnd) == title && ProcessId(hwnd) == pid)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(result);
                    using (var output = Console.OpenStandardOutput()) output.Write(bytes,0,bytes.Length);
                }
            }
            catch (Exception e) { Trace.TraceInformation("Source worker: " + e.GetType().Name); }
            return true;
        }

        internal static bool Matches(IntPtr expected, IntPtr actual, bool overlay, Rectangle original, Point point)
        {
            // A just-dismissed selection overlay or the new note can still own the hit test.
            // Never substitute a different window, even a second window of the same browser.
            return expected != IntPtr.Zero && (original.IsEmpty || original.Contains(point)) &&
                (expected == actual || (overlay && !original.IsEmpty));
        }

        internal static string Finish(Task<string> pending, int timeout)
        {
            if (pending == null) return "";
            try { return pending.Wait(timeout) ? pending.Result : ""; }
            catch (AggregateException e)
            {
                Trace.TraceInformation("Address lookup failed: " + e.GetBaseException().GetType().Name);
                return "";
            }
        }

        public void Resolve(Rectangle selection, out string label, out string url)
        {
            label = url = "";
            Point point = new Point(selection.Left + selection.Width / 2, selection.Top + selection.Height / 2);
            IntPtr actual = GetAncestor(WindowFromPoint(point), 2);
            int actualId = ProcessId(actual);
            // Windows can put a DWM-owned placeholder over a hung player. Only accept
            // the exact same title, rectangle and hung owner, never an unrelated window.
            bool placeholder = player && actual != handle && actualId != Self && IsHungAppWindow(handle) &&
                ApplicationName(actualId).Equals("dwm",StringComparison.OrdinalIgnoreCase) &&
                (WindowTitle(actual) == title + " (未响应)" || WindowTitle(actual) == title + " (Not Responding)");
            if (!Matches(handle, actual, actualId == Self || placeholder, bounds, point) ||
                process <= 0 || ProcessId(handle) != process || WindowTitle(handle) != title)
            {
                label = ApplicationName(actualId);
                return;
            }
            label = title.Length == 0 ? application : title;
            // Called by the save worker. A quick selection often finishes before the browser exposes its UIA tree.
            if (player) address = Task.Run(() => Query(handle,process,title));
            url = Finish(address, 6000);
            if (url.Length != 0 && (ProcessId(handle) != process || WindowTitle(handle) != title)) url = "";
            if (url.Length == 0 && application.Length != 0 && label.IndexOf(application, StringComparison.OrdinalIgnoreCase) < 0)
                label += " · " + application;
        }

        private static readonly string[] Names = {
            "地址和搜索栏", "地址栏和搜索栏", "地址栏和搜索框", "地址栏", "地址与搜索栏", "搜索或输入网址",
            "搜索或输入地址", "搜索或输入 Web 地址", "搜索，或输入网址", "搜索或输入 URL",
            "網址列", "網址和搜尋列", "網址列和搜尋列", "搜尋或輸入網址",
            "Address and search bar", "Address and search field", "Address bar", "Search or enter address",
            "Search or enter web address", "Search or enter a web address", "Search or type a URL"
        };
        private static readonly string[] Ids = { "urlbar-input", "addressEditBox", "omnibox", "urlbar" };

        private static string VideoTitle(string text)
        {
            string title = Regex.Replace(text ?? "", @"\s+", " ").Trim();
            return Regex.Replace(title, @"(?:\s*[-_·|—]\s*(?:哔哩哔哩|bilibili))+$", "",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant).Trim();
        }

        internal static string VideoAddress(string windowTitle, string documentTitle, string value)
        {
            string title = VideoTitle(windowTitle);
            if (title.Length == 0 || title == "哔哩哔哩" || title.Equals("bilibili", StringComparison.OrdinalIgnoreCase) ||
                title != VideoTitle(documentTitle)) return "";
            Uri player;
            if (Uri.TryCreate(value, UriKind.Absolute, out player) && player.Host == "bilipc.bilibili.com")
                return PlayerLink(player);
            string url = Normalize(value);
            Uri uri;
            if (!Uri.TryCreate(url, UriKind.Absolute, out uri) || !uri.IsDefaultPort ||
                (uri.Host != "www.bilibili.com" && uri.Host != "bilibili.com" && uri.Host != "m.bilibili.com") ||
                !Regex.IsMatch(uri.AbsolutePath, @"^/video/(?:BV[0-9a-zA-Z]{10}|av[0-9]+)/?$")) return "";
            return url;
        }

        // The Windows client exposes a player document rather than a public watch URL.
        // Never keep its internal identifiers, recommendations or tracking fields.
        internal static string PlayerLink(Uri player)
        {
            if (player.Host != "bilipc.bilibili.com" || player.Scheme != "https" || !player.IsDefaultPort || player.UserInfo.Length != 0 ||
                player.AbsolutePath != "/player.html") return "";
            var query = HttpUtility.ParseQueryString(player.Query);
            if (query["type"] != "ugc") return "";
            string id = query["bvid"];
            if (String.IsNullOrEmpty(id))
            {
                string aid = query["aid"] ?? "";
                if (!Regex.IsMatch(aid, @"\A[1-9][0-9]{0,17}\z")) return "";
                id = "av" + aid;
            }
            else if (!Regex.IsMatch(id, @"\ABV[A-Za-z0-9]{10}\z")) return "";
            string part = query["page"];
            if (part != null && !Regex.IsMatch(part, @"\A[1-9][0-9]{0,5}\z")) return "";
            return "https://www.bilibili.com/video/" + id + "/" + (part == null || part == "1" ? "" : "?p=" + part);
        }

        internal static string ReadPlayer(IntPtr handle, string title)
        {
            int pid = ProcessId(handle);
            if (pid <= 0 || WindowTitle(handle) != title) return "";
            // Prefer the local document (it also has the selected part). A native UIA
            // provider may hang, so don't let it block the independent BV check.
            Task<string> local = IsHungAppWindow(handle) ? null : Task.Run(() => LocalPlayer(handle,title));
            string url = Finish(local,650);
            if (url.Length == 0)
            {
                string verified = BiliPlayer.Lookup(pid,title);
                url = Finish(local, verified.Length > 0 ? 0 : 750);
                if (url.Length == 0) url = verified;
            }
            return WindowTitle(handle) == title && ProcessId(handle) == pid ? url : "";
        }

        static string LocalPlayer(IntPtr handle, string title)
        {
            // Electron may initially expose only the window, then publish the player document.
            var elapsed = Stopwatch.StartNew();
            foreach (int delay in new[] { 0, 80, 180, 300 })
            {
                if (elapsed.ElapsedMilliseconds + delay >= 1200) break;
                if (delay > 0) Thread.Sleep(delay);
                if (WindowTitle(handle) != title) return "";
                try
                {
                    string url = BiliDocument(handle,title);
                    if (url.Length > 0) return WindowTitle(handle) == title ? url : "";
                }
                catch (ElementNotAvailableException) { Trace.TraceInformation("Player document replaced"); }
            }
            return "";
        }

        [DllImport("user32.dll")] static extern bool IsHungAppWindow(IntPtr hwnd);

        private static string BiliDocument(IntPtr handle, string title)
        {
            var window = AutomationElement.FromHandle(handle);
            if (window == null) return "";
            // Only the visible top-level document's own location, never links, text or recommended videos under it.
            var document = window.FindFirst(TreeScope.Descendants, new AndCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                new PropertyCondition(AutomationElement.IsOffscreenProperty, false)));
            if (document == null || !OutsideDocument(document, window)) return "";
            object pattern;
            if (!document.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)) return "";
            return VideoAddress(title, document.Current.Name, ((ValuePattern)pattern).Current.Value);
        }

        private static bool OutsideDocument(AutomationElement cursor, AutomationElement window)
        {
            for (int depth = 0; depth < 32; depth++)
            {
                cursor = TreeWalker.RawViewWalker.GetParent(cursor);
                if (cursor == null || cursor.Current.ControlType == ControlType.Document) return false;
                if (Automation.Compare(cursor, window)) return true;
            }
            return false;
        }

        internal static string PdfUri(string path, int? page)
        {
            return new Uri(path).AbsoluteUri + (page.HasValue ? "#page=" + page.Value : "");
        }

        private static string AddressBar(IntPtr handle)
        {
            var browser = AutomationElement.FromHandle(handle);
            if (browser == null) return "";
            var fields = new List<Condition>();
            foreach (string name in Names)
                fields.Add(new PropertyCondition(AutomationElement.NameProperty, name, PropertyConditionFlags.IgnoreCase));
            foreach (string id in Ids)
                fields.Add(new PropertyCondition(AutomationElement.AutomationIdProperty, id, PropertyConditionFlags.IgnoreCase));
            fields.Add(new PropertyCondition(AutomationElement.ClassNameProperty, "OmniboxViewViews"));
            var input = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ComboBox));
            var field = browser.FindFirst(TreeScope.Descendants, new AndCondition(input, new OrCondition(fields.ToArray())));
            if (field == null || field.Current.IsPassword || field.Current.IsOffscreen || field.Current.HasKeyboardFocus)
                return "";
            // A page can create a textbox with exactly the same accessible name. Check ancestry before reading a value.
            if (!OutsideDocument(field, browser)) return "";
            object pattern;
            string raw;
            if (field.TryGetCurrentPattern(ValuePattern.Pattern, out pattern))
                raw = ((ValuePattern)pattern).Current.Value;
            else if (field.TryGetCurrentPattern(TextPattern.Pattern, out pattern))
                raw = ((TextPattern)pattern).DocumentRange.GetText(8193);
            else return "";
            int? fragment;
            string path = PdfWindow.PathFromAddress(raw,WindowTitle(handle),out fragment);
            if (path.Length == 0) return Normalize(raw);
            // Address fragments can be stale after scrolling. Only propagate the current
            // toolbar value, and keep the file even if the page provider stops responding.
            var readPage = Task.Run(() => PdfWindow.Page(browser).ToString());
            return PdfUri(path,PdfWindow.PageNumber(Finish(readPage,650)));
        }

        internal static string Normalize(string raw)
        {
            string value = (raw ?? "").Trim();
            if (value.Length == 0 || value.Length > 8192 || value.Contains("…") || value.Contains("\\") ||
                value.IndexOfAny(new[] { '\t', '\r', '\n', ' ', '"', '<', '>' }) >= 0) return "";
            if (!value.StartsWith("https://", StringComparison.OrdinalIgnoreCase) &&
                !value.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
            {
                // Chromium can omit the scheme in its visible address. Reject incomplete hostnames and search queries.
                string host = value.Split('/', '?', '#')[0];
                if (!host.Contains(".") || host.Contains(":") || host.Contains("@")) return "";
                value = "https://" + value;
            }
            Uri uri;
            if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || uri.UserInfo.Length > 0 || uri.Host.Length == 0)
                return "";
            string clean, ignored, time;
            return FlashStorage.ParseLink(uri.AbsoluteUri, out clean, out ignored, out time) ? clean : "";
        }
    }
}
