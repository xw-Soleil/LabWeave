using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace LabWeaveFlash
{
    // The desktop companion renders outside the webview. Match the light PDF composer.
    internal static class CardStyle
    {
        internal static readonly Color Ink = Color.FromArgb(55,53,47);
        internal static readonly Color Muted = Color.FromArgb(120,119,116);
        internal static readonly Color Line = Color.FromArgb(233,233,231);
        internal static readonly Color Frame = Color.FromArgb(215,215,213);
        internal static readonly Color Strip = Color.FromArgb(246,246,244);
        internal static readonly Color Active = Color.FromArgb(235,235,234);

        internal static GraphicsPath Shape(RectangleF r, float radius)
        {
            float d = Math.Min(radius*2, Math.Min(r.Width, r.Height));
            var path = new GraphicsPath();
            path.AddArc(r.Left, r.Top, d,d,180,90);
            path.AddArc(r.Right-d, r.Top,d,d,270,90);
            path.AddArc(r.Right-d, r.Bottom-d,d,d,0,90);
            path.AddArc(r.Left,r.Bottom-d,d,d,90,90);
            path.CloseFigure();
            return path;
        }

        internal static void Round(Graphics g, Rectangle r, float radius, Color fill, Color line)
        {
            if (r.Width < 2 || r.Height < 2) return;
            var before = g.SmoothingMode;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var shape = Shape(new RectangleF(r.X+.5f,r.Y+.5f,r.Width-1,r.Height-1),radius))
            {
                if (!fill.IsEmpty)
                    using (var brush = new SolidBrush(fill)) g.FillPath(brush,shape);
                if (!line.IsEmpty)
                    using (var pen = new Pen(line)) g.DrawPath(pen,shape);
            }
            g.SmoothingMode = before;
        }
    }

    internal sealed class CardPanel : Panel
    {
        internal CardPanel() { DoubleBuffered = true; ResizeRedraw = true; }
    }

    internal sealed class CardCaption : Label
    {
        protected override void OnPaint(PaintEventArgs e)
        {
            var flags = TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine |
                TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis;
            if (TextAlign == ContentAlignment.MiddleRight) flags |= TextFormatFlags.Right;
            TextRenderer.DrawText(e.Graphics,Text,Font,ClientRectangle,ForeColor,flags);
        }
    }

    internal sealed class CardAction : Button
    {
        internal string Icon;
        internal float ScaleFactor;
        internal bool Primary, Active;
        bool hover;

        internal CardAction()
        {
            FlatStyle = FlatStyle.Flat;
            FlatAppearance.BorderSize = 0;
            Cursor = Cursors.Hand;
            SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hover = true; Invalidate(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = false; Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.Clear(BackColor);
            bool hot = hover && Enabled;
            Color bg = Primary ? (hot ? Color.FromArgb(74,72,66) : CardStyle.Ink)
                : Active ? CardStyle.Active : hot ? (BackColor == Color.White ? CardStyle.Strip : CardStyle.Active) : Color.Empty;
            Color fg = !Enabled ? Color.FromArgb(173,172,168) : Primary ? Color.White :
                Active || hot ? CardStyle.Ink : ForeColor;
            if (!bg.IsEmpty) CardStyle.Round(g, ClientRectangle, (Primary ? 6 : 4)*ScaleFactor, bg, Color.Empty);
            int icon = (int)Math.Round((Icon == "external" || Icon == "close" || Icon == "undo" ? 13 : 14)*ScaleFactor);
            var flags = TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix |
                TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine;
            int gap = Text.Length == 0 ? 0 : (int)Math.Round(3*ScaleFactor);
            int width = Text.Length == 0 ? 0 : TextRenderer.MeasureText(g,Text,Font,Size.Empty,flags).Width;
            int x = Math.Max(0,(Width - icon - width - gap)/2);
            CardIcons.Draw(g,Icon,new Rectangle(x,(Height-icon)/2,icon,icon),fg);
            int left = x + icon + gap;
            if (width > 0) TextRenderer.DrawText(g,Text,Font,new Rectangle(left,0,Math.Max(0,Width-left),Height),fg,flags);
            if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(g,Rectangle.Inflate(ClientRectangle,-2,-2),fg,BackColor);
        }
    }

    // EM_SETCUEBANNER supports only single-line fields. Keep native IME and text selection.
    internal sealed class CardInput : TextBox
    {
        internal string Hint;
        protected override void WndProc(ref Message m)
        {
            base.WndProc(ref m);
            bool print = (m.Msg == 0x317 || m.Msg == 0x318) && m.WParam != IntPtr.Zero;
            if (!print && m.Msg != 0x0f) return;
            if (!IsHandleCreated || TextLength != 0 || String.IsNullOrEmpty(Hint)) return;
            using (var g = print ? Graphics.FromHdc(m.WParam) : CreateGraphics())
            {
                var flags = TextFormatFlags.NoPrefix | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine;
                if (TextAlign == HorizontalAlignment.Center) flags |= TextFormatFlags.HorizontalCenter;
                TextRenderer.DrawText(g,Hint,Font,new Rectangle(1,0,Width-1,Height),CardStyle.Muted,flags);
            }
        }
    }
}
