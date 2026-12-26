using System;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace LabWeaveFlash
{
    internal static class CardIcons
    {
        private static void Stroke(GraphicsPath path, params float[] xy)
        {
            path.StartFigure();
            for (int i = 2; i < xy.Length; i += 2)
                path.AddLine(xy[i - 2], xy[i - 1], xy[i], xy[i + 1]);
        }

        internal static void Draw(Graphics g, string icon, Rectangle bounds, Color color)
        {
            int side = Math.Min(bounds.Width, bounds.Height);
            if (side <= 0 || color.A == 0 || String.IsNullOrEmpty(icon)) return;
            GraphicsState state = g.Save();
            try
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.PixelOffsetMode = PixelOffsetMode.Half;
                g.TranslateTransform(bounds.X + (bounds.Width - side) / 2f, bounds.Y + (bounds.Height - side) / 2f);
                g.ScaleTransform(side / 24f, side / 24f);
                using (Pen pen = new Pen(color, 1.9f))
                using (GraphicsPath path = new GraphicsPath())
                {
                    pen.StartCap = pen.EndCap = LineCap.Round;
                    pen.LineJoin = LineJoin.Round;
                    switch (icon)
                    {
                        case "camera":
                            Stroke(path, 4, 7, 7, 7, 9, 4, 15, 4, 17, 7, 20, 7);
                            path.AddArc(18, 7, 4, 4, 270, 90);
                            path.AddArc(18, 16, 4, 4, 0, 90);
                            path.AddArc(2, 16, 4, 4, 90, 90);
                            path.AddArc(2, 7, 4, 4, 180, 90);
                            path.CloseFigure();
                            path.AddEllipse(9, 10, 6, 6);
                            break;
                        case "close":
                            Stroke(path, 5.5f, 5.5f, 18.5f, 18.5f);
                            Stroke(path, 18.5f, 5.5f, 5.5f, 18.5f);
                            break;
                        case "image":
                            Stroke(path, 11, 3, 5, 3);
                            path.AddArc(3, 3, 4, 4, 270, -90);
                            path.AddArc(3, 17, 4, 4, 180, -90);
                            path.AddArc(17, 17, 4, 4, 90, -90);
                            path.AddLine(21, 19, 21, 12);
                            path.AddEllipse(6.5f, 6.5f, 4, 4);
                            Stroke(path, 6, 21, 14, 13);
                            path.AddBezier(14, 13, 15, 12, 16, 12, 17, 13);
                            path.AddLine(17, 13, 21, 17);
                            Stroke(path, 16, 5, 22, 5);
                            Stroke(path, 19, 2, 19, 8);
                            break;
                        case "link":
                            Stroke(path, 10, 7, 7, 7);
                            path.AddArc(2, 7, 10, 10, 270, -180);
                            path.AddLine(7, 17, 10, 17);
                            Stroke(path, 14, 7, 17, 7);
                            path.AddArc(12, 7, 10, 10, 270, 180);
                            path.AddLine(17, 17, 14, 17);
                            Stroke(path, 8, 12, 16, 12);
                            break;
                        case "idea":
                            path.AddBezier(9, 16, 9, 13, 6, 12, 6, 8);
                            path.AddArc(6, 2, 12, 12, 180, 180);
                            path.AddBezier(18, 8, 18, 12, 15, 13, 15, 16);
                            Stroke(path, 9, 18, 15, 18);
                            Stroke(path, 10, 22, 14, 22);
                            break;
                        case "question":
                            path.AddEllipse(2, 2, 20, 20);
                            path.StartFigure();
                            path.AddBezier(9, 9, 9.5f, 5.5f, 15, 5.5f, 15, 9.5f);
                            path.AddBezier(15, 9.5f, 15, 11.5f, 12, 12, 12, 13.5f);
                            using (Brush dot = new SolidBrush(color)) g.FillEllipse(dot, 10.9f, 16, 2.2f, 2.2f);
                            break;
                        case "todo":
                            path.AddRectangle(new RectangleF(3, 4, 6, 6));
                            Stroke(path, 3, 17, 5, 19, 9, 15);
                            Stroke(path, 13, 5, 21, 5);
                            Stroke(path, 13, 12, 21, 12);
                            Stroke(path, 13, 19, 21, 19);
                            break;
                        case "enter":
                            Stroke(path, 20, 5, 20, 13);
                            path.AddArc(16, 11, 4, 4, 0, 90);
                            path.AddLine(18, 15, 4, 15);
                            Stroke(path, 9, 10, 4, 15, 9, 20);
                            break;
                        case "external":
                            Stroke(path, 10, 5, 5, 5);
                            path.AddArc(3, 5, 4, 4, 270, -90);
                            path.AddArc(3, 17, 4, 4, 180, -90);
                            path.AddArc(15, 17, 4, 4, 90, -90);
                            path.AddLine(19, 19, 19, 14);
                            Stroke(path, 14, 3, 21, 3, 21, 10);
                            Stroke(path, 21, 3, 10, 14);
                            break;
                        case "video":
                            path.AddArc(2, 4, 5, 5, 180, 90);
                            path.AddArc(17, 4, 5, 5, 270, 90);
                            path.AddArc(17, 15, 5, 5, 0, 90);
                            path.AddArc(2, 15, 5, 5, 90, 90);
                            path.CloseFigure();
                            Stroke(path, 10, 9, 15, 12, 10, 15);
                            path.CloseFigure();
                            break;
                        case "file":
                            Stroke(path, 6, 2, 14, 2, 20, 8, 20, 20);
                            path.AddArc(16, 18, 4, 4, 0, 90);
                            path.AddArc(4, 18, 4, 4, 90, 90);
                            path.AddArc(4, 2, 4, 4, 180, 90);
                            path.CloseFigure();
                            Stroke(path, 14, 2, 14, 8, 20, 8);
                            Stroke(path, 8, 9, 10, 9);
                            Stroke(path, 8, 13, 16, 13);
                            Stroke(path, 8, 17, 16, 17);
                            break;
                        case "undo":
                            Stroke(path, 9, 3, 3, 9, 9, 15);
                            Stroke(path, 3, 9, 15, 9);
                            path.AddArc(9, 9, 12, 12, 270, 180);
                            path.AddLine(15, 21, 11, 21);
                            break;
                        case "edit":
                            Stroke(path, 3, 21, 4, 16, 16.5f, 3.5f);
                            path.AddBezier(16.5f, 3.5f, 19, 1, 23, 5, 20.5f, 7.5f);
                            path.AddLine(20.5f, 7.5f, 8, 20);
                            path.CloseFigure();
                            Stroke(path, 14.5f, 5.5f, 18.5f, 9.5f);
                            break;
                        case "chevron":
                            Stroke(path, 6, 9, 12, 15, 18, 9);
                            break;
                        case "check":
                            Stroke(path, 4, 12, 9, 17, 20, 6);
                            break;
                        case "plus":
                            Stroke(path, 5, 12, 19, 12);
                            Stroke(path, 12, 5, 12, 19);
                            break;
                        default:
                            return;
                    }
                    g.DrawPath(pen, path);
                }
            }
            finally { g.Restore(state); }
        }
    }
}
