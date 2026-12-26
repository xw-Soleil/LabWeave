using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;

namespace LabWeaveFlash
{
    internal static class FlashTests
    {
        private static int passed;
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private const string Video = "https://www.bilibili.com/video/BV1DJd7YEEdj/";
        private const string Metadata = "LabWeave/1\r\n{\"url\":\"https://www.bilibili.com/video/BV1DJd7YEEdj/?p=5&vd_source=secret\",\"title\":\"ColorOS 一键闪记\",\"time\":115}";
        private const string Older = "{\"id\":\"previous\",\"text\":\"keep this previous card\",\"createdAt\":\"2026-01-01\",\"updatedAt\":\"2026-01-01\",\"kind\":\"question\",\"preserve\":42}";

        private static void Check(bool valid, string name)
        {
            if (!valid) throw new Exception("FAIL " + name);
            ++passed;
            Console.WriteLine("PASS " + name);
        }

        private static void Reject<T>(Action action, string name) where T : Exception
        {
            try { action(); }
            catch (T) { Check(true, name); return; }
            throw new Exception("Expected " + typeof(T).Name + " for " + name);
        }

        private static Bitmap Sample()
        {
            Bitmap bitmap = new Bitmap(1030, 288, PixelFormat.Format32bppRgb);
            using (Graphics graphics = Graphics.FromImage(bitmap))
            using (Font latin = new Font("Arial", 76, FontStyle.Bold, GraphicsUnit.Pixel))
            using (Font han = new Font("Microsoft YaHei UI", 68, FontStyle.Bold, GraphicsUnit.Pixel))
            {
                graphics.Clear(Color.White);
                graphics.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                graphics.DrawString("PROJECT RESEARCH", latin, Brushes.Black, 40, 22);
                graphics.DrawString("灵感记录 实验结果", han, Brushes.Black, 40, 146);
            }
            return bitmap;
        }

        private static byte[] AsPng(Bitmap image)
        {
            using (var stream = new MemoryStream())
            {
                image.Save(stream, ImageFormat.Png);
                return stream.ToArray();
            }
        }

        private static void CheckMetadata()
        {
            string url, title, time;
            Check(FlashStorage.ParseLink(Metadata, out url, out title, out time) &&
                url == Video + "?p=5" && title == "ColorOS 一键闪记" && time == "115",
                "browser metadata and part number retained, tracking removed");
            string escaped = @"【ColorOS 一键闪记】 https\://www\.bilibili.com/video/BV1DJd7YEEdj/?share_source=copy_web&vd_source=test&t=115";
            Check(FlashStorage.ParseLink(escaped, out url, out title, out time) &&
                url == Video + "?t=115" && title == "ColorOS 一键闪记" && time == "115",
                "escaped share link with video time");
            Check(FlashStorage.ParseLink("https://youtu.be/example?t=60s", out url, out title, out time) &&
                time == "60", "YouTube time conversion");
            Check(FlashStorage.ParseLink(Video + "?share_source=foo", out url, out title, out time) &&
                time == "" && url == Video, "no invented position for a plain link");
            foreach (var input in new [] { "not a url", "LabWeave/1\n{", "file:///C:/private.txt",
                "https://a:b@example.org", "https://example.org/?access_token=example" })
                Check(!FlashStorage.ParseLink(input, out url, out title, out time), "invalid or sensitive metadata rejected");
        }

        private static string Library(string root)
        {
            return Path.Combine(root, ".workbench", "灵感库.json");
        }

        private static Dictionary<string, object> Read(string path)
        {
            return Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
        }

