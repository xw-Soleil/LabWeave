// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { EdgeLabelFontSize } from "./edge-label-font-size";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => vi.unstubAllGlobals());

it("steps from the current size and applies a typed size once on confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onChange = vi.fn();
  function Control() {
    const [size, setSize] = useState(32);
    return (
      <EdgeLabelFontSize
        size={size}
        onChange={(next) => {
          onChange(next);
          setSize(next);
        }}
      />
    );
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  try {
    await act(() => root.render(<Control />));
    const input = () => container.querySelector("input")!;
    const click = (label: string) =>
      act(() => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
    await click("increaseFontSize");
    expect(input().valueAsNumber).toBe(33);
    await click("decreaseFontSize");
    expect(input().valueAsNumber).toBe(32);

    input().focus();
    input().value = "17.5";
    await act(() => {
      input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(input().valueAsNumber).toBe(17.5);
    await click("increaseFontSize");
    expect(input().valueAsNumber).toBe(18.5);

    input().focus();
    input().value = "0";
    await act(() => input().blur());
    expect(input().valueAsNumber).toBe(18.5);
    expect(onChange.mock.calls).toEqual([[33], [32], [17.5], [18.5]]);
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
});
