using System;
using System.IO;
using System.Text;

namespace LabWeaveFlash
{
    internal static class PdfWindowTests
    {
        internal static void Run(string root, Action<bool, string> check)
        {
            const string header = "%PDF-1.7\n% synthetic page source\n%%EOF";
            string folder = Directory.CreateDirectory(Path.Combine(root, "pdf-window")).FullName;
            string name = "中文 + 空格(三合一).PDF";
            string file = Path.Combine(folder, name);
            string title = name + " - 个人 - Microsoft Edge";
            string address = "file:///" + folder.Replace('\\', '/') + "/" + Uri.EscapeDataString(name);
            File.WriteAllText(file, header, Encoding.ASCII);
            int? page;
            check(PdfWindow.ToolbarPage("25 / 77",77)==25 && PdfWindow.ToolbarPage("25／77",77)==25 &&
                PdfWindow.ToolbarPage("第 25 页 共 77 页",77)==25 && PdfWindow.ToolbarPage("25 of 77",77)==25,
                "physical page counters in Edge and Chromium");
            check(PdfWindow.ToolbarPage("25 / 76",77)==null && PdfWindow.ToolbarPage("25 / 77\n26 / 77",77)==null &&
                PdfWindow.ToolbarPage("25 / 23",23)==null && PdfWindow.ToolbarPage("0 / 77",77)==null &&
                PdfWindow.ToolbarPage("19:25 / 77",77)==null && PdfWindow.ToolbarPage("21",77)==null,
                "no incorrect, ambiguous, unconfirmed or out-of-range page");
            foreach (string raw in new[] { file, file.Replace('\\', '/'), "file:///" + file.Replace('\\', '/'),
                file.Replace(" ", "%20"), address, address.Replace("file:///", "FILE:/") })
            {
                check(PdfWindow.PathFromAddress(raw, title, out page) == file && page == null,
                    "Edge local PDF accepts unicode, native paths, spaces, literal plus and escaped URI");
            }
            check(PdfWindow.PathFromAddress(address + "?page=4#zoom=150&Page=25", "文档标题 - Microsoft Edge", out page)
                    == file && page == 25, "fragment page is distinct from query parameters and document metadata");
            check(PdfWindow.PathFromAddress(file + "#page=12&zoom=75", title, out page) == file && page == 12,
                "drive path may include a navigation fragment");
            foreach (string suffix in new[] { "?page=2", "#25", "#page=", "#page=0", "#page=-1", "#page=2.5",
                "#page=2147483648", "#page=3&page=5", "#page=3%00", "#page=3#page=9", "#notpage=25" })
            {
                check(PdfWindow.PathFromAddress(address + suffix, title, out page) == file && page == null,
                    "invalid, ambiguous or unrelated navigation does not invent a page");
            }
            string hashName = "第#1页%20+.pdf";
            string hash = Path.Combine(folder, hashName);
            File.WriteAllText(hash, header, Encoding.ASCII);
            string hashUri = "file:///" + folder.Replace('\\', '/') + "/" + Uri.EscapeDataString(hashName);
            check(PdfWindow.PathFromAddress(hashUri + "#page=7", hashName, out page) == hash && page == 7 &&
                PdfWindow.PathFromAddress(hash + "#page=9", hashName, out page) == hash && page == 9,
                "literal hash and percent signs survive a single decoding pass");
            string ambiguous = Path.Combine(folder, name.Replace(" ", "%20"));
            File.WriteAllText(ambiguous, header, Encoding.ASCII);
            check(PdfWindow.PathFromAddress(ambiguous, "", out page) == "" && page == null,
                "ambiguous drive paths do not choose between encoded and literal file names");
            check(PdfWindow.PathFromAddress(address + "#page=25", "other.pdf - Microsoft Edge", out page) == "" &&
                page == null, "contradictory tab filename invalidates both path and page");
            string fake = Path.Combine(folder, "fake.pdf");
            string other = Path.Combine(folder, "document.txt");
            File.WriteAllText(fake, "not a PDF", Encoding.ASCII);
            File.WriteAllText(other, header, Encoding.ASCII);
            foreach (string invalid in new[] { null, "", fake, other, Path.Combine(folder, "missing.pdf"),
                @"\\invalid.test\folder\file.pdf", "file://invalid.test/folder/file.pdf", "file:////invalid.test/share/a.pdf",
                @"\\?\" + file, @"\\.\" + file, "https://example.org/file.pdf", "file://" + file,
                name, @"C:relative.pdf", file + ":stream.pdf", file + "\n", file + "\0",
                Path.Combine(folder, "..", "pdf-window", name), address.Replace("/pdf-window/", "/%2e%2e/pdf-window/"),
                "file:///" + file.Replace('\\', '/') + "%3Astream.pdf" })
            {
                check(PdfWindow.PathFromAddress(invalid, "", out page) == "" && page == null,
                    "invalid or unsafe address never resolves to a PDF");
            }
            check(PdfWindow.IsPageField("页码", "") && PdfWindow.IsPageField("Go to page", "") &&
                PdfWindow.IsPageField("", "page-number-input") && PdfWindow.IsPageField("", "pageNumber") &&
                !PdfWindow.IsPageField("地址和搜索栏", "addressEditBox") && !PdfWindow.IsPageField("页数", "pageCount") &&
                !PdfWindow.IsPageField("Search page number", "search") && !PdfWindow.IsPageField("Zoom", "pageZoom"),
                "only recognized page fields qualify for reading");
            check(PdfWindow.PageNumber(" 25 ") == 25 && PdfWindow.PageNumber("0") == null &&
                PdfWindow.PageNumber("25 / 77") == null && PdfWindow.PageNumber("25%") == null &&
                PdfWindow.PageNumber("+25") == null && PdfWindow.PageNumber("25\0") == null &&
                PdfWindow.Page(null) == null, "invalid page fields and missing windows fail closed");
        }
    }
}
