import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { SettingRow } from "@/components/ui/field";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getAIConfigProblems, mergeAIRequestHeaders } from "@/core/service/dataManageService/aiEngine/AIProvider";
import {
  AI_PROVIDER_PRESETS,
  findAIProviderPreset,
  listAIModels,
  testAIConnection,
} from "@/core/service/dataManageService/aiEngine/AIProviderPresets";
import { classifyAIError } from "@/core/service/dataManageService/aiEngine/AIToolUIPart";
import { Settings } from "@/core/service/Settings";
import { cn } from "@/utils/cn";
import { fetch } from "@tauri-apps/plugin-http";
import { Check, ChevronsUpDown, Loader2, PlugZap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

// 和聊天时一样经 tauri-plugin-http 发，带上设置里填的自定义请求头
const settingsWireFetch: typeof globalThis.fetch = (input, init) =>
  fetch(input.toString(), {
    ...init,
    headers: mergeAIRequestHeaders(init?.headers, Settings.aiCustomHeaders),
  });

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 「服务商」：选一个就把接口格式和地址填好；自己填的地址显示「自定义」 */
export function AIProviderPresetRow() {
  const { t } = useTranslation("research");
  const [format, setFormat] = Settings.use("aiApiFormat");
  const [baseUrl, setBaseUrl] = Settings.use("aiApiBaseUrl");
  const current = findAIProviderPreset({ aiApiFormat: format, aiApiBaseUrl: baseUrl });
  return (
    <SettingRow title={t("settings.aiConnection.preset")} description={t("settings.aiConnection.presetHint")}>
      <Select
        value={current?.id ?? "custom"}
        onValueChange={(id) => {
          const preset = AI_PROVIDER_PRESETS.find((candidate) => candidate.id === id);
          if (!preset) return;
          setFormat(preset.format);
          setBaseUrl(preset.baseUrl);
        }}
      >
        <SelectTrigger size="sm" className="max-w-56 min-w-36 text-[13px] data-[size=sm]:h-7">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {AI_PROVIDER_PRESETS.map((preset) => (
            <SelectItem key={preset.id} value={preset.id} className="text-[13px]">
              {t(`settings.aiConnection.presets.${preset.id}`)}
            </SelectItem>
          ))}
          <SelectItem value="custom" disabled className="text-[13px]">
            {t("settings.aiConnection.custom")}
          </SelectItem>
        </SelectContent>
      </Select>
    </SettingRow>
  );
}

type ModelList =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; models: string[] }
  | { state: "error"; message: string };

