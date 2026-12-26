using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace LabWeaveFlash
{
    internal static class Flash
    {
        internal const string Name = "LabWeave 闪记";

        [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        [STAThread]
        static void Main(string[] args)
        {
            if (WindowSource.Worker(args) || FlashStorage.HandleCommand(args)) return;
            try
            {
                try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
                catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e) { Error(e.Exception); };
                if (args.Length > 0 && args[0] == "--once")
                {
                    Capture.Run(args.Length > 1 ? Projects.Valid(args[1]) : Projects.Current);
                    return;
                }
                bool first;
                using (Mutex instance = new Mutex(true, @"Local\LabWeaveFlash.Desktop", out first))
                {
                    if (!first) return;
                    Process host = null;
                    if (args.Length == 3 && args[0] == "--follow")
                    {
                        host = Process.GetProcessById(Int32.Parse(args[1]));
                        Projects.SettingsFile = args[2];
                    }
                    using (host)
                    using (Tray tray = new Tray(host)) Application.Run(tray);
                    instance.ReleaseMutex();
                }
            }
            catch (Exception e) { Error(e); }
        }

        internal static void Error(Exception e)
        {
            MessageBox.Show(e.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }

    internal static class Projects
    {
        internal static string SettingsFile;
        internal static readonly string Inbox = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LabWeave", "Flash", "收件箱");

        internal static string Valid(string path)
        {
            if (String.IsNullOrWhiteSpace(path)) return null;
            if (path.StartsWith(@"\\?\UNC\", StringComparison.OrdinalIgnoreCase)) path = @"\\" + path.Substring(8);
            else if (path.StartsWith(@"\\?\", StringComparison.Ordinal)) path = path.Substring(4);
            if (!Path.IsPathRooted(path) || !Directory.Exists(path)) return null;
            string full = Path.GetFullPath(path);
            if (String.Equals(Path.GetPathRoot(full), full, StringComparison.OrdinalIgnoreCase)) return null;
            return full;
        }

        internal static string FromSettings(string file)
        {
            try
            {
                if (!File.Exists(file)) return null;
                var json = new System.Web.Script.Serialization.JavaScriptSerializer { MaxJsonLength = 16777216 };
                var settings = json.Deserialize<System.Collections.Generic.Dictionary<string,object>>(File.ReadAllText(file));
                object root;
                if (settings != null && settings.TryGetValue("researchFolderPath", out root))
                    return Valid(root as string);
            }
            catch (Exception ex) { Trace.TraceWarning("Cannot read project: " + ex.GetType().Name); }
            return null;
        }

        public static string Current
        {
            get
            {
                if (SettingsFile != null) return FromSettings(SettingsFile);
                string data = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string stable = Path.Combine(data, "com.ai4know.researchworkbench", "settings.json");
                string preview = Path.Combine(data, "com.ai4know.researchworkbench.flash", "settings.json");
                if (File.GetLastWriteTimeUtc(preview) > File.GetLastWriteTimeUtc(stable))
                    return FromSettings(preview) ?? FromSettings(stable);
                return FromSettings(stable) ?? FromSettings(preview);
            }
        }
    }

    internal static class Capture
    {
        public static void Run(string project)
        {
            var source = WindowSource.BeforeSelection();
            Rectangle area;
            Bitmap clip;
            using (Selection overlay = new Selection())
            {
                if (overlay.ShowDialog() != DialogResult.OK) return;
                clip = overlay.Crop(out area,source);
            }
            using (clip)
            using (SaveCard dialog = new SaveCard(clip, area, project ?? Projects.Inbox, source))
                dialog.ShowDialog();
        }
    }

    // In LabWeave the existing shortcut handler knows whether a PDF is active. Release the
    // system hotkey there so the native PDF renderer can save the exact page and region.
    internal sealed class Hotkeys : NativeWindow, IDisposable
    {
        [DllImport("user32.dll", SetLastError = true)]
        private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
        [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr window, int id);
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int id);
        delegate void WindowEvent(IntPtr hook, uint ev, IntPtr hwnd, int obj, int child, uint thread, uint ms);
        [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint min, uint max, IntPtr module,
            WindowEvent callback, uint process, uint thread, uint flags);
        [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);

        private readonly Action capture;
        private readonly WindowEvent onFocus;
        private readonly IntPtr listener;
        private bool registered;
        internal bool Conflict { get; private set; }
        internal int FailureCode { get; private set; }

        public Hotkeys(Action onCapture)
        {
            capture = onCapture;
            CreateHandle(new CreateParams { Parent = new IntPtr(-3) });
            onFocus = delegate { Refresh(); };
            listener = SetWinEventHook(3, 3, IntPtr.Zero, onFocus, 0, 0, 0);
            Refresh();
        }

        static bool InLabWeave()
        {
            int id;
            GetWindowThreadProcessId(GetForegroundWindow(), out id);
            if (id <= 0) return false;
            try { using (var p = Process.GetProcessById(id)) return p.ProcessName == "project-graph"; }
            catch (ArgumentException) { return false; }
            catch (InvalidOperationException) { return false; }
            catch (System.ComponentModel.Win32Exception) { return false; }
        }

        internal void Refresh()
        {
            if (Handle == IntPtr.Zero) return;
            if (InLabWeave())
            {
                if (registered) UnregisterHotKey(Handle, 1);
                registered = Conflict = false;
            }
            else if (!registered)
            {
                const uint ctrlShiftNoRepeat = 0x4006;
                registered = RegisterHotKey(Handle, 1, ctrlShiftNoRepeat, (uint)Keys.A);
                FailureCode = registered ? 0 : Marshal.GetLastWin32Error();
                Conflict = !registered;
            }
        }

        internal void Retry()
        {
            // With a working foreground hook only retry failed hotkey registrations.
            if (listener == IntPtr.Zero || Conflict) Refresh();
        }

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == 0x0312 && message.WParam.ToInt32() == 1)
            {
                capture();
                return;
            }
            base.WndProc(ref message);
        }

        public void Dispose()
        {
            if (listener != IntPtr.Zero) UnhookWinEvent(listener);
            if (registered) UnregisterHotKey(Handle, 1);
            DestroyHandle();
        }
    }

    internal sealed class Tray : ApplicationContext
    {
        private readonly NotifyIcon badge;
        private readonly ContextMenuStrip menu;
        private readonly Icon icon;
        private readonly Hotkeys hotkeys;
        private readonly System.Windows.Forms.Timer monitor;
        private bool busy, warned, again;

        public Tray(Process owner)
        {
            icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            menu = new ContextMenuStrip();
            hotkeys = new Hotkeys(Snip);
            var capture = menu.Items.Add("截图闪记    Ctrl+Shift+A", null, async delegate { await Task.Delay(240); Snip(); });
            var location = menu.Items.Add("保存位置", null, delegate {
                string root = Projects.Current ?? Projects.Inbox;
                if (Directory.Exists(root)) Process.Start("explorer.exe", "\"" + root + "\"");
            });
            menu.Items.Add(new ToolStripSeparator());
            string help = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "使用说明.md");
            if (File.Exists(help))
                menu.Items.Add("使用说明", null, delegate { Process.Start("notepad.exe", "\"" + help + "\""); });
            var quit = menu.Items.Add("退出闪记", null, delegate { ExitThread(); });
            menu.Opening += delegate
            {
                capture.Enabled = quit.Enabled = !busy;
                string root = Projects.Current ?? Projects.Inbox;
                location.Enabled = Directory.Exists(root);
                location.Text = "保存位置    " + Path.GetFileName(root.TrimEnd('\\', '/')).Replace("&", "&&");
                location.ToolTipText = root;
            };
            badge = new NotifyIcon { Text = Flash.Name + " · Ctrl+Shift+A", Icon = icon, ContextMenuStrip = menu, Visible = true };
            badge.DoubleClick += async delegate { await Task.Delay(240); Snip(); };
            monitor = new System.Windows.Forms.Timer { Interval = 1000 };
            monitor.Tick += delegate
            {
                if (owner != null && owner.HasExited && !busy) { ExitThread(); return; }
                hotkeys.Retry();
                if (hotkeys.Conflict && !warned)
                {
                    warned = true;
                    badge.ShowBalloonTip(3800, Flash.Name, "Ctrl+Shift+A 已被占用，可从托盘截图。", ToolTipIcon.Warning);
                }
            };
            monitor.Start();
        }

        private void Snip()
        {
            if (busy)
            {
                var card = Form.ActiveForm as SaveCard;
                if (card != null) { again = true; card.Finish(); }
                return;
            }
            busy = true;
            try
            {
                do { again = false; Capture.Run(Projects.Current); }
                while (again);
            }
            catch (Exception e) { Flash.Error(e); }
            finally { busy = false; }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                monitor.Dispose();
                hotkeys.Dispose();
                badge.Visible = false;
                badge.Dispose();
                menu.Dispose();
                if (icon != null) icon.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