        private static void SaveFixture(string parent, int version, Bitmap bitmap, string ocr)
        {
            string root = Directory.CreateDirectory(Path.Combine(parent, "v" + version)).FullName;
            string path = Library(root);
            if (version > 0)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllText(path, "{\r\n  \"version\": " + version + ",\r\n  \"items\": [\r\n    " + Older + "\r\n  ]\r\n}");
            }
            string url, title, time;
            if (!FlashStorage.ParseLink(Metadata, out url, out title, out time)) throw new Exception("fixture parse failed");
            FlashStorage.Save(root, bitmap, title, url, "01:55", "采集示例 #交互 #交互 #研究/界面");
            var library = Read(path);
            var entries = (IList)library["items"];
            var first = (Dictionary<string, object>)entries[0];
            var source = (Dictionary<string, object>)first["source"];
            var image = (Dictionary<string, object>)((IList)first["images"])[0];
            var tags = (IList)first["tags"];
            Check((int)library["version"] == (version == 0 ? 2 : version), "library version retained");
            Check(version == 0 ? entries.Count == 1 : (entries.Count == 2 && File.ReadAllText(path).Contains(Older)),
                "new card placed first, existing entry bytes preserved");
            Check((string)source["kind"] == "video" && (int)source["time"] == 115 && (string)source["ref"] == url,
                "saved video source");
            Check(tags.Count == 2 && (string)tags[0] == "交互" && (string)tags[1] == "研究/界面", "tag deduplication");
            Check((string)first["text"] == "采集示例", "trailing tags removed from user thoughts");
            Check((int)image["width"] == bitmap.Width && (int)image["height"] == bitmap.Height &&
                AsPng(bitmap).SequenceEqual(File.ReadAllBytes(Path.Combine(root, (string)image["path"]))),
                "unchanged PNG dimensions and bytes");
            if (version == 3)
                Check((string)image["ocr"] == ocr && Json.Serialize(image["source"]) == Json.Serialize(source),
                    "v3 per-image OCR and source");
            else
                Check((string)image["alt"] == ocr && !image.ContainsKey("source"), "backwards-compatible OCR text");
            FlashStorage.Save(root, bitmap, "", "", "", "");
            var second = (Dictionary<string, object>)((IList)Read(path)["items"])[0];
            Check((string)second["text"] == "" && !second.ContainsKey("source"), "image-only saving without stale metadata");
            Check(Directory.GetFiles(root, "*.png", SearchOption.AllDirectories).Length == 1, "attachment deduplication");
            Check(Directory.GetFiles(root, "*.tmp", SearchOption.AllDirectories).Length == 0, "no unpublished temp file");
        }

