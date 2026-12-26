"""Draw one research chart from a selected, job-local data table (Python 3.10+)."""

import argparse
import csv
import io
import json
import math
import os
import re
import stat
import tempfile
import warnings
from pathlib import Path


PALETTE = ("#2366B1", "#DD701B", "#00877E", "#824CAA", "#BD405E", "#61738B")
MAX_BYTES = 512 * 1024


def read_data(name):
    if not re.fullmatch(r"S[0-9]+\.(csv|tsv|json)", name):
        raise ValueError("请选择当前目录中的 S编号.csv、.tsv 或 .json")
    info = os.lstat(name)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_BYTES:
        raise ValueError("材料必须是独立的普通文件，且不超过 512 KiB")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(name, flags), "rb") as stream:
        if not os.path.samestat(info, os.fstat(stream.fileno())):
            raise ValueError("材料已被替换，请重新确认")
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("材料过大")
    return data.decode("utf-8-sig")


def unique_object(pairs):
    row = dict(pairs)
    if len(row) != len(pairs):
        raise ValueError("存在重复列名")
    return row


def rows(name):
    text = read_data(name)
    if name.endswith(".json"):
        data = json.loads(text, object_pairs_hook=unique_object)
        if isinstance(data, dict) and data and all(isinstance(col, list) for col in data.values()):
            if len({len(col) for col in data.values()}) != 1:
                raise ValueError("JSON 各列长度不同")
            data = [dict(zip(data, cells)) for cells in zip(*data.values())]
        if not isinstance(data, list) or not all(isinstance(row, dict) for row in data):
            raise ValueError("JSON 应为对象数组或由列名和等长数组组成的对象")
    else:
        records = csv.reader(io.StringIO(text, newline=""), delimiter="\t" if name.endswith(".tsv") else ",", strict=True)
        header = [key.strip() for key in next(records, [])]
        if not all(header) or len(set(header)) != len(header):
            raise ValueError("表头有空列名或重名")
        data = [dict(zip(header, cells, strict=True)) for cells in records if cells]
    if not data or len(data) > 20000:
        raise ValueError("有效行数应为 1 到 20000")
    return data


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise ValueError("数值列含空值或非数字")
    result = float(value)
    if not math.isfinite(result):
        raise ValueError("数值必须有限")
    return result


def select(options):
    table = rows(options.source)
    names = [options.x, *options.y]
    if len(set(names)) != len(names) or len(options.y) > len(PALETTE):
        raise ValueError("横纵列名不能重复，最多同时对比 6 组")
    for name in names:
        if not name.strip() or any(name not in row for row in table):
            raise ValueError(f"缺列或空列名 {name!r}")
    ys = [[number(row[key]) for row in table] for key in options.y]
    if options.baseline is not None:
        number(options.baseline)
    if options.log_y and (min(map(min, ys)) <= 0 or (options.baseline is not None and options.baseline <= 0)):
        raise ValueError("对数纵轴要求数据和基准值均为正数")
    bars = options.kind in ("bar", "stacked")
    if (bars and options.log_x) or (options.kind == "stacked" and options.log_y):
        raise ValueError("分类横轴和堆叠纵轴不支持对数刻度")
    raw = [row[options.x] for row in table]
    labels = None
    try:
        xs = [number(x) for x in raw]
    except ValueError:
        if options.kind == "scatter" or options.log_x:
            raise ValueError("散点图和对数横轴要求横坐标为数字") from None
        xs = None
    if bars or xs is None:
        if any(not isinstance(x, (str, int, float)) or isinstance(x, bool)
               or str(x).strip().lower().lstrip("+-") in ("", "nan", "inf", "infinity") for x in raw):
            raise ValueError("类别不可为空或非有限值")
        if len(raw) > 40:
            raise ValueError("类别过多，请先缩小范围")
        labels = [str(x) for x in raw]
        xs = list(range(len(labels)))
    elif options.log_x and min(xs) <= 0:
        raise ValueError("对数横轴要求所有数据为正数")
    return xs, ys, labels


