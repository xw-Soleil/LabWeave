import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/utils/font", () => ({ getFontIdentity: () => "", getTextSize: () => ({ x: 6, y: 12 }) }));
import { noteBody } from "./NotePreview";

describe("the opening lines shown on a note card", () => {
  it("drops the first heading when the card already shows it as the title", () => {
    expect(noteBody("# 实验记录\n## 设置\n学习率 1e-5", "实验记录")).toBe("## 设置\n学习率 1e-5");
    expect(noteBody("# Title ##\n\nbody", "Title")).toBe("body");
    expect(noteBody("# 只有标题", "只有标题")).toBe("");
  });

  it("keeps a first line that says something else", () => {
    expect(noteBody("## 设置\n学习率", "12-18")).toBe("## 设置\n学习率");
    expect(noteBody("实验记录\n正文", "实验记录")).toBe("实验记录\n正文");
  });

  it("takes only as much as a card can show", () => {
    expect(noteBody("字".repeat(4000), "标题")).toHaveLength(600);
  });
});
