// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import SlideFormula, { formulaText } from "./SlideFormula";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe("formulaText", () => {
  it.each([
    ["E = mc^2", "E = mc²"],
    ["$\\alpha_{i+1} = \\Delta x^{-2}$", "αᵢ₊₁ = Δ x⁻²"],
    ["\\frac{a+b}{\\sqrt{x_1^2 + x_2^2}}", "(a+b)/√(x₁² + x₂²)"],
    ["\\frac{1}{2}^2", "(1/2)²"],
    ["\\frac{1}{\\frac{2}{3}}", "1/(2/3)"],
    ["\\frac{\\partial u}{\\partial t} = \\nabla^2 u", "(∂ u)/(∂ t) = ∇² u"],
    ["x_10 + 10^-12", "x₁₀ + 10⁻¹²"],
    ["\\sqrt{\\alpha^2+\\beta^2} \\leq \\pi", "√(α²+β²) ≤ π"],
    ["\\hat u_{t+1} = f_\\beta(u_t)", "ûₜ₊₁ = fᵦ(uₜ)"],
    ["\\|u_k\\|_2", "‖uₖ‖₂"],
    ["均值 μ ≈ 0.5", "均值 μ ≈ 0.5"],
  ])("converts %s to plain Unicode", (input, expected) => {
    expect(formulaText(input)).toBe(expected);
  });
  it("keeps incomplete or unrepresentable formulas out of the document", () => {
    for (const input of [
      "\\frac{a}",
      "\\sqrt{x",
      "x^{}",
      "x_{}",
      "x_b",
      "\\unknown",
      "x}",
      "\\sqrt[3]{x}",
      "\\constructor",
      "x".repeat(513),
      "{".repeat(40) + "1" + "}".repeat(40),
    ]) {
      expect(formulaText(input), input).toBeUndefined();
    }
    expect(formulaText("  ")).toBe("");
  });
});

it("only appends the preview on request and lets researchers correct unsupported input", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  const insert = vi.fn();
  try {
    await act(async () => root.render(<SlideFormula onInsert={insert} />));
    const button = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === label)!;
    const field = host.querySelector("textarea")!;
    const type = (s: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, s);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    const preview = host.querySelector("output")!;
    expect(button("insert").disabled).toBe(true);
    await act(async () => button("example").click());
    expect(preview.textContent).toBe("α = x₁/√(n)");
    await type("x_");
    expect(button("insert").disabled).toBe(true);
    expect(preview.textContent).toBe("unsupported");
    await type("A = x");
    field.setSelectionRange(4, 5);
    await act(async () => button("x²").click());
    expect(preview.textContent).toBe("A = x²");
    expect(insert).not.toHaveBeenCalled();
    await act(async () => button("insert").click());
    expect(insert).toHaveBeenCalledExactlyOnceWith("A = x²");
    expect(field.value).toBe("");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
