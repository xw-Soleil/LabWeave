using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace LabWeaveFlash
{
    internal static class BiliPlayer
    {
        const string Marker = "Open player window: ";
        const int MaxTail = 128 * 1024;

        // Only the last player launch in this client session is a candidate. Ignore
        // recommendations and nested playlist entries, and never trust a log line alone.
        internal static string Candidate(string tail, DateTime since, DateTime now)
        {
            int index = tail.LastIndexOf(Marker, StringComparison.Ordinal);
            if (index < 0) return "";
            int start = tail.LastIndexOf('\n', index) + 1;
            int end = tail.IndexOf('\n',index);
            if (end < 0) end = tail.Length;
            string prefix = tail.Substring(start,index-start);
            var match = Regex.Match(prefix,@"^\[([0-9\- :.]{23})\] \[info\]\s+\(WindowController\)\s+$");
            DateTime launched;
            if (!match.Success || !DateTime.TryParseExact(match.Groups[1].Value, "yyyy-MM-dd HH:mm:ss.fff",
                CultureInfo.InvariantCulture,DateTimeStyles.None,out launched) || launched < since.AddSeconds(-1) ||
                launched > now.AddSeconds(2) || launched < now.AddHours(-12)) return "";
            try
            {
                var launch = new JavaScriptSerializer().Deserialize<Launch>(
                    tail.Substring(index+Marker.Length,end-index-Marker.Length));
                return launch != null && launch.type == "ugc" && Regex.IsMatch(launch.bvid ?? "",@"\ABV[0-9A-Za-z]{10}\z")
                    ? launch.bvid : "";
            }
            catch (ArgumentException) { return ""; }
            catch (InvalidOperationException) { return ""; }
        }

        public sealed class Launch { public string type { get; set; } public string bvid { get; set; } }
        public sealed class Video { public string bvid { get; set; } public string title { get; set; } public int videos { get; set; } }
        public sealed class Response { public int code { get; set; } public Video data { get; set; } }

        internal static string Confirm(string id, string title, string response)
        {
            if (!Regex.IsMatch(id ?? "",@"\ABV[0-9A-Za-z]{10}\z")) return "";
            var result = new JavaScriptSerializer().Deserialize<Response>(response);
            if (result == null || result.code != 0 || result.data == null || result.data.bvid != id ||
                String.IsNullOrWhiteSpace(result.data.title)) return "";
            return WindowSource.VideoAddress(title,result.data.title,"https://www.bilibili.com/video/"+id+"/");
        }

        internal static string Lookup(int process, string title)
        {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "bilibili","logs","main.log");
            try
            {
                DateTime since;
                using (var owner = Process.GetProcessById(process)) since = owner.StartTime;
                if (!File.Exists(file) || (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0) return "";
                string tail;
                using (var stream = new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite | FileShare.Delete))
                {
                    stream.Position = Math.Max(0,stream.Length-MaxTail);
                    using (var reader = new StreamReader(stream,Encoding.UTF8)) tail = reader.ReadToEnd();
                }
                string id = Candidate(tail,since,DateTime.Now);
                if (id.Length == 0) return "";
                // No cookies, browser state, window title, notebook path or image leave the device.
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
                var request = (HttpWebRequest)WebRequest.Create("https://api.bilibili.com/x/web-interface/view?bvid="+id);
                request.Timeout = request.ReadWriteTimeout = 2600;
                request.AllowAutoRedirect = false;
                request.UseDefaultCredentials = false;
                request.Referer = "https://www.bilibili.com/";
                request.UserAgent = "LabWeave/0.3 (Windows; screenshot source)";
                request.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream(),Encoding.UTF8))
                {
                    if (response.StatusCode != HttpStatusCode.OK) return "";
                    var body = new char[524288];
                    int size = reader.ReadBlock(body,0,body.Length);
                    return size == body.Length ? "" : Confirm(id,title,new string(body,0,size));
                }
            }
            catch (Exception ex) { Trace.TraceInformation("Player verification: "+ex.GetType().Name); return ""; }
        }
    }
}
