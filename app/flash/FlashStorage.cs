using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web;
using System.Web.Script.Serialization;

namespace LabWeaveFlash
{
    internal static class FlashStorage
    {
        const int MaxBytes = 8388608;
        const int MaxChars = 32 * 1024 * 1024;
        const string ClipPrefix = "LabWeave/1\n";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = MaxChars, RecursionLimit = 40 }; }
        static readonly object WriteGate = new object();
        // Only the helper's recent captures may be edited or undone by its popover.
        sealed class Revision
        {
            public string Library, Fields, Whole;
            public bool CanUndo = true;
        }
        static readonly Dictionary<string, Revision> Recent = new Dictionary<string, Revision>();
        static readonly Queue<string> Order = new Queue<string>();

        public static bool HandleCommand(string[] args)
        {
            if (args.Length != 1 || args[0] != "--ocr") return false;
            try
            {
                using (var input = Console.OpenStandardInput())
                using (var memory = new MemoryStream())
                {
                    byte[] block = new byte[65536];
                    int n;
                    while ((n = input.Read(block, 0, block.Length)) > 0)
                    {
                        if (memory.Length + n > MaxBytes) throw new IOException("Image too large");
                        memory.Write(block, 0, n);
                    }
                    byte[] output = Utf8.GetBytes(FlashOcr.Read(memory.ToArray()));
                    using (var stream = Console.OpenStandardOutput()) stream.Write(output, 0, output.Length);
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.Message);
                Environment.ExitCode = 1;
            }
            return true;
        }

        static string Limit(string text, int n)
        {
            if (String.IsNullOrEmpty(text)) return "";
            if (text.Length <= n) return text;
            return text.Substring(0, char.IsHighSurrogate(text[n-1]) ? n-1 : n);
        }

        internal static bool Site(Uri uri, string domain)
        {
            return uri.Host.Equals(domain, StringComparison.OrdinalIgnoreCase) ||
                uri.Host.EndsWith("." + domain, StringComparison.OrdinalIgnoreCase);
        }

        static int Seconds(string time)
        {
            if (!Regex.IsMatch(time, @"^(?:\d{1,4}:)?\d{1,7}(?::\d{1,2})?$", RegexOptions.CultureInvariant))
                throw new FormatException("时间点请填写秒数或 分:秒。");
            int seconds = 0;
            string[] groups = time.Split(':');
            for (int i = 0; i < groups.Length; i++)
            {
                int value = Int32.Parse(groups[i], CultureInfo.InvariantCulture);
                if (i > 0 && value > 59) throw new FormatException("秒和小时后的分钟应小于 60。");
                seconds = checked(seconds * 60 + value);
            }
            return seconds;
        }

        internal static string WatchAt(string url, string time)
        {
            Uri uri;
            var clean = Address(url,out uri);
            if (!Site(uri,"bilibili.com") || !uri.AbsolutePath.StartsWith("/video/") || String.IsNullOrWhiteSpace(time))
                return clean;
            var query = HttpUtility.ParseQueryString(uri.Query);
            query["t"] = Seconds(time.Trim()).ToString(CultureInfo.InvariantCulture);
            return new UriBuilder(uri) { Query = query.ToString() }.Uri.AbsoluteUri;
        }

        static string Address(string value, out Uri uri)
        {
            value = value.Trim();
            if (value.Length > 8192 || !Uri.TryCreate(value, UriKind.Absolute, out uri) ||
                (uri.Scheme != "https" && uri.Scheme != "http") || uri.UserInfo != "" || String.IsNullOrEmpty(uri.Host))
                throw new FormatException("请核对网址，仅支持 http 或 https。也可以清空网址，保留窗口标题。");
            if (uri.Host == "bilipc.bilibili.com")
            {
                string watch = WindowSource.PlayerLink(uri);
                if (watch.Length == 0) throw new FormatException("未识别到当前视频，请核对哔哩哔哩链接。");
                uri = new Uri(watch);
            }
            var query = HttpUtility.ParseQueryString(uri.Query);
            var fragment = HttpUtility.ParseQueryString(uri.Fragment.TrimStart('#').Replace('?', '&').Replace('#', '&'));
            foreach (string key in query.AllKeys.Concat(fragment.AllKeys))
                if (key != null && Regex.IsMatch(key, @"^(access_token|refresh_token|id_token|auth|token|password|secret|api_key|signature|x-amz-signature)$", RegexOptions.IgnoreCase))
                    throw new FormatException("链接含访问凭据，请删除敏感参数，或清空网址再保存。");
            if (Site(uri, "bilibili.com") && uri.AbsolutePath.StartsWith("/video/"))
            {
                foreach (string key in new [] { "vd_source", "spm_id_from", "share_source", "share_medium", "share_session_id" })
                    query.Remove(key);
                uri = new UriBuilder(uri) { Query = query.ToString() }.Uri;
            }
            return uri.AbsoluteUri;
        }

        public static bool ParseLink(string input, out string url, out string title, out string time)
        {
            title = url = time = "";
            if (String.IsNullOrWhiteSpace(input) || input.Length > 20000) return false;
            input = input.Trim().Replace("\r\n", "\n");
            try
            {
                if (input.StartsWith(ClipPrefix, StringComparison.Ordinal))
                {
                    var clip = Json().Deserialize<Dictionary<string, object>>(input.Substring(ClipPrefix.Length));
                    if (clip == null || !clip.ContainsKey("url") || !clip.ContainsKey("title")) return false;
                    title = Limit(clip["title"] as string, 512);
                    if (clip.ContainsKey("time") && clip["time"] is int && (int)clip["time"] >= 0)
                        time = clip["time"].ToString();
                    input = clip["url"] as string;
                    if (String.IsNullOrWhiteSpace(input)) return false;
                }
                else
                {
                    var match = Regex.Match(input.Replace(@"\:", ":").Replace(@"\.", "."), @"https?://[^\s<>""【】]+", RegexOptions.IgnoreCase);
                    if (!match.Success) return false;
                    if (match.Index > 0) title = Limit(input.Substring(0, match.Index).Trim(' ', '【', '】', '\n', '\r'), 512);
                    input = match.Value;
                }
                Uri uri;
                url = Address(input, out uri);
                if (time == "" && (Site(uri,"bilibili.com") || Site(uri,"youtube.com") || Site(uri,"youtu.be")))
                {
                    var query = HttpUtility.ParseQueryString(uri.Query);
                    string start = (query["t"] ?? query["start"] ?? "").TrimEnd('s');
                    if (Regex.IsMatch(start, @"^\d{1,7}$")) time = start;
                }
                return true;
            }
            catch (Exception ex)
            {
                if (!(ex is ArgumentException || ex is InvalidOperationException || ex is FormatException)) throw;
                title = url = time = "";
                return false;
            }
        }

        static string VideoTitle(string name)
        {
            string clean = Regex.Replace(name ?? "", @"\s*[-_·|]\s*(哔哩哔哩|bilibili).*?$", "", RegexOptions.IgnoreCase);
            return Regex.Replace(clean.Trim('【','】',' '), @"\s+", " ");
        }

        // Only a unique, exact title match is useful in the Bilibili client. A previous
        // capture's playback time cannot describe the current frame.
        internal static string MatchVideo(string project, string title, string references)
        {
            if (String.IsNullOrEmpty(title) || !Regex.IsMatch(title, "哔哩哔哩|bilibili", RegexOptions.IgnoreCase)) return "";
            var expected = VideoTitle(title);
            if (expected.Length < 5 || expected == title) return "";
            var found = new HashSet<string>();
            Action<string,string> accept = delegate(string caption, string value) {
                if (VideoTitle(caption) != expected) return;
                Uri uri;
                if (!Uri.TryCreate(value, UriKind.Absolute, out uri) || !Site(uri,"bilibili.com")) return;
                var path = Regex.Match(uri.AbsolutePath, @"^/video/(BV[A-Za-z0-9]{10}|av\d+)/?$");
                if (!path.Success) return;
                string p = HttpUtility.ParseQueryString(uri.Query)["p"] ?? "";
                found.Add("https://www.bilibili.com/video/" + path.Groups[1].Value + "/" +
                    (Regex.IsMatch(p, @"^[1-9]\d*$") && p != "1" ? "?p=" + p : ""));
            };
            if (File.Exists(references) && new FileInfo(references).Length < 1024 * 1024)
                foreach (string line in File.ReadLines(references, Utf8))
                {
                    string address, name, at;
                    if (ParseLink(line, out address, out name, out at)) accept(name, address);
                }
            var raw = Existing(Path.Combine(project, ".workbench", "灵感库.json"));
            if (!String.IsNullOrEmpty(raw))
            {
                System.Collections.IList entries;
                int start;
                CheckLibrary(raw, out entries, out start);
                foreach (Dictionary<string,object> card in entries)
                {
                    object source, label, link;
                    if (!card.TryGetValue("source",out source)) continue;
                    var data = source as Dictionary<string,object>;
                    if (data != null && data.TryGetValue("title",out label) && data.TryGetValue("ref",out link))
                        accept(label as string,link as string);
                }
            }
            return found.Count == 1 ? found.First() : "";
        }

        static void ValidateSize(Image image)
        {
            if (image == null || (long) image.Width * image.Height > 25000000)
                throw new InvalidDataException("请选择较小的截图区域。");
        }

        static void RequireLocal(string path)
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("请使用普通的项目目录和文件，不要使用符号链接或联接。");
        }

        static void EnsureDirectory(string path)
        {
            Directory.CreateDirectory(path);
            RequireLocal(path);
        }

        static string Existing(string path)
        {
            if (!File.Exists(path)) return null;
            RequireLocal(path);
            if (new FileInfo(path).Length > MaxChars) throw new IOException("灵感库过大，已停止写入。");
            return File.ReadAllText(path, Utf8);
        }

        // Preserve the existing JSON verbatim, including fields introduced by newer clients.
        static int CheckLibrary(string text, out System.Collections.IList entries, out int insertAt)
        {
            var doc = Json().Deserialize<Dictionary<string, object>>(text);
            if (doc == null || !doc.ContainsKey("version") || !(doc["version"] is int) ||
                !doc.ContainsKey("items") || !(doc["items"] is System.Collections.IList))
                throw new InvalidDataException("灵感库无法识别，未覆盖原文件。");
            int version = (int)doc["version"];
            if (version < 1 || version > 3) throw new InvalidDataException("不兼容的灵感库版本，未覆盖原文件。");
            entries = (System.Collections.IList)doc["items"];
            var identifiers = new HashSet<string>();
            foreach (var entry in entries)
            {
                var item = entry as Dictionary<string, object>;
                if (item == null || !new[] {"id", "text", "kind", "createdAt", "updatedAt"}.All(k => item.ContainsKey(k) && item[k] is string)
                    || !new[] {"idea","question","todo"}.Contains((string)item["kind"])
                    || String.IsNullOrEmpty((string)item["id"]) || !identifiers.Add((string)item["id"]))
                    throw new InvalidDataException("灵感库包含损坏的记录，未覆盖原文件。");
            }
            var header = Regex.Match(text, @"^\s*\{\s*(?:""version""\s*:\s*[1-3]\s*,\s*)?""items""\s*:\s*\[");
            if (!header.Success) throw new InvalidDataException("灵感库格式不符合预期，未覆盖原文件。");
            insertAt = header.Length;
            return version;
        }

        static void WriteNew(string path, byte[] bytes)
        {
            using (var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(bytes, 0, bytes.Length);
                file.Flush(true);
            }
        }

        static string Project(string root)
        {
            if (String.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) throw new IOException("请选择已有的项目文件夹。");
            root = Path.GetFullPath(root);
            RequireLocal(root);
            return Path.Combine(root, ".workbench");
        }

        internal static string VerifiedPdfPath(string path)
        {
            // Check the raw path before Windows normalizes traversal, device aliases or alternate streams.
            if (!Regex.IsMatch(path, @"^[A-Za-z]:[\\/]") || !path.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase))
                throw new FormatException("请使用本机 PDF 文件的完整路径。");
            foreach (string segment in path.Substring(3).Split('\\', '/'))
            {
                if (segment.Length == 0 || segment.EndsWith(".") || segment.EndsWith(" ") ||
                    segment.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                    Regex.IsMatch(segment, @"^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *(?:\.|$)",
                        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                    throw new FormatException("PDF 路径包含无效目录或设备名。");
            }
            string full = Path.GetFullPath(path);
            var drive = new DriveInfo(Path.GetPathRoot(full));
            if (drive.DriveType == DriveType.Network || drive.DriveType == DriveType.Unknown || !drive.IsReady)
                throw new IOException("请使用可访问的本地磁盘上的 PDF。");
            // Resolve from the volume down so a directory link cannot lead the file read to a network share.
            string current = drive.Name;
            foreach (string part in full.Substring(current.Length).Split('\\'))
            {
                current = Path.Combine(current, part);
                RequireLocal(current);
            }
            byte[] header = new byte[1024];
            using (var file = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                int read = file.Read(header, 0, header.Length);
                if (!Encoding.ASCII.GetString(header, 0, read).Contains("%PDF-"))
                    throw new InvalidDataException("文件内容无法识别为 PDF，请核对出处。");
            }
            return full;
        }

        static Dictionary<string, object> PdfSource(string root, string path, int? page, string title)
        {
            if (page.HasValue && page.Value <= 0) throw new FormatException("PDF 页码应为正整数。");
            string full = VerifiedPdfPath(path);
            string prefix = Path.GetFullPath(root).TrimEnd('\\', '/') + "\\";
            string reference = full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) ? full.Substring(prefix.Length) : full;
            var source = new Dictionary<string, object> {
                { "kind", "pdf" }, { "ref", reference.Replace('\\', '/') },
                { "title", title.Length > 0 ? title : Path.GetFileName(full) }
            };
            if (page.HasValue) source["page"] = page.Value;
            return source;
        }

        static void Details(Dictionary<string, object> card, string title, string url, string time, string text,
            string root, string pdfPath, int? page)
        {
            title = Limit((title ?? "").Trim(), 512);
            url = (url ?? "").Trim();
            time = (time ?? "").Trim();
            var source = new Dictionary<string, object> { {"kind","other"}, {"title",title}, {"ref",""} };
            if (url != "")
            {
                string cleaned, sharedTitle, position;
                if (ParseLink(url, out cleaned, out sharedTitle, out position))
                {
                    url = cleaned;
                    if (title.Length == 0) source["title"] = sharedTitle;
                    if (time.Length == 0) time = position;
                }
                Uri uri;
                source["ref"] = Address(url, out uri);
                bool video = Site(uri,"bilibili.com") || Site(uri,"youtu.be") || Site(uri,"youtube.com") || Site(uri,"vimeo.com") || Site(uri,"douyin.com");
                source["kind"] = video ? "video" : "web";
                if (time != "") source["time"] = Seconds(time);
            }
            else if (!String.IsNullOrWhiteSpace(pdfPath)) source = PdfSource(root, pdfPath, page, title);
            else if (time != "") throw new FormatException("记录时间点前请填写视频链接。");
            else if (title == "") source = null;
            var tags = new List<string>();
            string raw = (text ?? "").Trim();
            var endTags = Regex.Match(raw, @"(?:^|\s)(?:#[\p{L}\p{N}_+./-]{1,40}\s*)+$");
            string thought = Regex.Replace(raw, @"(?<!\S)#([\p{L}\p{N}_+./-]{1,40})(?=\s|$)", m => {
                var tag = m.Groups[1].Value.Trim('/');
                if (tag == "" || Regex.IsMatch(tag, @"^\d+$")) return m.Value;
                if (!tags.Contains(tag, StringComparer.OrdinalIgnoreCase)) tags.Add(tag);
                return endTags.Success && m.Index >= endTags.Index ? "" : m.Value.Substring(1);
            }).Trim();
            card["text"] = thought;
            card["tags"] = tags;
            if (source == null) card.Remove("source");
            else card["source"] = source;
        }

        public static string Save(string root, Bitmap image, string title, string url, string time, string text)
        {
            return Save(root, image, title, url, time, text, "idea", null);
        }

        sealed class Attachment
        {
            public string Name;
            public byte[] Bytes;
            public Dictionary<string, object> Picture;
        }

        static Attachment Encode(Bitmap image)
        {
            ValidateSize(image);
            byte[] bytes;
            using (var file = new MemoryStream())
            {
                image.Save(file, ImageFormat.Png);
                if (file.Length > MaxBytes) throw new InvalidDataException("无损截图超过 8 MB，请缩小选区。");
                bytes = file.ToArray();
            }
            string name;
            using (var sha = SHA256.Create())
                name = BitConverter.ToString(sha.ComputeHash(bytes), 0, 16).Replace("-", "").ToLowerInvariant() + ".png";
            return new Attachment {
                Name = name, Bytes = bytes,
                Picture = new Dictionary<string,object> {
                    {"path",".workbench/灵感库附件/" + name}, {"width", image.Width}, {"height", image.Height}, {"alt", ""}
                }
            };
        }

        static void CheckOptions(string kind, Bitmap[] extra)
        {
            if (kind != "idea" && kind != "question" && kind != "todo")
                throw new FormatException("请选择想法、疑问或待办。");
            if (extra != null && extra.Length > 8)
                throw new InvalidDataException("每条灵感含截图最多保存 9 张图片。");
        }

        static void Attach(Dictionary<string, object> card, Attachment[] extra)
        {
            if (extra == null) return;
            var images = (System.Collections.IList)card["images"];
            var first = (Dictionary<string, object>)images[0];
            var next = new List<Dictionary<string, object>> { first };
            var used = new HashSet<string> { (string)first["path"] };
            foreach (var attachment in extra)
            {
                var path = (string)attachment.Picture["path"];
                if (!used.Add(path)) continue;
                // Keep a retained image's OCR, source and any fields from a newer client.
                var existing = images.Cast<Dictionary<string, object>>().FirstOrDefault(p => (string)p["path"] == path);
                next.Add(existing ?? attachment.Picture);
            }
            card["images"] = next;
        }

        static void StorePng(string media, Attachment attachment)
        {
            string png = Path.Combine(media, attachment.Name);
            if (File.Exists(png))
            {
                RequireLocal(png);
                if (new FileInfo(png).Length != attachment.Bytes.Length || !File.ReadAllBytes(png).SequenceEqual(attachment.Bytes))
                    throw new IOException("同名图片内容已改变，未覆盖原图。");
            }
            else WriteNew(png, attachment.Bytes);
        }

        public static string Save(string root, Bitmap image, string title, string url, string time, string text,
            string kind, Bitmap[] extra)
        {
            return Save(root, image, title, url, time, text, kind, extra, null, null);
        }

        public static string Save(string root, Bitmap image, string title, string url, string time, string text,
            string kind, Bitmap[] extra, string pdfPath, int? page)
        {
            string folder = Project(root);
            CheckOptions(kind, extra);
            var card = new Dictionary<string, object> { { "kind", kind } };
            Details(card, title, url, time, text, root, pdfPath, page);
            var capture = Encode(image);
            var attachments = extra == null ? null : extra.Select(Encode).ToArray();
            string ocr = "";
            try { ocr = FlashOcr.Read(capture.Bytes); }
            catch (Exception ex) { System.Diagnostics.Trace.TraceWarning("OCR unavailable: " + ex.Message); }
            lock (WriteGate) return Insert(folder, capture, attachments, ocr, card);
        }

        static string Insert(string folder, Attachment capture, Attachment[] extra, string ocr, Dictionary<string, object> card)
        {
            string media = Path.Combine(folder, "灵感库附件");
            string library = Path.Combine(folder, "灵感库.json");
            EnsureDirectory(folder);
            string old = Existing(library);
            string original = String.IsNullOrWhiteSpace(old) ? "{\"version\":2,\"items\":[]}" : old;
            int insertAt;
            System.Collections.IList entries;
            int version = CheckLibrary(original, out entries, out insertAt);
            string now = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
            string id = Guid.NewGuid().ToString();
            var picture = capture.Picture;
            picture["alt"] = version < 3 ? ocr : "";
            if (version == 3)
            {
                if (card.ContainsKey("source")) picture["source"] = card["source"];
                picture["ocr"] = ocr;
            }
            card["id"] = id;
            card["createdAt"] = card["updatedAt"] = now;
            card["images"] = new [] { picture };
            Attach(card, extra);
            card["links"] = card["placed"] = new string[0];
            card["done"] = card["forAi"] = false;
            card["author"] = "user";
            string updated = original.Insert(insertAt, "\n    " + Json().Serialize(card) + (entries.Count > 0 ? "," : "\n  "));
            CheckResult(updated, entries.Count + 1);
            EnsureDirectory(media);
            StorePng(media, capture);
            if (extra != null) foreach (var attachment in extra) StorePng(media, attachment);
            var saved = Stamp(library, card);
            Publish(library, old, updated);
            Recent[id] = saved;
            Order.Enqueue(id);
            if (Order.Count > 128) Recent.Remove(Order.Dequeue());
            return id;
        }

        static void CheckResult(string updated, int expected)
        {
            if (Utf8.GetByteCount(updated) > MaxChars) throw new IOException("灵感库超过大小限制，未写入。");
            System.Collections.IList entries;
            int at;
            CheckLibrary(updated, out entries, out at);
            if (entries.Count != expected) throw new IOException("灵感条数校验失败，未写入。");
        }

        static void Publish(string library, string old, string updated)
        {
            string temp = Path.Combine(Path.GetDirectoryName(library), ".flash-" + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                WriteNew(temp, Utf8.GetBytes(updated));
                if (Existing(library) != old) throw new IOException("保存时灵感库发生变更，请再保存一次。");
                if (old == null) File.Move(temp, library);
                else File.Replace(temp, library, null);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        static object Canonical(object value)
        {
            var record = value as Dictionary<string, object>;
            if (record != null)
            {
                var sorted = new SortedDictionary<string, object>(StringComparer.Ordinal);
                foreach (var pair in record) sorted[pair.Key] = Canonical(pair.Value);
                return sorted;
            }
            var list = value as System.Collections.IList;
            return list == null ? value : list.Cast<object>().Select(Canonical).ToArray();
        }

        static string Digest(object value)
        {
            using (var sha = SHA256.Create())
                return Convert.ToBase64String(sha.ComputeHash(Utf8.GetBytes(Json().Serialize(Canonical(value)))));
        }

        static Revision Stamp(string library, Dictionary<string, object> card)
        {
            object tags, source, images, done;
            card.TryGetValue("tags", out tags);
            card.TryGetValue("source", out source);
            card.TryGetValue("images", out images);
            card.TryGetValue("done", out done);
            return new Revision {
                Library = library,
                Fields = Digest(new object[] { card["createdAt"], card["text"], tags, source, card["kind"], done, images }),
                Whole = Digest(card)
            };
        }

        // Scan only the validated top-level items array. Keeping the raw spans avoids reformatting
        // unrelated cards or normalizing unknown values in their JSON when one capture changes.
        static string Splice(string original, int offset, int index, int count, string replacement)
        {
            int previousComma = -1;
            for (int at = 0; at <= index; at++)
            {
                while (offset < original.Length && Char.IsWhiteSpace(original[offset])) offset++;
                if (offset >= original.Length || original[offset] != '{') break;
                int start = offset, depth = 0;
                bool quoted = false;
                do
                {
                    char c = original[offset++];
                    if (quoted && c == '\\') offset++;
                    else if (c == '"') quoted = !quoted;
                    else if (!quoted && c == '{') depth++;
                    else if (!quoted && c == '}') depth--;
                } while (depth > 0 && offset < original.Length);
                if (depth != 0 || quoted) break;
                int end = offset;
                while (offset < original.Length && Char.IsWhiteSpace(original[offset])) offset++;
                bool more = at + 1 < count;
                if (offset >= original.Length || original[offset] != (more ? ',' : ']')) break;
                if (at == index)
                {
                    if (replacement == null)
                    {
                        if (more) end = offset + 1;
                        else if (previousComma >= 0) start = previousComma;
                    }
                    return original.Substring(0, start) + replacement + original.Substring(end);
                }
                previousComma = offset++;
            }
            throw new InvalidDataException("灵感条目位置不明确，未写入。");
        }

        public static void Update(string root, string id, string title, string url, string time, string text)
        {
            lock (WriteGate) Change(root, id, false, title, url, time, text, null, null);
        }

        public static void Update(string root, string id, string title, string url, string time, string text,
            string kind, Bitmap[] extra)
        {
            Update(root, id, title, url, time, text, kind, extra, null, null);
        }

        public static void Update(string root, string id, string title, string url, string time, string text,
            string kind, Bitmap[] extra, string pdfPath, int? page)
        {
            CheckOptions(kind, extra);
            var attachments = extra == null ? null : extra.Select(Encode).ToArray();
            lock (WriteGate) Change(root, id, false, title, url, time, text, kind, attachments, pdfPath, page);
        }

        public static void Undo(string root, string id)
        {
            lock (WriteGate) Change(root, id, true, null, null, null, null, null, null);
        }

        static void Change(string root, string id, bool undo, string title, string url, string time, string text,
            string kind, Attachment[] extra, string pdfPath = null, int? page = null)
        {
            string folder = Project(root);
            string library = Path.Combine(folder, "灵感库.json");
            Revision previous;
            if (String.IsNullOrEmpty(id) || !Recent.TryGetValue(id, out previous) ||
                !String.Equals(previous.Library, library, StringComparison.OrdinalIgnoreCase))
                throw new IOException("这条闪记已关闭，请在原项目的灵感库中查看。");
            RequireLocal(folder);
            string original = Existing(library);
            if (original == null) throw new IOException("灵感库已被移走，未写入。");
            System.Collections.IList entries;
            int insertAt;
            int version = CheckLibrary(original, out entries, out insertAt);
            for (int index = 0; index < entries.Count; index++)
            {
                var card = (Dictionary<string, object>)entries[index];
                if ((string)card["id"] != id) continue;
                var current = Stamp(library, card);
                bool canUndo = previous.CanUndo && previous.Whole == current.Whole;
                if (undo ? !canUndo : previous.Fields != current.Fields)
                    throw new IOException("这条闪记已在其他地方编辑，已保留更改，请在灵感库中继续。");
                if (!undo)
                {
                    object oldSource, images;
                    card.TryGetValue("source", out oldSource);
                    Details(card, title, url, time, text, root, pdfPath, page);
                    if (kind != null)
                    {
                        card["kind"] = kind;
                        if (kind != "todo") card["done"] = false;
                    }
                    Attach(card, extra);
                    if (version == 3 && card.TryGetValue("images", out images) && images is System.Collections.IList)
                    {
                        var list = (System.Collections.IList)images;
                        var image = list.Count > 0 ? list[0] as Dictionary<string, object> : null;
                        object origin;
                        if (image != null && Digest(image.TryGetValue("source", out origin) ? origin : null) == Digest(oldSource))
                        {
                            if (card.ContainsKey("source")) image["source"] = card["source"];
                            else image.Remove("source");
                        }
                    }
                    card["updatedAt"] = DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture);
                }
                var next = undo ? null : Stamp(library, card);
                if (next != null) next.CanUndo = canUndo;
                string updated = Splice(original, insertAt, index, entries.Count, undo ? null : Json().Serialize(card));
                CheckResult(updated, entries.Count - (undo ? 1 : 0));
                if (extra != null && extra.Length > 0)
                {
                    string media = Path.Combine(folder, "灵感库附件");
                    EnsureDirectory(media);
                    foreach (var attachment in extra) StorePng(media, attachment);
                }
                Publish(library, original, updated);
                if (undo) Recent.Remove(id);
                else Recent[id] = next;
                return;
            }
            throw new IOException("这条闪记已被删除，未重新创建。");
        }
    }
}
