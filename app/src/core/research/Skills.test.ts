import { describe, expect, it } from "vitest";
import {
  builtInToolCatalog,
  getBuiltInToolDefinition,
} from "@/core/service/dataManageService/aiEngine/BuiltInToolRegistry";
import { SLIDE_GUIDE } from "./ReportGuide";
import { SKILL_HINT, SKILL_IDS, SKILLS, skillText } from "./Skills";

describe("内置 skill", () => {
  it("每一套都照同一个格式写，顺序固定", () => {
    const headings = ["什么时候用", "用到的工具", "步骤", "规矩", "交付前自查", "交付时跟用户说什么"];
    expect(SKILLS.map(({ id }) => id)).toEqual(["stage-report", "meeting-slides"]);
    for (const skill of SKILLS) {
      expect(skill.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
      expect(skill.description).toMatch(/时用[：（]/);
      const found = [...skill.body.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
      expect(found.filter((heading) => headings.includes(heading))).toEqual(headings);
      // 步骤是编了号的，自查是一条一条的
      expect(skill.body).toMatch(/## 步骤\n\n1\. /);
      expect(skill.body).toMatch(/## 交付前自查\n\n- /);
    }
  });

  it("提到的工具都是真有的，字段也没写错", () => {
    const names = new Set(builtInToolCatalog.map((tool) => tool.name));
    for (const skill of SKILLS) {
      const tools = skill.body.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
      const unknown = [...new Set(tools)].filter((name) => !names.has(name));
      expect(unknown, skill.id).toEqual([]);
    }
    const report = skillText("stage-report")!;
    for (const name of ["read_activity_log", "compare_snapshots", "startedAt", "truncated", "counts", "rwb://open?"]) {
      expect(report).toContain(name);
    }
    const slides = skillText("meeting-slides")!;
    for (const name of ["prepare_slides", "view_slide_images", "export_slides", "list_snapshots"]) {
      expect(slides).toContain(name);
    }
    // prepare_slides 的这几个参数名在规范里和工具上是同一个写法
    const fields = Object.keys(
      (getBuiltInToolDefinition("prepare_slides")!.inputSchema as { shape: Record<string, unknown> }).shape,
    );
    for (const field of ["from", "to", "cards", "sections", "selected", "note", "job", "offset"]) {
      expect(fields).toContain(field);
      expect(slides).toContain(field);
    }
  });

  it("组会 PPT 那一套带着版式的规矩，有一处必须停下来等用户", () => {
    const slides = skillText("meeting-slides")!;
    // 程序自己生成汇报时交给 AI 的是同一段
    expect(slides).toContain(SLIDE_GUIDE);
    expect(SLIDE_GUIDE).toContain("一页只讲清楚一件事");
    expect(slides).toMatch(/4\. 【停】把提纲给用户确认/);
    expect(slides).toContain("不要自己写脚本或者用别的工具拼 PPT 文件");
    expect(slides.startsWith("# 组会 PPT（meeting-slides）\n\n## 什么时候用")).toBe(true);
  });

  it("系统说明里只列名字和什么时候用，全文用 read_skill 取", () => {
    expect(SKILL_HINT).toContain("先调用 read_skill");
    for (const skill of SKILLS) {
      expect(SKILL_HINT).toContain(`${skill.id}（${skill.name}）：${skill.description}`);
      expect(SKILL_HINT).not.toContain(skill.body.slice(0, 40));
    }
    const tool = getBuiltInToolDefinition("read_skill")!;
    expect(tool.inputSchema.safeParse({ name: "meeting-slides" }).success).toBe(true);
    expect(tool.inputSchema.safeParse({ name: "别的" }).success).toBe(false);
    expect(tool.inputSchema.safeParse({}).success).toBe(false);
    expect(SKILL_IDS).toEqual(SKILLS.map(({ id }) => id));
    expect(skillText("别的")).toBeUndefined();
  });
});
