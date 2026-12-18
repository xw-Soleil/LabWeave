import { ChevronDown, Sigma } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const symbols: Record<string, string> = {
  alpha: "α",
  beta: "β",
  gamma: "γ",
  delta: "δ",
  epsilon: "ε",
  zeta: "ζ",
  eta: "η",
  theta: "θ",
  iota: "ι",
  kappa: "κ",
  lambda: "λ",
  mu: "μ",
  nu: "ν",
  xi: "ξ",
  omicron: "ο",
  pi: "π",
  rho: "ρ",
  sigma: "σ",
  tau: "τ",
  upsilon: "υ",
  phi: "φ",
  chi: "χ",
  psi: "ψ",
  omega: "ω",
  Gamma: "Γ",
  Delta: "Δ",
  Theta: "Θ",
  Lambda: "Λ",
  Xi: "Ξ",
  Pi: "Π",
  Sigma: "Σ",
  Upsilon: "Υ",
  Phi: "Φ",
  Psi: "Ψ",
  Omega: "Ω",
  pm: "±",
  times: "×",
  cdot: "·",
  approx: "≈",
  infty: "∞",
  le: "≤",
  ge: "≥",
  leq: "≤",
  geq: "≥",
  neq: "≠",
  to: "→",
  nabla: "∇",
  partial: "∂",
  sum: "∑",
  prod: "∏",
  int: "∫",
  sin: "sin",
  cos: "cos",
  exp: "exp",
  log: "log",
  ln: "ln",
  lVert: "‖",
  rVert: "‖",
  Vert: "‖",
  vert: "|",
  "|": "‖",
  ",": " ",
  " ": " ",
};