def render(options, xs, ys, labels):
    # Ignore arbitrary matplotlibrc files and never invoke a GUI or a TeX process.
    import matplotlib as mpl
    from matplotlib import font_manager, ticker
    from matplotlib.figure import Figure

    available = {font.name for font in font_manager.fontManager.ttflist}
    fonts = ("PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC",
             "Source Han Sans CN", "WenQuanYi Zen Hei", "SimHei", "Arial Unicode MS")
    mpl.rcParams.update({
        "font.family": ["DejaVu Sans"] + [font for font in fonts if font in available][:1],
        "font.size": 13, "axes.labelsize": 15, "axes.titlesize": 18,
        "axes.spines.top": False, "axes.spines.right": False,
        "axes.edgecolor": "#B5C1D0", "axes.labelcolor": "#263F5E",
        "text.color": "#172E4A", "xtick.color": "#405871", "ytick.color": "#405871",
        "text.usetex": False, "text.parse_math": False,
    })
    fig = Figure(figsize=(9.6, 5.4), layout="constrained")
    ax = fig.subplots()
    ax.set_axisbelow(True)
    ax.grid(axis="y", color="#DDE5EF", linewidth=0.85)
    if options.log_x:
        ax.set_xscale("log")
    if options.log_y:
        ax.set_yscale("log")
    positive, negative = [0.0] * len(xs), [0.0] * len(xs)
    for i, (name, values) in enumerate(zip(options.y, ys)):
        style = dict(color=PALETTE[i], label=name)
        marker = ("o", "s", "^", "D", "v", "P")[i]
        if options.kind == "line":
            ax.plot(xs, values, marker=marker, markevery=max(1, len(xs) // 18), linewidth=2.6, **style)
        elif options.kind == "scatter":
            ax.scatter(xs, values, marker=marker, s=42, alpha=0.82, **style)
        elif options.kind == "bar":
            width = 0.78 / len(ys)
            ax.bar([x + width * (i - (len(ys) - 1) / 2) for x in xs], values, width=width * 0.94, **style)
        else:
            bottom = []
            for j, value in enumerate(values):
                side = positive if value >= 0 else negative
                bottom.append(side[j])
                side[j] += value
            ax.bar(xs, values, bottom=bottom, width=0.68, **style)
    if labels is not None:
        tilt = len(labels) > 8 or max(map(len, labels)) > 8
        ax.set_xticks(xs, labels, rotation=35 if tilt else 0, ha="right" if tilt else "center")
    if options.baseline is not None:
        ax.axhline(options.baseline, color="#425269", linestyle="--", linewidth=1.8, zorder=1.5,
                   label=f"{options.baseline_label} ({options.baseline:g})")
    # With a narrow range between two decades Matplotlib has no labelled major ticks.
    for axis in (ax.xaxis, ax.yaxis):
        if axis.get_scale() == "log":
            lo, hi = axis.get_view_interval()
            if hi / lo < 3:
                axis.set_major_locator(ticker.MaxNLocator(nbins=5))
            elif hi / lo < 100:
                axis.set_major_locator(ticker.LogLocator(subs=(1, 2, 5)))
            axis.set_major_formatter(ticker.FuncFormatter(lambda value, _: f"{value:g}"))
            axis.set_minor_formatter(ticker.NullFormatter())
    ax.set_xlabel(options.xlabel or options.x, labelpad=8)
    ax.set_ylabel(options.ylabel or (options.y[0] if len(ys) == 1 else ""), labelpad=8)
    if options.title:
        ax.set_title(options.title, loc="left", pad=12, fontweight="bold")
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.24 if labels else -0.17),
              ncols=min(3, len(ys) + 1), frameon=False, fontsize=12)
    output = io.BytesIO()
    with warnings.catch_warnings():
        warnings.filterwarnings("error", message="Glyph .* missing from font.*")
        warnings.filterwarnings("error", message="constrained_layout not applied.*")
        fig.savefig(output, format="png", dpi=240, facecolor="white")
    return output.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("source")
    parser.add_argument("--kind", choices=("line", "scatter", "bar", "stacked"), required=True)
    parser.add_argument("--x", required=True)
    parser.add_argument("--y", nargs="+", required=True)
    parser.add_argument("--xlabel", help="Include the measured unit")
    parser.add_argument("--ylabel", help="Include the measured unit")
    parser.add_argument("--title")
    parser.add_argument("--log-x", action="store_true")
    parser.add_argument("--log-y", action="store_true")
    parser.add_argument("--baseline", type=float)
    parser.add_argument("--baseline-label", default="基准")
    parser.add_argument("--output", required=True)
    options = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_-]{0,79}\.png", options.output) or re.fullmatch(
        r"(con|prn|aux|nul|com[0-9]|lpt[0-9])\.png", options.output, re.I
    ):
        parser.error("输出仅可使用当前目录下的英文文件名，如 comparison.png")
    if os.path.lexists(options.output):
        parser.error("输出已存在，请指定新文件名")
    try:
        data = select(options)
        job = Path.cwd()
        with tempfile.TemporaryDirectory(dir=job, prefix=".plot-") as temp:
            os.environ.update(MPLBACKEND="Agg", MPLCONFIGDIR=temp)
            try:
                os.chdir(temp)
                image = render(options, *data)
            finally:
                os.chdir(job)
        with open(options.output, "xb") as out:
            out.write(image)
    except (OSError, ValueError, OverflowError, RecursionError, csv.Error, UserWarning) as exc:
        parser.error(str(exc))
    print(json.dumps({"source": options.source, "rows": len(data[0]), "x": options.x, "y": options.y,
                      "kind": options.kind, "output": options.output}, ensure_ascii=False))


if __name__ == "__main__":
    main()
