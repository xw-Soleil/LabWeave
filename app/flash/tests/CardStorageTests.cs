using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;

namespace LabWeaveFlash
{
    internal static class CardStorageTests
    {
        static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

        static Dictionary<string, object> Card(string path)
        {
            var document = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
            var records = (IList)document["items"];
            if (records.Count != 1) throw new Exception("Edits must reuse the initial capture.");
            return (Dictionary<string, object>)records[0];
        }

        static bool Rejects<T>(Action action) where T : Exception
        {
            try { action(); }
            catch (T) { return true; }
            return false;
        }

        internal static void Run(string root, Bitmap sample, Action<bool, string> check)
        {
            var extras = Enumerable.Range(1, 8).Select(n => new Bitmap(20 + n, 15)).ToArray();
            try
            {
                foreach (int version in new [] { 2, 3 })
                {
                    string project = Directory.CreateDirectory(Path.Combine(root, "attachments-" + version)).FullName;
                    string folder = Directory.CreateDirectory(Path.Combine(project, ".workbench")).FullName;
                    string path = Path.Combine(folder, "灵感库.json");
                    File.WriteAllText(path, "{\"version\":" + version + ",\"items\":[]}");
                    string id = FlashStorage.Save(project, sample, "截图", "", "", "问题 #实验", "question",
                        new [] { sample, extras[0], extras[0] });
                    var card = Card(path);
                    var images = (IList)card["images"];
                    check((string)card["kind"] == "question" && images.Count == 2 && (string)card["id"] == id,
                        "question with duplicate screenshot and duplicate attachment deduplicates by content");
                    var capture = (Dictionary<string, object>)images[0];
                    var other = (Dictionary<string, object>)images[1];
                    string firstPath = (string)capture["path"];
                    string extraPath = Path.Combine(project, (string)other["path"]);
                    check((int)capture["width"] == sample.Width && (int)other["width"] == extras[0].Width &&
                        extraPath.EndsWith(".png") && File.Exists(extraPath) && File.Exists(Path.Combine(project, firstPath)),
                        "first capture and added PNG stored in order");
                    var modified = File.GetLastWriteTimeUtc(extraPath);
                    FlashStorage.Update(project, id, "截图", "", "", "下次测量 #计划", "todo", null);
                    var todo = Card(path);
                    check((string)todo["kind"] == "todo" && !(bool)todo["done"] && Json.Serialize(todo["images"]) == Json.Serialize(images)
                        && File.GetLastWriteTimeUtc(extraPath) == modified, "typing or switching kind leaves attachments intact");
                    FlashStorage.Update(project, id, "截图", "", "", "修改待办内容");
                    check((string)Card(path)["kind"] == "todo", "legacy edit preserves a newly chosen kind");
                    FlashStorage.Update(project, id, "来源", "https://example.org/", "", "思路", "idea", extras);
                    var expanded = Card(path);
                    var all = (IList)expanded["images"];
                    var primary = (Dictionary<string, object>)all[0];
                    check((string)expanded["kind"] == "idea" && all.Count == 9 && firstPath == (string)primary["path"],
                        "eight attachments plus original screenshot supported");
                    if (version == 3)
                        check((string)((Dictionary<string, object>)primary["source"])["ref"] == "https://example.org/" &&
                            !((Dictionary<string, object>)all[1]).ContainsKey("source"), "only the original capture follows source edits");
                    var before = File.ReadAllText(path);
                    check(Rejects<InvalidDataException>(() => FlashStorage.Update(project, id, "", "", "", "", "idea", new Bitmap[9]))
                        && Rejects<InvalidDataException>(() => FlashStorage.Update(project, id, "", "", "", "", "idea", new Bitmap[] { null }))
                        && Rejects<FormatException>(() => FlashStorage.Update(project, id, "", "", "", "", "wrong", null))
                        && Rejects<FormatException>(() => FlashStorage.Save(project, sample, "", "", "", "", "wrong", null))
                        && File.ReadAllText(path) == before, "invalid kind, invalid photo or excessive image count cannot corrupt the library");
                    FlashStorage.Update(project, id, "来源", "", "", "删附图", "idea", new Bitmap[0]);
                    var kept = (IList)Card(path)["images"];
                    check(kept.Count == 1 && (string)((Dictionary<string, object>)kept[0])["path"] == firstPath &&
                        File.Exists(extraPath), "empty list removes only the additional references, retaining PNG assets");
                    FlashStorage.Undo(project, id);
                    var after = Json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path));
                    check(((IList)after["items"]).Count == 0 && File.Exists(extraPath), "undo keeps shared attachments");
                    id = FlashStorage.Save(project, sample, "", "", "", "", "question", new [] { extras[0] });
                    var external = File.ReadAllText(path).Replace("\"question\"", "\"idea\"");
                    File.WriteAllText(path, external);
                    check(Rejects<IOException>(() => FlashStorage.Update(project, id, "", "", "", "", "todo", null)) &&
                        File.ReadAllText(path) == external, "refuse concurrent kind changes");
                    external = external.Replace("\"idea\"", "\"question\"").Replace("\"width\":21,", "\"width\":17,");
                    File.WriteAllText(path, external);
                    check(Rejects<IOException>(() => FlashStorage.Update(project, id, "", "", "", "", "todo", new Bitmap[0])) &&
                        File.ReadAllText(path) == external, "refuse concurrent image changes");
                }
            }
            finally
            {
                foreach (var image in extras) image.Dispose();
            }
        }
    }
}
