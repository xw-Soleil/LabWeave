using System;
using System.Drawing;
using System.Diagnostics;
using System.Threading.Tasks;

namespace LabWeaveFlash
{
    internal static class WindowSourceTests
    {
        #if FLASH_UI_TESTS
        // Optional integration check against one explicitly identified player. Never read
        // the clipboard, capture the screen or write to the user's project.
        internal static int VerifyPlayer(int pid, string title, string expected)
        {
            using (var player = Process.GetProcessById(pid))
            {
                if ((player.ProcessName != "哔哩哔哩" && player.ProcessName != "bilibili") ||
                    player.MainWindowTitle != title || player.MainWindowHandle == IntPtr.Zero) return 2;
                var elapsed = Stopwatch.StartNew();
                var handle = player.MainWindowHandle;
                var result = Task.Run(() => {
                    string url;
                    if (WindowSource.CheckActivePlayer(handle, out url))
                    {
                        Console.WriteLine("Foreground window and selection check");
                        return url;
                    }
                    Console.WriteLine("Direct document check");
                    return WindowSource.Query(handle,pid,title);
                });
                if (!result.Wait(6000)) { Console.WriteLine("Player UIA timeout"); return 3; }
                Console.WriteLine("Bilibili player: {0} in {1} ms",result.Result,elapsed.ElapsedMilliseconds);
                if (result.Result != expected) return 1;
                FlashTests.VerifyStoredVideo(title,result.Result);
                return 0;
            }
        }
        #endif

