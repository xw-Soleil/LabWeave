using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace LabWeaveFlash
{
    internal static class PdfStorageTests
    {
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        static IList Entries(string path)
        {
            var library = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
            return (IList)library["items"];
        }

        static Dictionary<string, object> Source(string path, int version, Action<bool, string> check)
        {
            var entries = Entries(path);
            if (entries.Count != 1) throw new Exception("Expected a single capture after editing its PDF source.");
            var card = (Dictionary<string, object>)entries[0];
            var image = (Dictionary<string, object>)((IList)card["images"])[0];
            var source = (Dictionary<string, object>)card["source"];
            check(version == 3 ? Json.Serialize(image["source"]) == Json.Serialize(source) : !image.ContainsKey("source"),
                "PDF edit preserves version-specific image attribution");
            return source;
        }

        static bool Rejected(Action edit)
        {
            try { edit(); }
            catch (FormatException) { return true; }
            catch (InvalidDataException) { return true; }
            catch (IOException) { return true; }
            return false;
        }

        internal static void Run(string root, Bitmap sample, Action<bool, string> check)
        {
            const string synthetic = "%PDF-1.7\n% synthetic test document\n%%EOF";
            foreach (int version in new [] { 2, 3 })
            {
                string project = Directory.CreateDirectory(Path.Combine(root, "pdf" + version)).FullName;
                string folder = Directory.CreateDirectory(Path.Combine(project, ".workbench")).FullName;
                string path = Path.Combine(folder, "灵感库.json");
                File.WriteAllText(path, "{\"version\":" + version + ",\"items\":[]}");
                string inside = Path.Combine(Directory.CreateDirectory(Path.Combine(project, "论文")).FullName, "测试 1.PDF");
                string outside = Path.Combine(Directory.CreateDirectory(project + "-external").FullName, "other.pdf");
                File.WriteAllText(inside, synthetic, Encoding.ASCII);
                File.WriteAllText(outside, synthetic, Encoding.ASCII);
                string id = FlashStorage.Save(project, sample, "", "", "", "", "idea", null, inside.Replace('\\', '/'), 6);
                var source = Source(path, version, check);
                check((string)source["kind"] == "pdf" && (string)source["ref"] == "论文/测试 1.PDF" &&
                    (string)source["title"] == "测试 1.PDF" && (int)source["page"] == 6,
                    "project PDF uses a relative slash path, filename and page number");
                FlashStorage.Update(project, id, "外部文献", "", "", "匹配", "question", null, outside, null);
                source = Source(path, version, check);
                check((string)source["ref"] == outside.Replace('\\', '/') && (string)source["title"] == "外部文献" &&
                    !source.ContainsKey("page"), "external PDF with common folder prefix uses an absolute path and optional page");
                FlashStorage.Update(project, id, "手写链接", "https://example.org/paper", "", "", "idea", null, inside, 4);
                source = Source(path, version, check);
                check((string)source["kind"] == "web" && (string)source["ref"] == "https://example.org/paper" &&
                    !source.ContainsKey("page"), "manual URL takes priority over detected PDF");
                FlashStorage.Update(project, id, "普通窗口", "", "", "", "idea", null, "", null);
                check((string)Source(path, version, check)["kind"] == "other", "empty PDF path retains legacy behavior");
                FlashStorage.Update(project, id, "", "", "", "", "idea", null, inside, 12);
                check((int)Source(path, version, check)["page"] == 12, "add a PDF location to an already saved card");
                var before = File.ReadAllText(path);
                string fake = Path.Combine(project, "fake.pdf");
                File.WriteAllText(fake, "plain text");
                foreach (string invalid in new [] {
                    fake, Path.Combine(project, "missing.pdf"), path, @"..\escape.pdf", @"C:relative.pdf",
                    @"\\invalid.test\share\document.pdf", @"\\?\C:\document.pdf", @"\\.\C:\document.pdf",
                    @"C:\NUL.pdf", inside + ":stream.pdf", Path.Combine(project, "论文", "..", "论文", "测试 1.PDF")
                })
                {
                    check(Rejected(() => FlashStorage.Update(project, id, "", "", "", "", "idea", null, invalid, 1)) &&
                        File.ReadAllText(path) == before, "invalid PDF target cannot overwrite saved location");
                }
                check(Rejected(() => FlashStorage.Save(project, sample, "", "", "", "", "idea", null, inside, 0)) &&
                    Rejected(() => FlashStorage.Update(project, id, "", "", "", "", "idea", null, inside, -1)) &&
                    File.ReadAllText(path) == before, "non-positive PDF page rejected without changing the library");
                FlashStorage.Undo(project, id);
                check(Entries(path).Count == 0 && File.ReadAllText(inside) == synthetic && File.ReadAllText(outside) == synthetic,
                    "undo only the card and never touch either PDF");
            }
        }
    }
}
