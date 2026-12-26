import { describe, expect, it } from "vitest";
import { nativeInstructions } from "./PptMasterNative";

const runtime = { version: "7.3.0", skill: "/work dir/技能", python: "C:\\user dir\\python.exe" };

describe("Edit Native PPTX prompt", () => {
  it("imports the read-only copy before planning, without invoking the Generate pipeline", () => {
    const text = nativeInstructions(runtime, "summary");
    expect(text).toContain(JSON.stringify(runtime.skill));
    expect(text).toContain(JSON.stringify(runtime.python));
    expect(text).toContain("scripts/attribution_guard.py");
    expect(text).toContain("workflows/edit-native-pptx.md");
    expect(text).toContain("pptx_to_svg.py reference.pptx -o labweave_native --inheritance-mode both --roundtrip");
    expect(text).toContain("authoring-svg-flat/authoring_summary.json");
    expect(text).toContain("旧稿与占位文字不能证明本期进展");
    expect(text).not.toContain("svg_to_pptx.py");
  });

  it("asks for an evidence and page map before any edits", () => {
    const text = nativeInstructions(runtime, "outline");
    expect(text).toContain("原稿第几页");
    expect(text).toContain("S 编号");
    expect(text).toContain("等用户确认后再写 page_plan.json");
    expect(text).not.toContain("svg_to_pptx.py");
  });

  it("keeps the native authoring and export commands in order and verifies the printed export", () => {
    const text = nativeInstructions(runtime, "produce");
    expect(text).toContain("-X utf8");
    const commands = [
      "ppt-master.roundtrip-page-plan.v1",
      "labweave_native/notes/<stem>.md",
      "svg_authoring_view.py labweave_native/authoring-svg-flat --refresh-summary",
      "svg_quality_checker.py labweave_native --roundtrip --json",
      "svg_to_pptx.py labweave_native --roundtrip",
      "pptx_delivery_check.py",
      "<stem>.delivery.json",
      "ppt_to_md.py <输出> -o labweave_native/validation/readback.md",
    ];
    let position = -1;
    for (const command of commands) {
      expect(text.indexOf(command)).toBeGreaterThan(position);
      position = text.indexOf(command);
    }
    for (const stage of ["summary", "outline", "produce"] as const) {
      expect(nativeInstructions(runtime, stage)).not.toMatch(/project_manager|finalize_svg|total_md_split|svg_output/);
    }
  });
});