/** 模型那一行输入框旁边的下拉：点开时问服务商有哪些模型，可以搜，点一个就填进去 */
export function AIModelPicker() {
  const { t } = useTranslation("research");
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<ModelList>({ state: "idle" });
  const [format] = Settings.use("aiApiFormat");
  const [baseUrl] = Settings.use("aiApiBaseUrl");
  const [apiKey] = Settings.use("aiApiKey");
  const [model, setModel] = Settings.use("aiModel");
  const request = useRef<AbortController | null>(null);

  // 换了服务商或密钥，之前拿到的列表就不算数了
  useEffect(() => {
    request.current?.abort();
    setList({ state: "idle" });
  }, [format, baseUrl, apiKey]);
  useEffect(() => () => request.current?.abort(), []);

  function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setList({ state: "loading" });
    listAIModels({ aiApiFormat: format, aiApiBaseUrl: baseUrl, aiApiKey: apiKey }, settingsWireFetch, controller.signal)
      .then((models) => !controller.signal.aborted && setList({ state: "ready", models }))
      .catch((error) => {
        if (controller.signal.aborted) return;
        const message = errorMessage(error);
        setList({
          state: "error",
          message:
            message === "models.unexpected"
              ? t("settings.aiConnection.modelsUnexpected")
              : t(`ai.errors.${classifyAIError(message)}.title`),
        });
      });
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next && list.state !== "ready" && list.state !== "loading") load();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="size-7"
          title={t("settings.aiConnection.pickModel")}
          aria-label={t("settings.aiConnection.pickModel")}
        >
          <ChevronsUpDown className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        {list.state === "ready" ? (
          <Command>
            <CommandInput placeholder={t("settings.aiConnection.searchModel")} className="text-[13px]" />
            <CommandList className="max-h-64">
              <CommandEmpty className="py-4 text-center text-[13px]">
                {t("settings.aiConnection.noModels")}
              </CommandEmpty>
              {list.models.map((id) => (
                <CommandItem
                  key={id}
                  value={id}
                  className="text-[13px]"
                  onSelect={() => {
                    setModel(id);
                    setOpen(false);
                  }}
                >
                  <Check className={cn("size-3.5", id === model ? "opacity-100" : "opacity-0")} />
                  <span className="truncate">{id}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        ) : (
          <div className="text-muted-foreground flex flex-col items-center gap-2 p-4 text-center text-[13px]">
            {list.state === "error" ? (
              <>
                <span className="text-destructive">{list.message}</span>
                <span>{t("settings.aiConnection.modelsFailedHint")}</span>
                <Button size="sm" variant="outline" className="h-7" onClick={load}>
                  {t("ai.errors.retry")}
                </Button>
              </>
            ) : (
              <span className="flex items-center gap-1.5">
                <Loader2 className="size-3.5 animate-spin" />
                {t("settings.aiConnection.loadingModels")}
              </span>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

type CheckState =
  | { state: "idle" }
  | { state: "testing" }
  | { state: "ok"; ms: number }
  | { state: "error"; title: string; fix: string; detail: string };

/** 「测试连接」：用现在填的接口、密钥和模型发一句最短的话，说清楚通没通、不通怎么改 */
export function AIConnectionCheckRow() {
  const { t } = useTranslation("research");
  const [format] = Settings.use("aiApiFormat");
  const [baseUrl] = Settings.use("aiApiBaseUrl");
  const [apiKey] = Settings.use("aiApiKey");
  const [model] = Settings.use("aiModel");
  const [check, setCheck] = useState<CheckState>({ state: "idle" });
  const request = useRef<AbortController | null>(null);
  const settings = { aiApiFormat: format, aiApiBaseUrl: baseUrl, aiApiKey: apiKey, aiModel: model };
  const problems = getAIConfigProblems(settings);

  useEffect(() => {
    request.current?.abort();
    setCheck({ state: "idle" });
  }, [format, baseUrl, apiKey, model]);
  useEffect(() => () => request.current?.abort(), []);

  function run() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setCheck({ state: "testing" });
    const timeout = setTimeout(() => controller.abort(new Error("timeout")), 30_000);
    testAIConnection(settings, settingsWireFetch, controller.signal)
      .then((ms) => request.current === controller && setCheck({ state: "ok", ms }))
      .catch((error) => {
        if (request.current !== controller) return;
        const detail = controller.signal.aborted ? "timeout" : errorMessage(error);
        const kind = classifyAIError(detail);
        setCheck({
          state: "error",
          title: t(`ai.errors.${kind}.title`),
          fix: t(`ai.errors.${kind}.fix`),
          detail,
        });
      })
      .finally(() => clearTimeout(timeout));
  }

  const description =
    problems.length > 0
      ? t("ai.setupDescription", {
          missing: problems.map((problem) => t(`ai.setupMissing.${problem}`)).join(t("ai.setupMissingSeparator")),
        })
      : check.state === "ok"
        ? t("settings.aiConnection.ok", { ms: check.ms })
        : check.state === "error"
          ? t("settings.aiConnection.failed", { title: check.title, fix: check.fix })
          : t("settings.aiConnection.checkHint");

  return (
    <SettingRow
      title={t("settings.aiConnection.check")}
      description={description}
      className={cn(check.state === "error" && "[&_p]:text-destructive")}
    >
      <Button
        variant="outline"
        size="sm"
        className="h-7 text-[13px]"
        disabled={problems.length > 0 || check.state === "testing"}
        title={check.state === "error" ? check.detail : undefined}
        onClick={run}
      >
        {check.state === "testing" ? <Loader2 className="size-3.5 animate-spin" /> : <PlugZap className="size-3.5" />}
        {t("settings.aiConnection.checkButton")}
      </Button>
    </SettingRow>
  );
}