        public static void Run(Action<bool, string> check)
        {
            const string clip = "www.bilibili.com/video/BV1DJd7YEEdj/";
            const string desktop = "ColorOS 全新交互 AI 一键闪记 - 哔哩哔哩";
            const string page = "ColorOS 全新交互 AI 一键闪记_哔哩哔哩_bilibili";
            const string client = "https://bilipc.bilibili.com/player.html?type=ugc&aid=123&cid=456";
            const string video = client + "&bvid=BV1DJd7YEEdj";
            const string id = "BV1DJd7YEEdj";
            const string launch = "[2026-11-04 18:32:01.100] [info]  (WindowController)       Open player window: " +
                "{\"type\":\"ugc\",\"bvid\":\"BV1DJd7YEEdj\",\"mediaList\":[{\"bvid\":\"BV1234567890\"}]}";
            const string response = "{\"code\":0,\"data\":{\"bvid\":\"BV1DJd7YEEdj\",\"title\":\"ColorOS 全新交互 AI 一键闪记\"}}";
            DateTime now = new DateTime(2026,11,4,18,32,14);
            DateTime start = now.AddHours(-1);
            check(BiliPlayer.Candidate("prefix\n"+launch+"\r\n[info] other",start,now)==id,
                "read only the top-level BV of the player launch");
            check(BiliPlayer.Candidate(launch,now,now)=="" && BiliPlayer.Candidate(launch,start,now.AddDays(1))=="" &&
                BiliPlayer.Candidate(launch,start,now.AddMinutes(-1))=="","reject stale, previous-session and future launches");
            check(BiliPlayer.Candidate(launch+"\n"+launch.Replace("ugc","pgc"),start,now)=="" &&
                BiliPlayer.Candidate(launch.Replace(id,"BV123"),start,now)=="" &&
                BiliPlayer.Candidate(launch.Replace("WindowController","Other"),start,now)=="" &&
                BiliPlayer.Candidate(launch.Substring(0,launch.Length-2),start,now)=="","no fallback to unrelated player records");
            check(BiliPlayer.Confirm(id,desktop,response) == "https://"+clip &&
                BiliPlayer.Confirm(id,"其他视频",response)=="" && BiliPlayer.Confirm("BV1234567890",desktop,response)=="" &&
                BiliPlayer.Confirm(id,desktop,response.Replace(":0",":-400"))=="","require matching BV, title and successful response");
            check(WindowSource.VideoAddress(desktop,page,video + "&page=1&itemId=456&trackId=test&uuid=abc&mediaList=%7B%7D") ==
                "https://" + clip, "turn the actual Windows player URL shape into a clean watch URL");
            check(WindowSource.VideoAddress(desktop,page,video + "&page=3") == "https://" + clip + "?p=3" &&
                WindowSource.VideoAddress(desktop,page,client + "&page=2") == "https://www.bilibili.com/video/av123/?p=2",
                "prefer BV over AV and keep the selected part");
            string normalized, caption, time;
            check(FlashStorage.ParseLink(video + "&page=3&trackId=recommendation&uuid=hidden", out normalized, out caption, out time)
                && normalized == "https://" + clip + "?p=3", "discard client-private fields even for pasted player links");
            check(FlashStorage.WatchAt(normalized,"1:55") == "https://" + clip + "?p=3&t=115",
                "the desktop open action preserves part and uses the edited time");
            check(WindowSource.VideoAddress(desktop,page,video + "&bvid=BV1DJd7YEEdj") == "" &&
                WindowSource.VideoAddress(desktop,page,video + "&page=0") == "" &&
                WindowSource.VideoAddress(desktop,page,video + "&page=2&page=3") == "" &&
                WindowSource.VideoAddress(desktop,page,client + "&bvid=not-a-video") == "", "reject malformed and ambiguous IDs");
            check(WindowSource.VideoAddress(desktop,page,video.Replace("bilipc.bilibili.com","bilipc.bilibili.com.invalid")) == "" &&
                WindowSource.VideoAddress(desktop,page,video.Replace("player.html","home.html")) == "" &&
                WindowSource.VideoAddress(desktop,page,video.Replace("ugc","pgc")) == "" &&
                WindowSource.VideoAddress(desktop,"另一个视频",video) == "", "ignore other pages, recommendations and window changes");
            check(WindowSource.VideoAddress(desktop, page, "https://" + clip + "?p=2&vd_source=abc") ==
                "https://" + clip + "?p=2", "desktop Bilibili matches document title and keeps the part");
            check(WindowSource.VideoAddress(desktop, "其他视频", "https://" + clip) == "" &&
                WindowSource.VideoAddress("哔哩哔哩", "哔哩哔哩", "https://" + clip) == "",
                "no recommendations or generic Bilibili titles");
            check(WindowSource.VideoAddress(desktop, page, "https://www.bilibili.com.e.invalid/video/BV1DJd7YEEdj/") == "" &&
                WindowSource.VideoAddress(desktop, page, "https://www.bilibili.com/?redirect=" + clip) == "" &&
                WindowSource.VideoAddress(desktop, page, "file:///index.html") == "" &&
                WindowSource.VideoAddress(desktop, page, "") == "", "no fabricated Bilibili links");
            check(WindowSource.Normalize(clip + "?p=5&t=115&vd_source=old&share_source=copy_web") ==
                "https://" + clip + "?p=5&t=115", "browser address without scheme keeps video part + time");
            check(WindowSource.Normalize("http://example.org/a#fragment") == "http://example.org/a#fragment",
                "preserve explicit scheme and page anchor");
            check(WindowSource.Normalize("https://example.org/x?access_token=private") == "" &&
                WindowSource.Normalize("https://example.org/#/callback?id_token=example") == "" &&
                WindowSource.Normalize("https://user:password@example.org") == "", "avoid sensitive addresses");
            check(WindowSource.Normalize("chrome://extensions") == "" &&
                WindowSource.Normalize("file:///C:/study.pdf") == "" &&
                WindowSource.Normalize("B站 一键闪记") == "" && WindowSource.Normalize(clip + "…") == "",
                "do not guess links from local URLs, queries or incomplete fields");
            var screen = new Rectangle(-2000, -30, 1900, 1050);
            var inside = new Point(-500, 130);
            var origin = new IntPtr(81);
            check(WindowSource.Matches(origin, origin, false, screen, inside), "origin on left monitor");
            check(WindowSource.Matches(origin, new IntPtr(47), true, screen, inside), "temporary overlay over origin");
            check(!WindowSource.Matches(origin, new IntPtr(48), false, screen, inside) &&
                !WindowSource.Matches(origin, new IntPtr(47), true, screen, new Point(130, 130)) &&
                !WindowSource.Matches(origin, IntPtr.Zero, false, screen, inside), "reject other windows or monitors");
            var delayed = new TaskCompletionSource<string>();
            check(WindowSource.Finish(delayed.Task, 5) == "", "unresponsive browser does not block saving");
            Task.Delay(10).ContinueWith(delegate(Task unused) { delayed.SetResult("https://" + clip); });
            check(WindowSource.Finish(delayed.Task, 1300) == "https://" + clip, "accept UIA result after quick selection");
            check(WindowSource.Finish(null, 10) == "", "non-browser windows need no address");
        }

        public static void Main()
        {
            Run(delegate(bool ok, string name)
            {
                if (!ok) throw new Exception("FAIL " + name);
                Console.WriteLine("PASS " + name);
            });
        }
    }
}