        private static void ChangeFixture(string parent, int version, Bitmap image)
        {
            string root = Directory.CreateDirectory(Path.Combine(parent, "edit" + version)).FullName;
            string path = Library(root);
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, "{\"version\":" + version + ",\"items\":[" + Older + "]}");
            string id = FlashStorage.Save(root, image, "浏览器", "", "", "");
            var initial = (Dictionary<string, object>)((IList)Read(path)["items"])[0];
            Check((string)initial["id"] == id && (string)initial["text"] == "", "instant save returns the stored ID");
            string png = (string)((Dictionary<string, object>)((IList)initial["images"])[0])["path"];
            string newer = FlashStorage.Save(root, image, "新截图", "", "", "quotes \"} , {\" \\ \n #保留");
            var raw = File.ReadAllText(path);
            Reject<FormatException>(() => FlashStorage.Update(root, id, "", Video, "02:77", ""), "reject invalid edit");
            Reject<IOException>(() => FlashStorage.Undo(root, "previous"), "cannot undo a pre-existing note");
            Check(raw == File.ReadAllText(path), "bad edits leave original capture intact");
            FlashStorage.Update(root, id, "", "【ColorOS】 " + Video + "?p=3&t=115&vd_source=demo", "", "补充灵感 #交互 #交互");
            var items = (IList)Read(path)["items"];
            var changed = (Dictionary<string, object>)items[1];
            var source = (Dictionary<string, object>)changed["source"];
            var photo = (Dictionary<string, object>)((IList)changed["images"])[0];
            var tags = (IList)changed["tags"];
            Check(items.Count == 3 && (string)changed["id"] == id && (string)changed["text"] == "补充灵感" &&
                (string)changed["createdAt"] == (string)initial["createdAt"] && tags.Count == 1 && (string)tags[0] == "交互",
                "edit in place after a newer capture, preserving creation time and parsing tags");
            Check((string)source["ref"] == Video + "?p=3&t=115" && (int)source["time"] == 115 &&
                (string)source["title"] == "ColorOS" && (string)photo["path"] == png, "add source and timestamp without replacing the image");
            if (version == 3) Check(Json.Serialize(photo["source"]) == Json.Serialize(source), "v3 edit includes per-image source");
            FlashStorage.Update(root, id, "", "", "", "重复补充 #新标签");
            changed = (Dictionary<string, object>)((IList)Read(path)["items"])[1];
            Check(!changed.ContainsKey("source") && (string)((IList)changed["tags"])[0] == "新标签", "replace old tag and clear source");
            FlashStorage.Undo(root, id);
            items = (IList)Read(path)["items"];
            Check(items.Count == 2 && (string)((Dictionary<string, object>)items[0])["id"] == newer &&
                File.ReadAllText(path).Contains(Older) && File.Exists(Path.Combine(root, png)),
                "undo only the selected capture, keep shared image and untouched card bytes");
            Reject<IOException>(() => FlashStorage.Update(root, id, "", "", "", "late"), "no late resurrection");
            FlashStorage.Undo(root, newer);
            Check(((IList)Read(path)["items"]).Count == 1 && File.ReadAllText(path).Contains(Older), "undo first entry");
        }

        private static void ConflictFixture(string parent, Bitmap image)
        {
            string root = Directory.CreateDirectory(Path.Combine(parent, "conflict")).FullName;
            string path = Library(root);
            string last = FlashStorage.Save(root, image, "", "", "", "last");
            string first = FlashStorage.Save(root, image, "", "", "", "first");
            FlashStorage.Undo(root, last);
            Check(((IList)Read(path)["items"]).Count == 1, "undo last capture");
            FlashStorage.Undo(root, first);
            Check(((IList)Read(path)["items"]).Count == 0, "undo only capture");
            string id = FlashStorage.Save(root, image, "", "", "", "initial");
            string amended = File.ReadAllText(path).Replace("\"initial\"", "\"initial\",\"additional\":true");
            File.WriteAllText(path, amended);
            Reject<IOException>(() => FlashStorage.Undo(root, id), "undo protects later external changes");
            FlashStorage.Update(root, id, "", "", "", "draft");
            Check(File.ReadAllText(path).Contains("\"additional\":true"), "edit respects unrelated new fields");
            Reject<IOException>(() => FlashStorage.Undo(root, id), "later popover edits cannot undo external fields");
            string external = File.ReadAllText(path).Replace("\"draft\"", "\"typed elsewhere\"");
            File.WriteAllText(path, external);
            Reject<IOException>(() => FlashStorage.Update(root, id, "", "", "", "replace"), "concurrent note edit conflict");
            Reject<IOException>(() => FlashStorage.Undo(root, id), "concurrent edit blocks undo");
            Check(File.ReadAllText(path) == external, "conflict keeps external content");
        }

        private static void RejectFixtures(string parent, Bitmap image)
        {
            string root = Directory.CreateDirectory(Path.Combine(parent, "invalid")).FullName;
            string path = Library(root);
            Reject<FormatException>(() => FlashStorage.Save(root, image, "", Video, "01:99", ""), "invalid video timestamp");
            Reject<FormatException>(() => FlashStorage.Save(root, image, "", "", "30", ""), "time without video link");
            Check(!Directory.Exists(Path.GetDirectoryName(path)), "invalid captures create no project artifacts");
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            foreach (var raw in new [] { "{\"version\":99,\"items\":[]}", "{\"version\":2,\"items\":[{}]}" })
            {
                File.WriteAllText(path, raw);
                Reject<InvalidDataException>(() => FlashStorage.Save(root, image, "", "", "", ""), "unsupported or broken database");
                Check(File.ReadAllText(path) == raw && Directory.GetFiles(root, "*", SearchOption.AllDirectories).Length == 1,
                    "rejected schema does not alter data");
            }
        }

        #if FLASH_UI_TESTS
        internal static void VerifyStoredVideo(string title, string actual)
        {
            var folder = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
            if (folder.Name != "lw-tmp" || folder.Parent == null || folder.Parent.Name != ".build")
                throw new InvalidOperationException("Run in the test directory only.");
            var root = Directory.CreateDirectory(Path.Combine(folder.FullName,"link-test-"+Guid.NewGuid().ToString("N"))).FullName;
            using (var image = Sample())
            {
                var id = FlashStorage.Save(root,image,title,actual,"","");
                var path = Library(root);
                var card = (Dictionary<string,object>)((IList)Read(path)["items"])[0];
                var source = (Dictionary<string,object>)card["source"];
                Check((string)source["kind"] == "video" && (string)source["ref"] == actual
                    && (string)source["title"] == title && !File.ReadAllText(path).Contains("player.html"),
                    "real client URL saved as a public video source in an isolated library");
                FlashStorage.Undo(root,id);
            }
        }

        private static void Until(Func<bool> ready)
        {
            var limit = DateTime.UtcNow.AddSeconds(9);
            while (!ready() && DateTime.UtcNow < limit)
            {
                System.Windows.Forms.Application.DoEvents();
                System.Threading.Thread.Sleep(10);
            }
            if (!ready()) throw new TimeoutException("Flash autosave timed out.");
        }

        private static void Preview(System.Windows.Forms.Control panel, string path)
        {
            using (var bitmap = new Bitmap(panel.Width, panel.Height))
            {
                panel.DrawToBitmap(bitmap, new Rectangle(Point.Empty, panel.Size));
                bitmap.Save(path, ImageFormat.Png);
            }
        }

        private static void AutoFixture(string root, Bitmap sample)
        {
            var project = Directory.CreateDirectory(Path.Combine(root, "LabWeave 示例项目")).FullName;
            System.Windows.Forms.Application.EnableVisualStyles();
            string settings = Path.Combine(root,"settings.json");
            string references = Path.Combine(root,"references.txt");
            File.WriteAllText(references, "【一键闪记示例】 " + Video + "?t=80&vd_source=sample");
            Check(FlashStorage.MatchVideo(project, "一键闪记示例 · 哔哩哔哩", references) == Video,
                "match a known Bilibili title without borrowing a previous time");
            Check(FlashStorage.MatchVideo(project,"一键闪记示例 · 其他软件",references) == "", "not a Bilibili window");
            File.AppendAllText(references, "\n【一键闪记示例】 " + Video + "?p=2");
            Check(FlashStorage.MatchVideo(project,"一键闪记示例 · 哔哩哔哩",references) == "", "reject ambiguous video matches");
            File.WriteAllText(settings, Json.Serialize(new { researchFolderPath = project }));
            Check(Projects.FromSettings(settings) == project, "follows local LabWeave project without a folder picker");
            Check(Projects.FromSettings(Path.Combine(root,"not-found")) == null, "missing settings use inbox");
            Check(Projects.Valid("") == null && Projects.Valid("relative") == null, "empty or relative project uses the inbox");
            File.WriteAllText(references, "【ColorOS 全新交互 AI 一键闪记】 " + Video + "?share_source=copy_web&vd_source=example");
            Check(FlashStorage.MatchVideo(project, "ColorOS 全新交互 AI 一键闪记 · 哔哩哔哩", references) == Video,
                "the supplied Bilibili example maps back to its clean video URL");
            string library = Path.Combine(project,".workbench","灵感库.json");
            using (var card = new SaveCard(sample, new Rectangle(100,60,600,270), project, null, 1.5f))
            {
                card.Bind("ColorOS 全新交互 AI 一键闪记", Video, "115");
                Until(() => File.Exists(library) && card.Controls[0].Controls.OfType<System.Windows.Forms.Label>().Any(l => l.Text.Contains("已保存")));
                Check(File.ReadAllText(library).Contains("ColorOS"), "release auto-saves before any user input");
                var panel = card.Controls[0];
                panel.Parent = null;
                panel.CreateControl();
                Preview(panel, Path.Combine(root,"dialog.png"));
                Check(panel.Size == new Size(600,330), "150 percent scaling follows the 400 by 220 PDF composer");
                ((CardAction)panel.Controls["link"]).PerformClick();
                Preview(panel, Path.Combine(root,"sources.png"));
                Check(panel.Height == 426 && panel.Controls.Find("url",true)[0].Visible,"edit source inline");
                ((CardAction)panel.Controls["link"]).PerformClick();
                ((CardAction)panel.Controls["question"]).PerformClick();
                Check(((CardAction)panel.Controls["question"]).Active && !((CardAction)panel.Controls["idea"]).Active, "selected category changes");
                var fields = panel.Controls.Find("time", true);
                Check(fields.Length == 1 && fields[0].Text == "1:55", "video time displayed as minutes and seconds");
                panel.Controls.Find("note",true)[0].Text = "新想法 #交互";
                Until(() => panel.Controls.OfType<System.Windows.Forms.Label>().Any(l => l.Text.Contains("已保存")));
                var saved = Json.Deserialize<Dictionary<string,object>>(File.ReadAllText(library));
                Check(((IList)saved["items"]).Count == 1, "typing updates the original card, without Enter");
                Check(File.ReadAllText(library).Contains("\"question\""), "question is saved without a second card");
                Preview(panel, Path.Combine(root,"question.png"));
                panel.Parent = card;
                card.Finish();
                Until(() => card.DialogResult == System.Windows.Forms.DialogResult.OK);
            }
            Check(File.ReadAllText(library).Contains("新想法"), "dismiss keeps saved note");
            string pdf = Path.Combine(root,"示例 · 实验参考文献.pdf");
            File.WriteAllText(pdf,"%PDF-1.7\n%%EOF");
            using (var card = new SaveCard(sample,new Rectangle(5,5,250,140),project,null,1.5f))
            {
                var panel = card.Controls[0];
                panel.Parent = null;
                panel.CreateControl();
                int? page;
                string file = PdfWindow.PathFromAddress(WindowSource.PdfUri(pdf,25),
                    Path.GetFileName(pdf)+" - 个人 - Microsoft\u200b Edge",out page);
                card.Bind(Path.GetFileName(file),"",page.ToString(),file);
                Until(() => panel.Controls.OfType<System.Windows.Forms.Label>().Any(l => l.Text.Contains("已保存")));
                string stored = File.ReadAllText(library);
                var field = panel.Controls.Find("time",true)[0];
                Check(stored.Contains("\"page\":25") && stored.Contains(pdf.Replace('\\','/')) &&
                    field.Text == "25" && field.Visible && field.AccessibleName == "PDF 页码", "PDF card keeps file, physical page and editable page field");
                Preview(panel,Path.Combine(root,"pdf.png"));
                field.Text = "27";
                Until(() => File.ReadAllText(library).Contains("\"page\":27"));
                ((CardAction)panel.Controls["link"]).PerformClick();
                panel.Controls.Find("url",true)[0].Text = Video;
                Until(() => panel.Controls.OfType<System.Windows.Forms.Label>().Any(l => l.Text.Contains("已保存")));
                Check(field.Text.Length == 0 && !File.ReadAllText(library).Contains("\"page\":27"),
                    "replacing PDF source discards page instead of reusing it as video time");
                panel.Parent = card;
                card.Finish();
                Until(() => card.DialogResult == System.Windows.Forms.DialogResult.OK);
            }
            foreach (int percent in new[] {100,125,200})
            {
                using (var card = new SaveCard(sample,new Rectangle(5,5,250,140),project,null,percent/100f))
                {
                    card.Bind("LabWeave · 研究白板", "", "");
                    var panel = card.Controls[0];
                    panel.Parent = null;
                    panel.CreateControl();
                    Until(() => panel.Controls.OfType<System.Windows.Forms.Label>().Any(l => l.Text.Contains("已保存")));
                    Preview(panel,Path.Combine(root,"dialog-"+percent+".png"));
                    Check(panel.Width == percent*4 && panel.Height == percent*22/10, "matched size " + percent);
                    panel.Controls.Find("note",true)[0].Text = "第一行\r\n第二行";
                    Check(panel.Height > percent*22/10, "multi-line note grows at " + percent);
                    panel.Parent = card;
                    card.Finish();
                    Until(() => card.DialogResult == System.Windows.Forms.DialogResult.OK);
                }
            }
        }
        #endif

        [STAThread]
        public static int Main(string[] args)
        {
            #if FLASH_UI_TESTS
            if (WindowSource.Worker(args)) return 0;
            if (args.Length == 4 && args[0] == "--verify-player")
                return WindowSourceTests.VerifyPlayer(Int32.Parse(args[1]),args[2],args[3]);
            if (args.Length == 1 && args[0] == "--probe")
            {
                using (var keys = new Hotkeys(delegate {}))
                {
                    Console.WriteLine("Ctrl+Shift+A register error = " + keys.FailureCode);
                    return keys.Conflict ? 1 : 0;
                }
            }
            if (args.Length == 2 && args[0] == "--sample")
            {
                using (var image = Sample())
                using (var host = new System.Windows.Forms.Form {
                    Text = "LabWeave 截图验证样张", WindowState = System.Windows.Forms.FormWindowState.Maximized,
                    BackgroundImage = image, BackgroundImageLayout = System.Windows.Forms.ImageLayout.Center,
                    BackColor = Color.White
                })
                using (var timer = new System.Windows.Forms.Timer { Interval = 180000 })
                using (var keys = new Hotkeys(delegate {
                    host.Text = "LabWeave · 收到截图快捷键";
                    Capture.Run(Projects.FromSettings(args[1]));
                }))
                {
                    host.Text += " · " + (keys.Conflict ? "快捷键已占用 " + keys.FailureCode : "已注册 Ctrl+Shift+A");
                    timer.Tick += delegate { host.Close(); };
                    timer.Start();
                    System.Windows.Forms.Application.Run(host);
                }
                return 0;
            }
            #endif
            try { return Run(); }
            catch (Exception e)
            {
                Console.WriteLine("FAIL " + e.GetType() + " " + e.Message);
                Console.WriteLine(e.StackTrace);
                return 1;
            }
        }

        private static int Run()
        {
            Console.OutputEncoding = Encoding.UTF8;
            var folder = new DirectoryInfo(AppDomain.CurrentDomain.BaseDirectory);
            if (folder.Name != "lw-tmp" || folder.Parent == null || folder.Parent.Name != ".build")
                throw new InvalidOperationException("Run the test executable from .build/lw-tmp only.");
            string root = Directory.CreateDirectory(Path.Combine(folder.FullName, "flash-tests-" + Guid.NewGuid().ToString("N"))).FullName;
            Console.WriteLine(root);
            CheckMetadata();
            using (var image = Sample())
            {
                #if FLASH_UI_TESTS
                WindowSourceTests.Run(Check);
                AutoFixture(root, image);
                CardStorageTests.Run(root, image, Check);
                PdfStorageTests.Run(root, image, Check);
                PdfWindowTests.Run(root, Check);
                #endif
                string ocr = "";
                try { ocr = FlashOcr.Read(AsPng(image)); }
                catch (Exception ex) { Console.WriteLine("OCR unavailable: " + ex); }
                Console.WriteLine("Windows OCR: " + ocr);
                foreach (int version in new [] { 0, 2, 3 }) SaveFixture(root, version, image, ocr);
                foreach (int version in new [] { 2, 3 }) ChangeFixture(root, version, image);
                ConflictFixture(root, image);
                RejectFixtures(root, image);
                Check(ocr.Contains("PROJECT") || ocr.Replace(" ", "").Contains("灵感记录"), "real Windows OCR recognizes synthetic words");
                if (ocr.Replace(" ", "").Contains("灵感记录"))
                    Check(ocr.Contains("灵感记录"), "Chinese OCR remains searchable without spaces");
            }
            Console.WriteLine("Passed " + passed + " checks");
            return 0;
        }
    }
}
