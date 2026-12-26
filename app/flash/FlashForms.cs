using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace LabWeaveFlash
{
    internal sealed class Selection : Form
    {
        private readonly Bitmap desktop;
        private readonly Rectangle screen;
        private readonly Font hintFont;
        private Point start;
        private Rectangle selected;
        private bool dragging;
        private readonly Point hintAt;
        private const string Hint = "拖动鼠标框选灵感     Esc 取消";

        public Selection()
        {
            screen = SystemInformation.VirtualScreen;
            if (screen.Width <= 0 || screen.Height <= 0 || (long)screen.Width * screen.Height > 100000000)
                throw new InvalidOperationException("屏幕尺寸超出范围，请调整显示器布局后再试。");
            desktop = new Bitmap(screen.Width, screen.Height, PixelFormat.Format32bppRgb);
            try
            {
                using (Graphics graphics = Graphics.FromImage(desktop))
                    graphics.CopyFromScreen(screen.Location, Point.Empty, screen.Size, CopyPixelOperation.SourceCopy);
            }
            catch
            {
                desktop.Dispose();
                throw;
            }
            hintFont = new Font("Microsoft YaHei UI", 11f);
            Rectangle monitor = Screen.FromPoint(Cursor.Position).Bounds;
            hintAt = new Point(monitor.Left - screen.Left + monitor.Width / 2, monitor.Top - screen.Top + 32);
            AutoScaleMode = AutoScaleMode.None;
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            ShowInTaskbar = false;
            TopMost = true;
            Text = "LabWeave · 框选截图";
            Bounds = screen;
            Cursor = Cursors.Cross;
            DoubleBuffered = true;
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            Bounds = screen;
            Activate();
        }

        protected override void OnDeactivate(EventArgs e)
        {
            base.OnDeactivate(e);
            if (Visible && DialogResult == DialogResult.None) DialogResult = DialogResult.Cancel;
        }

        protected override bool ProcessCmdKey(ref Message message, Keys keyData)
        {
            if ((keyData & Keys.KeyCode) != Keys.Escape) return base.ProcessCmdKey(ref message, keyData);
            DialogResult = DialogResult.Cancel;
            return true;
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Right) { DialogResult = DialogResult.Cancel; return; }
            if (e.Button != MouseButtons.Left) return;
            selected = Rectangle.Empty;
            start = e.Location;
            dragging = Capture = true;
            Invalidate();
        }

        private void DragTo(Point p)
        {
            Rectangle before = selected;
            selected = Rectangle.Intersect(new Rectangle(Point.Empty, screen.Size), Rectangle.FromLTRB(
                Math.Min(start.X, p.X), Math.Min(start.Y, p.Y), Math.Max(start.X, p.X), Math.Max(start.Y, p.Y)));
            Invalidate(Rectangle.Inflate(Rectangle.Union(before, selected), 4, 4));
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (dragging) DragTo(e.Location);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (!dragging || e.Button != MouseButtons.Left) return;
            DragTo(e.Location);
            dragging = Capture = false;
            if (selected.Width >= 4 && selected.Height >= 4) DialogResult = DialogResult.OK;
            else Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.DrawImageUnscaled(desktop, 0, 0);
            using (SolidBrush veil = new SolidBrush(Color.FromArgb(83, 30, 29, 26))) g.FillRectangle(veil, e.ClipRectangle);
            if (dragging && selected.Width > 0 && selected.Height > 0)
            {
                g.DrawImage(desktop, selected, selected, GraphicsUnit.Pixel);
                using (var tint = new SolidBrush(Color.FromArgb(20,35,131,226))) g.FillRectangle(tint,selected);
                using (var line = new Pen(Color.FromArgb(35,131,226),1.5f*g.DpiX/96f))
                {
                    line.DashPattern = new float[] { 3.33f, 2 };
                    g.DrawRectangle(line,selected);
                }
            }
            else if (!dragging)
            {
                Size text = TextRenderer.MeasureText(Hint, hintFont);
                Rectangle chip = new Rectangle(hintAt.X - text.Width / 2 - 16, hintAt.Y, text.Width + 32, text.Height + 16);
                CardStyle.Round(g,chip,7*g.DpiX/96f,CardStyle.Ink,Color.Empty);
                TextRenderer.DrawText(g, Hint, hintFont, chip, Color.White,
                    TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
            }
        }

        public Bitmap Crop(out Rectangle area, WindowSource source)
        {
            if ((long)selected.Width * selected.Height > 25000000)
                throw new InvalidDataException("截图过大，请重新框选较小的区域。");
            area = selected;
            area.Offset(screen.Location);
            source.KeepPdfToolbar(desktop,screen);
            return desktop.Clone(selected, PixelFormat.Format32bppRgb);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (desktop != null) desktop.Dispose();
                if (hintFont != null) hintFont.Dispose();
            }
            base.Dispose(disposing);
        }
    }

    // Keep the action order, spacing and colours of SnipCaptureCard and InspirationComposer.
    internal sealed class SaveCard : Form
    {
        [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
        [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint x, out uint y);

        readonly Bitmap image;
        readonly Rectangle area;
        readonly string project;
        readonly WindowSource origin;
        readonly float scale;
        readonly Panel content, fields, strip, clock, photos;
        readonly Label status, source, provenance;
        readonly TextBox note, title, url, time;
        readonly CardAction more, undo, done, open, clear, addImage;
        readonly List<CardAction> kinds = new List<CardAction>();
        readonly List<Bitmap> extras = new List<Bitmap>();
        readonly ToolTip tips = new ToolTip();
        readonly Timer idle = new Timer { Interval = 5200 }, edit = new Timer { Interval = 650 };
        readonly Font normal, heading, writing;
        string id, matched, kind = "idea", sourceIcon = "file", pdfPath = "";
        bool IsPdf { get { return pdfPath.Length != 0 && url.Text == pdfPath; } }
        int rows = 1, footer, revision, savedRevision;
        bool loading = true, updating, dirty, closing, undoing, failed, allowClose, expanded, picking;
        const int WidthDip = 400;
        int Px(int n) { return (int)Math.Round(n * scale); }
        Rectangle Box(int x, int y, int w, int h) { return new Rectangle(Px(x), Px(y), Px(x+w)-Px(x), Px(y+h)-Px(y)); }

        internal static float ScaleAt(Point point)
        {
            try
            {
                uint x, y;
                if (GetDpiForMonitor(MonitorFromPoint(point, 2), 0, out x, out y) == 0 && x > 0) return x / 96f;
            }
            catch (DllNotFoundException) { return 1f; }
            catch (EntryPointNotFoundException) { return 1f; }
            return 1f;
        }

        static string ClockText(string value)
        {
            int n;
            if (!Int32.TryParse(value, out n) || n < 0) return value ?? "";
            return n >= 3600 ? String.Format("{0}:{1:00}:{2:00}", n / 3600, n / 60 % 60, n % 60)
                : String.Format("{0}:{1:00}", n / 60, n % 60);
        }

        CardAction Action(Panel parent, int x, int y, int w, string icon, string label, string hint)
        {
            bool primary = icon == "enter";
            var b = new CardAction {
                Name = icon, Icon = icon, ScaleFactor = scale, Text = label, Font = normal,
                Bounds = Box(x,y,w,primary ? 28 : 24), Primary = primary,
                AccessibleName = label.Length == 0 ? hint : label,
                UseVisualStyleBackColor = false, ForeColor = CardStyle.Muted,
                BackColor = parent == strip ? CardStyle.Strip : Color.White
            };
            parent.Controls.Add(b);
            tips.SetToolTip(b,hint);
            return b;
        }

        Label Caption(Panel parent, int x, int y, int w, string text, Color color)
        {
            var label = new CardCaption { Bounds = Box(x,y,w,24), Text = text, UseMnemonic = false,
                Font = parent == strip ? normal : heading, ForeColor = color,
                TextAlign = ContentAlignment.MiddleLeft };
            parent.Controls.Add(label);
            return label;
        }

        TextBox Input(Panel parent, string name, string hint, Rectangle bounds)
        {
            var input = new CardInput { Name = name, Hint = hint, AccessibleName = hint,
                Font = name == "note" ? writing : normal, BackColor = Color.White, ForeColor = CardStyle.Ink,
                BorderStyle = BorderStyle.None, Multiline = name == "note", AcceptsReturn = name == "note",
                MaxLength = name == "note" ? 12000 : 8192, Bounds = bounds };
            input.TextChanged += delegate {
                if (input == note) ResizeNote();
                if (!loading) MarkDirty();
            };
            parent.Controls.Add(input);
            return input;
        }

        void Kind(string key, string label, int left)
        {
            var choice = Action(content,left,0,54,key,label,"记为" + label);
            choice.Active = key == kind;
            choice.Click += delegate {
                if (kind == key) return;
                kind = key;
                foreach (var button in kinds)
                {
                    button.Active = button.Icon == key;
                    button.Invalidate();
                }
                MarkDirty();
                note.Focus();
            };
            kinds.Add(choice);
        }

        protected override CreateParams CreateParams
        {
            get
            {
                var cp = base.CreateParams;
                cp.ClassStyle |= 0x20000; // CS_DROPSHADOW
                return cp;
            }
        }

        public SaveCard(Bitmap screenshot, Rectangle selection, string root, WindowSource window, float testScale = 0)
        {
            area = selection;
            project = root;
            image = screenshot;
            origin = window;
            scale = testScale > 0 ? testScale : ScaleAt(new Point(area.Left + area.Width / 2, area.Top + area.Height / 2));
            normal = new Font("Microsoft YaHei UI", 12*scale, FontStyle.Regular, GraphicsUnit.Pixel);
            heading = new Font("Microsoft YaHei UI", 12.5f*scale, FontStyle.Regular, GraphicsUnit.Pixel);
            writing = new Font("Microsoft YaHei UI", 13.5f*scale, FontStyle.Regular, GraphicsUnit.Pixel);
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.Manual;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            Text = "LabWeave · 截图记灵感";
            BackColor = Color.White;
            content = new CardPanel { BackColor = Color.White };
            Controls.Add(content);
            content.Paint += PaintFrame;

            Caption(content,33,6,68,"截图记灵感",CardStyle.Ink);
            var location = Caption(content,102,6,130,Path.GetFileName(project.TrimEnd('\\','/')),CardStyle.Muted);
            tips.SetToolTip(location,project);
            status = Caption(content,234,6,66,"正在保存…",CardStyle.Muted);
            status.TextAlign = ContentAlignment.MiddleRight;
            status.Font = normal;
            undo = Action(content,306,6,54,"undo","撤销","撤销本次截图");
            undo.Click += delegate { undoing = true; closing = true; Persist(); };
            Action(content,366,6,24,"close","","关闭并保留").Click += delegate { Finish(); };

            note = Input(content,"note","对这张图有什么想法？  敲 # 加标签",Box(21,46,358,23));
            note.TabIndex = 0;
            photos = new CardPanel { BackColor = Color.White };
            content.Controls.Add(photos);

            strip = new CardPanel { BackColor = Color.White, Cursor = Cursors.Hand };
            content.Controls.Add(strip);
            strip.Paint += delegate(object sender, PaintEventArgs e) {
                CardStyle.Round(e.Graphics,strip.ClientRectangle,Px(4),CardStyle.Strip,Color.Empty);
                CardIcons.Draw(e.Graphics,sourceIcon,Box(8,5,14,14),CardStyle.Muted);
            };
            source = Caption(strip,28,0,232,"正在读取出处…",CardStyle.Ink);
            source.BackColor = CardStyle.Strip;
            provenance = Caption(strip,0,0,59,"",CardStyle.Muted);
            provenance.BackColor = CardStyle.Strip;
            source.Click += delegate { if (open.Visible && !expanded) OpenLink(); else Toggle(); };
            strip.Click += delegate { Toggle(); };
            provenance.Click += delegate { Toggle(); };
            clock = new CardPanel { BackColor = CardStyle.Strip, Bounds = Box(258,3,54,18) };
            clock.Paint += delegate(object sender, PaintEventArgs e) {
                CardStyle.Round(e.Graphics,clock.ClientRectangle,Px(3),Color.White,CardStyle.Line);
            };
            strip.Controls.Add(clock);
            time = Input(clock,"time","分:秒",Box(3,1,48,16));
            time.TextAlign = HorizontalAlignment.Center;
            time.AccessibleName = "视频时间点";
            time.GotFocus += delegate { idle.Stop(); };
            time.LostFocus += delegate { if (!dirty && !expanded) idle.Start(); };
            tips.SetToolTip(time,"视频时间点（分:秒）");
            open = Action(strip,314,0,21,"external","","打开出处");
            open.Click += delegate { OpenLink(); };
            clear = Action(strip,335,0,20,"close","","移除出处");
            clear.Click += delegate { title.Clear(); url.Clear(); time.Clear(); matched = ""; ShowSource(); note.Focus(); };

            fields = new CardPanel { Visible = false, BackColor = Color.White };
            content.Controls.Add(fields);
            fields.Paint += delegate(object sender, PaintEventArgs e) {
                CardStyle.Round(e.Graphics,Box(0,0,358,26),Px(4),Color.White,CardStyle.Frame);
                CardStyle.Round(e.Graphics,Box(0,30,358,26),Px(4),Color.White,CardStyle.Frame);
            };
            title = Input(fields,"title","来源标题",Box(8,5,342,17));
            url = Input(fields,"url","粘贴链接或 B 站分享内容",Box(8,35,342,17));
            url.Leave += delegate { NormalizeShare(); };
            url.TextChanged += delegate {
                if (loading) return;
                if (pdfPath.Length > 0 && !IsPdf) { pdfPath = ""; time.Clear(); }
                ShowSource();
            };
            title.TextChanged += delegate { if (!loading) ShowSource(); };
            clock.Visible = open.Visible = clear.Visible = false;

            addImage = Action(content,20,0,56,"image","图片","添加图片");
            addImage.Click += delegate { ChooseImages(); };
            more = Action(content,76,0,56,"link","链接","查看或修改出处");
            more.Enabled = false;
            more.Click += delegate { Toggle(); };
            Kind("idea","想法",146);
            Kind("question","疑问",202);
            Kind("todo","待办",258);
            done = Action(content,319,0,60,"enter","记下","记下并关闭（Enter）");
            done.Font = heading;
            done.Click += delegate { Finish(); };
            edit.Tick += delegate { edit.Stop(); Persist(); };
            idle.Tick += delegate {
                if (expanded || picking || dirty || failed || note.TextLength != 0 || time.Focused || Bounds.Contains(Cursor.Position)) return;
                Finish();
            };
            RefreshPhotos();
            Shown += delegate { note.Focus(); BeginCapture(); };
            Deactivate += delegate {
                if (Visible && !picking && !allowClose && !failed && !expanded) Finish();
            };
            FormClosing += delegate(object sender, FormClosingEventArgs e) {
                if (allowClose || e.CloseReason == CloseReason.WindowsShutDown) return;
                e.Cancel = true;
                BeginInvoke(new System.Action(Finish));
            };
        }

        void PaintFrame(object sender, PaintEventArgs e)
        {
            var g = e.Graphics;
            CardStyle.Round(g,content.ClientRectangle,Px(10),Color.White,CardStyle.Line);
            CardStyle.Round(g,Box(8,34,384,footer+10),Px(8),Color.White,CardStyle.Frame);
            CardIcons.Draw(g,"camera",Box(13,11,14,14),CardStyle.Muted);
            using (var rule = new Pen(CardStyle.Line))
            {
                g.DrawLine(rule,Px(21),Px(footer),Px(379),Px(footer));
                g.DrawLine(rule,Px(138),Px(footer+14),Px(138),Px(footer+30));
            }
        }

        void ResizeNote()
        {
            int next = Math.Max(1,Math.Min(5, note.GetLineFromCharIndex(note.TextLength)+1));
            if (rows == next) return;
            rows = next;
            Position();
        }

        void Position()
        {
            int noteGrowth = (rows-1)*20;
            int photoHeight = 50 + extras.Count/4*56;
            int stripTop = 78 + noteGrowth + photoHeight + 8;
            footer = stripTop+32+(expanded ? 64 : 0);
            int height = footer+52;
            content.SuspendLayout();
            ClientSize = new Size(Px(WidthDip),Px(height));
            content.Bounds = ClientRectangle;
            using (var path = CardStyle.Shape(ClientRectangle,Px(10)))
                Region = new Region(path);
            note.Height = Px(23 + noteGrowth);
            photos.Bounds = Box(21,78+noteGrowth,358,photoHeight);
            strip.Bounds = Box(21,stripTop,358,24);
            fields.Bounds = Box(21,stripTop+32,358,56);
            more.Top = addImage.Top = Px(footer+10);
            foreach (var choice in kinds) choice.Top = Px(footer+10);
            done.Top = Px(footer+8);
            content.ResumeLayout(false);
            content.Invalidate();
            var desktop = Screen.FromRectangle(area).WorkingArea;
            int y = area.Bottom + Px(8);
            if (y + Height > desktop.Bottom) y = area.Top - Height - Px(8);
            if (y < desktop.Top) y = area.Bottom - Height - Px(8);
            Location = new Point(Math.Max(desktop.Left, Math.Min(area.Left, desktop.Right - Width)),
                Math.Max(desktop.Top, Math.Min(y, desktop.Bottom - Height)));
        }

        void RefreshPhotos()
        {
            while (photos.Controls.Count != 0) photos.Controls[0].Dispose();
            for (int i=0; i<=extras.Count; i++)
            {
                int index = i - 1;
                var picture = i == 0 ? image : extras[index];
                var box = new CardPanel {
                    Bounds = Box((i%4)*90,(i/4)*56,86,50), BackColor = Color.White,
                    AccessibleName = i == 0 ? "截图" : "移除附图 " + i
                };
                bool hover = false;
                box.Paint += delegate(object sender, PaintEventArgs e) {
                    var g = e.Graphics;
                    var r = box.ClientRectangle;
                    float resize = Math.Min((float)r.Width / picture.Width,(float)r.Height / picture.Height);
                    int w = Math.Max(1,(int)Math.Round(picture.Width*resize));
                    int h = Math.Max(1,(int)Math.Round(picture.Height*resize));
                    var saved = g.Save();
                    using (var mask = CardStyle.Shape(r,Px(4))) g.SetClip(mask);
                    g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    g.DrawImage(picture,new Rectangle((r.Width-w)/2,(r.Height-h)/2,w,h));
                    g.Restore(saved);
                    CardStyle.Round(g,r,Px(4),Color.Empty,CardStyle.Line);
                    if (hover)
                    {
                        CardStyle.Round(g,Box(67,2,17,17),Px(4),Color.FromArgb(178,30,29,26),Color.Empty);
                        CardIcons.Draw(g,"close",Box(69,4,13,13),Color.White);
                    }
                };
                if (index >= 0)
                {
                    tips.SetToolTip(box,"点右上角移除附图");
                    box.MouseEnter += delegate { hover = true; box.Invalidate(); };
                    box.MouseLeave += delegate { hover = false; box.Invalidate(); };
                    box.MouseMove += delegate(object sender,MouseEventArgs e) {
                        box.Cursor = Box(65,0,21,21).Contains(e.Location) ? Cursors.Hand : Cursors.Default;
                    };
                    box.MouseClick += delegate(object sender, MouseEventArgs e) {
                        if (e.Button != MouseButtons.Left || !Box(65,0,21,21).Contains(e.Location)) return;
                        extras.RemoveAt(index);
                        picture.Dispose();
                        revision++;
                        RefreshPhotos();
                        MarkDirty();
                    };
                }
                photos.Controls.Add(box);
            }
            addImage.Enabled = extras.Count < 8;
            Position();
        }

        void ChooseImages()
        {
            if (picking || closing || extras.Count >= 8) return;
            picking = true;
            idle.Stop();
            var pending = new List<Bitmap>();
            try
            {
                using (var picker = new OpenFileDialog {
                    Title = "添加图片", Filter = "图片|*.png;*.jpg;*.jpeg;*.bmp;*.gif",
                    Multiselect = true, RestoreDirectory = true
                })
                {
                    if (picker.ShowDialog(this) != DialogResult.OK) return;
                    if (picker.FileNames.Length + extras.Count > 8)
                        throw new InvalidDataException("一条灵感最多放 9 张图（含截图）。");
                    foreach (var path in picker.FileNames)
                    {
                        if (new FileInfo(path).Length > 8388608) throw new InvalidDataException("请选择小于 8 MB 的图片。");
                        using (var file = File.OpenRead(path))
                        using (var photo = Image.FromStream(file, false, false))
                        {
                            if ((long)photo.Width * photo.Height > 25000000)
                                throw new InvalidDataException("图片像素过多，请缩小图片后再添加。");
                            pending.Add(new Bitmap(photo));
                        }
                    }
                }
                extras.AddRange(pending);
                pending.Clear();
                revision++;
                RefreshPhotos();
                MarkDirty();
            }
            catch (Exception e) { MessageBox.Show(this,e.Message,"未能添加图片",MessageBoxButtons.OK,MessageBoxIcon.Warning); }
            finally
            {
                foreach (var photo in pending) photo.Dispose();
                picking = false;
                note.Focus();
                if (!dirty) idle.Start();
            }
        }

        void Toggle()
        {
            if (loading) return;
            expanded = !expanded;
            fields.Visible = expanded;
            more.Active = expanded;
            more.Invalidate();
            ShowSource();
            Position();
            if (expanded) { idle.Stop(); url.Focus(); url.SelectAll(); }
            else { NormalizeShare(); note.Focus(); Persist(); }
        }

        void OpenLink()
        {
            string address, name, at;
            try
            {
                if (IsPdf)
                {
                    string file = FlashStorage.VerifiedPdfPath(pdfPath);
                    string edge = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
                        @"Microsoft\Edge\Application\msedge.exe");
                    bool inEdge = File.Exists(edge);
                    string program = inEdge ? edge : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"explorer.exe");
                    string args = inEdge ? "\"" + WindowSource.PdfUri(file,PaperPage(time.Text)) + "\"" : "/select,\"" + file + "\"";
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(program,args) { UseShellExecute = false });
                    return;
                }
                if (!FlashStorage.ParseLink(url.Text,out address,out name,out at)) return;
                string target = FlashStorage.WatchAt(address,time.Text);
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(target) { UseShellExecute = true });
            }
            catch (Exception e) { tips.Show(e.Message,strip,Px(12),Px(24),3500); }
        }

        void NormalizeShare()
        {
            if (loading || IsPdf) return;
            string clean, name, at;
            if (!FlashStorage.ParseLink(url.Text, out clean, out name, out at)) return;
            if (name.Length > 0) title.Text = name;
            if (at.Length > 0 && (time.Text.Length == 0 || url.Text != clean)) time.Text = ClockText(at);
            if (url.Text != clean) url.Text = clean;
        }

        void MarkDirty()
        {
            dirty = true;
            status.Text = "正在记下…";
            idle.Stop();
            edit.Stop();
            edit.Start();
        }

        void ShowSource()
        {
            string name = title.Text.Trim(), address, unused, at;
            bool pdf = IsPdf;
            address = "";
            bool linked = !pdf && FlashStorage.ParseLink(url.Text,out address,out unused,out at);
            Uri link = linked ? new Uri(address) : null;
            bool video = linked && (FlashStorage.Site(link,"bilibili.com") || FlashStorage.Site(link,"youtu.be") ||
                FlashStorage.Site(link,"youtube.com") || FlashStorage.Site(link,"vimeo.com") || FlashStorage.Site(link,"douyin.com"));
            bool guessed = linked && matched == address;
            sourceIcon = video ? "video" : linked ? "link" : "file";
            source.Text = name.Length != 0 ? name : pdf ? Path.GetFileName(pdfPath) : linked ? link.Host : "补充出处";
            source.ForeColor = name.Length == 0 && !linked && !pdf ? CardStyle.Muted : CardStyle.Ink;
            tips.SetToolTip(source,(linked || pdf) && !expanded ? "打开出处  ·  " + (pdf ? pdfPath : address) : "点击编辑出处");
            open.Visible = linked || pdf;
            clear.Visible = linked || name.Length != 0 || time.TextLength != 0 || url.TextLength != 0;
            ((CardInput)time).Hint = pdf ? "可填" : "分:秒";
            time.AccessibleName = pdf ? "PDF 页码" : "视频时间点";
            tips.SetToolTip(time,pdf ? "文件页码（从 1 开始）" : "视频时间点（分:秒）");
            time.Invalidate();
            clock.Visible = pdf || video || time.TextLength != 0;
            int right = pdf || video || time.TextLength != 0 ? 255 : linked ? 312 : 333;
            provenance.Text = pdf ? "页码" : guessed ? "标题匹配" : linked || name.Length == 0 ? "" : "补链接";
            int hintWidth = provenance.Text.Length == 0 ? 0 : pdf ? 30 : guessed ? 55 : 44;
            provenance.Bounds = Box(right-hintWidth,0,hintWidth,24);
            source.Width = Px(right-hintWidth-30);
            strip.Invalidate();
        }

        static int? PaperPage(string value)
        {
            if (String.IsNullOrWhiteSpace(value)) return null;
            int? page = PdfWindow.PageNumber(value);
            if (!page.HasValue) throw new FormatException("PDF 页码应为正整数。");
            return page;
        }

        internal void Bind(string name, string address, string at, string file = "")
        {
            pdfPath = file;
            title.Text = name;
            url.Text = file.Length == 0 ? address : file;
            time.Text = IsPdf ? at : ClockText(at);
            loading = false;
            more.Enabled = true;
            ShowSource();
            dirty = true;
            Persist();
        }

        async void BeginCapture()
        {
            string name = "", address = "", at = "", file = "";
            try
            {
                await Task.Run(delegate {
                    string candidate, ignored;
                    origin.Resolve(area, out name, out candidate);
                    int? page;
                    file = PdfWindow.PathFromAddress(candidate,name,out page);
                    if (file.Length > 0)
                    {
                        name = Path.GetFileName(file);
                        at = (page ?? origin.PageFromToolbar(file)).ToString();
                    }
                    else if (!FlashStorage.ParseLink(candidate, out address, out ignored, out at))
                    {
                        address = at = "";
                        matched = FlashStorage.MatchVideo(project, name, Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"已知出处.txt"));
                        address = matched;
                    }
                });
            }
            catch (Exception e) { System.Diagnostics.Trace.TraceInformation(e.GetType().Name); }
            Bind(name, address, at, file);
        }

        internal void Finish()
        {
            if (allowClose || IsDisposed) return;
            NormalizeShare();
            closing = true;
            Persist();
        }

        async void Persist()
        {
            if (loading || updating || allowClose) return;
            edit.Stop();
            idle.Stop();
            updating = true;
            try
            {
                while (dirty || undoing)
                {
                    if (undoing)
                    {
                        if (id != null) await Task.Run(delegate { FlashStorage.Undo(project,id); });
                        undoing = false;
                        dirty = false;
                        break;
                    }
                    NormalizeShare();
                    string text = note.Text, name = title.Text.Trim(), address = url.Text.Trim(), at = time.Text.Trim();
                    string file = IsPdf ? pdfPath : "";
                    int? page = file.Length > 0 ? PaperPage(at) : null;
                    if (file.Length > 0) address = at = "";
                    string selectedKind = kind;
                    int snapshot = revision;
                    dirty = false;
                    status.Text = "正在保存…";
                    status.ForeColor = CardStyle.Muted;
                    // The user may remove a thumbnail while a previous edit is still writing.
                    Bitmap[] images = snapshot == savedRevision ? null : new Bitmap[extras.Count];
                    try
                    {
                        if (images != null)
                            for (int i=0; i<images.Length; i++) images[i] = (Bitmap)extras[i].Clone();
                        using (var copy = id == null ? (Bitmap)image.Clone() : null)
                        {
                            await Task.Run(delegate {
                                if (project == Projects.Inbox) Directory.CreateDirectory(project);
                                if (id == null) id = FlashStorage.Save(project,copy,name,address,at,text,selectedKind,images,file,page);
                                else FlashStorage.Update(project,id,name,address,at,text,selectedKind,images,file,page);
                            });
                        }
                        savedRevision = snapshot;
                    }
                    finally
                    {
                        if (images != null) foreach (var img in images) if (img != null) img.Dispose();
                    }
                    ShowSource();
                    failed = false;
                    done.Text = "记下";
                    status.Text = "已保存";
                    tips.SetToolTip(status,project);
                }
                if (closing) { allowClose = true; DialogResult = DialogResult.OK; Close(); }
                else idle.Start();
            }
            catch (Exception e)
            {
                failed = true;
                undoing = closing = false;
                dirty = true;
                status.ForeColor = Color.FromArgb(165,66,38);
                status.Text = "保存失败";
                status.AccessibleDescription = e.Message;
                tips.SetToolTip(status, e.Message);
                done.Text = "重试";
                if (Visible) tips.Show(e.Message,status,0,status.Height,4200);
            }
            finally { updating = false; }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                idle.Dispose();
                edit.Dispose();
                tips.Dispose();
                normal.Dispose();
                heading.Dispose();
                writing.Dispose();
                foreach (var photo in extras) photo.Dispose();
            }
            base.Dispose(disposing);
        }

        protected override bool ProcessCmdKey(ref Message message, Keys keyData)
        {
            if (keyData == Keys.Escape && failed && !updating)
            {
                if (MessageBox.Show("放弃尚未保存的更改并关闭？", Flash.Name, MessageBoxButtons.YesNo) == DialogResult.Yes)
                {
                    allowClose = true; DialogResult = DialogResult.Cancel;
                }
                return true;
            }
            if (keyData == Keys.Escape || (keyData == Keys.Enter && !(ActiveControl is Button)))
            {
                Finish();
                return true;
            }
            return base.ProcessCmdKey(ref message,keyData);
        }
    }
}