function alphabet(from: string, to: string) {
  return new Map([...from].map((c, i) => [c, to[i]]));
}
const upper = alphabet("0123456789+-=()*abcdefghijklmnoprstuvwxyz", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾⁎ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ");
const lower = alphabet("0123456789+-=()aehijklmnoprstuvxβγρφχ", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ");
const limit = 512;
const operand = (s: string) => (/^(?:\d+(\.\d+)?|\p{L}[\p{No}\p{Lm}]*|√\([^()]+\))$/u.test(s) ? s : "(" + s + ")");

// 仅生成能直接写入普通文本框的字符。不支持的命令或缺失的上下标不能静默丢弃。
export function formulaText(source: string): string | undefined {
  if (source.length > limit) return undefined;
  const input = Array.from(source.trim().replace(/^(\${1,2})([^$]+)\1$/, "$2"));
  let i = 0;
  function argument(depth: number): string {
    while (input[i] === " ") i++;
    const part = token(depth + 1, true).trim();
    if (!part) throw new Error();
    return part;
  }
  function token(depth: number, argumentGroup = false): string {
    const c = input[i++];
    if (!c || depth > 16 || c === "}" || c === "$") throw new Error();
    if (c === "{") {
      let group = "";
      while (i < input.length && input[i] !== "}") group += token(depth + 1);
      if (input[i++] !== "}" || !group.trim()) throw new Error();
      return argumentGroup ? group : "(" + group + ")";
    }
    if (c === "^" || c === "_") {
      const table = c === "^" ? upper : lower;
      const grouped = input[i] === "{";
      let script = argument(depth);
      if (!grouped && /^[+-]?\d*$/.test(script)) while (i < input.length && /\d/.test(input[i])) script += input[i++];
      return [...script]
        .map((ch) => {
          const mark = table.get(ch);
          if (!mark) throw new Error();
          return mark;
        })
        .join("");
    }
    if (c !== "\\") return c;
    let command = "";
    while (i < input.length && /[A-Za-z]/.test(input[i])) command += input[i++];
    if (!command) command = input[i++];
    if (command === "frac" || command === "dfrac" || command === "tfrac") {
      const numerator = argument(depth);
      const denominator = argument(depth);
      const fraction = operand(numerator) + "/" + operand(denominator);
      return input[i] === "^" || input[i] === "_" ? "(" + fraction + ")" : fraction;
    }
    if (command === "sqrt") {
      if (input[i] === "[") throw new Error();
      return "√(" + argument(depth) + ")";
    }
    if (command === "hat" || command === "bar") {
      const letter = argument(depth);
      if ([...letter].length !== 1) throw new Error();
      return letter + (command === "hat" ? "\u0302" : "\u0304");
    }
    if (command === "mathrm" || command === "text" || command === "left" || command === "right") return argument(depth);
    if (!Object.hasOwn(symbols, command)) throw new Error();
    return symbols[command];
  }
  try {
    let result = "";
    while (i < input.length) result += token(0);
    return result.trim();
  } catch {
    return undefined;
  }
}

const templates = [
  ["α", "α"],
  ["β", "β"],
  ["π", "π"],
  ["x²", "x^{2}"],
  ["xₖ", "x_{k}"],
  ["√x", "\\sqrt{x}"],
  ["a/b", "\\frac{a}{b}"],
];
const example = "\\alpha = \\frac{x_1}{\\sqrt{n}}";

export default function SlideFormula({ onInsert }: { onInsert: (value: string) => void }) {
  const { t } = useTranslation("research", { keyPrefix: "document.slides.formula" });
  const [source, setSource] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const preview = formulaText(source);
  const addTemplate = (value: string) => {
    const input = field.current;
    if (!input || source.length + value.length - (input.selectionEnd - input.selectionStart) > limit) return;
    input.setRangeText(value, input.selectionStart, input.selectionEnd, "end");
    setSource(input.value);
    input.focus();
  };
  const insert = () => {
    if (!preview) return;
    onInsert(preview);
    setSource("");
  };
  return (
    <details className="group/formula w-full max-w-[245px] min-w-0 rounded-lg border text-xs">
      <summary className="hover:bg-muted/60 flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-2 font-medium [&::-webkit-details-marker]:hidden">
        <Sigma className="size-3.5" />
        {t("title")}
        <ChevronDown className="text-muted-foreground ml-auto size-3.5 group-open/formula:rotate-180" />
      </summary>
      <div className="flex min-w-0 flex-col gap-2 px-2 pb-2">
        <div className="flex flex-wrap gap-1">
          {templates.map(([label, value]) => (
            <button
              type="button"
              key={label}
              title={value}
              className="bg-muted/60 hover:bg-accent h-6 min-w-6 cursor-pointer rounded-md px-1 text-[13px]"
              onClick={() => addTemplate(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <textarea
          rows={2}
          maxLength={limit}
          ref={field}
          aria-label={t("input")}
          placeholder={example}
          value={source}
          spellCheck={false}
          onChange={(event) => setSource(event.target.value)}
          className="bg-muted/40 focus-visible:ring-foreground/20 min-h-14 w-full resize-y rounded-md border p-1.5 font-mono text-[11.5px] leading-5 select-text focus-visible:ring-2 focus-visible:outline-none"
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              insert();
            }
          }}
        />
        <div className="text-muted-foreground flex items-center justify-between gap-1 text-[11px]">
          {t("preview")}
          <button
            type="button"
            className="hover:text-foreground cursor-pointer hover:underline"
            onClick={() => addTemplate(example)}
          >
            {t("example")}
          </button>
        </div>
        <output
          aria-label={t("preview")}
          className="bg-muted/40 flex min-h-9 items-center justify-center rounded-md px-2 py-1 text-center text-sm break-all whitespace-pre-wrap select-text"
        >
          {preview === undefined ? (
            <span className="text-destructive text-[11px] leading-4">{t("unsupported")}</span>
          ) : (
            preview || "—"
          )}
        </output>
        <p className="text-muted-foreground text-[11px] leading-4">{t("hint")}</p>
        <button
          type="button"
          disabled={!preview}
          onClick={insert}
          className="bg-foreground text-background h-7 cursor-pointer rounded-lg font-medium disabled:cursor-default disabled:opacity-40"
        >
          {t("insert")}
        </button>
      </div>
    </details>
  );
}
