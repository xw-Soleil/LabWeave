import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Settings } from "@/core/service/Settings";
import { cn } from "@/utils/cn";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { Check, ChevronRight, Copy, Link2, Loader2, RefreshCw, Unlink } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { buildExternalAiMcpCommands, type ExternalAiMcpLaunch } from "./externalAiCommands";

type ClientId = "claudeCode" | "codex" | "claudeDesktop";
type ClientState = "unsupported" | "notInstalled" | "notConnected" | "connected" | "outdated" | "error";
/** Rust 端 external_ai_clients 给的一项 */
type ExternalAiClient = { id: ClientId; state: ClientState; problem: string | null; detail: string | null };
/** Rust 端的错误：code 在这里翻译，detail 是命令输出等原文 */
type ClientError = { code: string; detail: string | null };

const HOMEPAGES: Record<ClientId, string> = {
  claudeCode: "https://code.claude.com/docs/",
  codex: "https://github.com/openai/codex",
  claudeDesktop: "https://claude.ai/download",
};
const EXAMPLES = ["example1", "example2", "example3"] as const;

/** 「本机 AI 程序」里手动指定过的 claude、codex 位置，接入时用同一个程序 */
function hostOverrides(paths: Record<string, string>): Record<string, string> {
  return Object.fromEntries(["claude", "codex"].filter((id) => paths[id]).map((id) => [id, paths[id]]));
}

function asClientError(error: unknown): ClientError {
  if (error && typeof error === "object" && "code" in error && typeof error.code === "string")
    return { code: error.code, detail: "detail" in error && typeof error.detail === "string" ? error.detail : null };
  return { code: "failed", detail: String(error) };
}

/** 设置 → AI → 连接外部 AI：每个软件一行，点一下接入；下面是用法和手动配置 */
export default function ExternalAiPage() {
  const { t } = useTranslation("research");
  const [launch, setLaunch] = useState<ExternalAiMcpLaunch | null>(null);
  const [clients, setClients] = useState<ExternalAiClient[] | null>(null);
  const [paths] = Settings.use("aiLocalAgentPaths");

  const refresh = useCallback(() => {
    invoke<ExternalAiClient[]>("external_ai_clients", { overrides: hostOverrides(paths) }).then(setClients, (error) => {
      setClients([]);
      const { code } = asClientError(error);
      // 组件不在时整页已经有说明，不再弹
      if (code !== "componentMissing") toast.error(t(`settings.externalAi.errors.${code}`, { name: "LabWeave" }));
    });
  }, [paths, t]);

  useEffect(() => {
    invoke<ExternalAiMcpLaunch>("external_ai_mcp_launch")
      .then(setLaunch)
      .catch(() => setLaunch({ node: null, script: null, appHome: null, ownershipHelper: null }));
    refresh();
    // 用户去装软件、重启软件以后切回来，重新看一遍
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  if (!launch || !clients) return null;
  const commands = buildExternalAiMcpCommands(launch);

  return (
    <div className="flex max-w-[640px] flex-col gap-4 text-[13px] leading-relaxed">
      <p>{t("settings.externalAi.intro")}</p>
      <p className="text-muted-foreground">{t("settings.externalAi.live")}</p>
      {!commands ? (
        <p className="text-muted-foreground">{t("settings.externalAi.unavailable")}</p>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {clients
              .filter((client) => client.state !== "unsupported")
              .map((client) => (
                <ClientRow key={client.id} client={client} paths={paths} onChanged={refresh} />
              ))}
          </ul>
          <Usage />
          <Collapsible className="flex flex-col gap-3">
            <CollapsibleTrigger className="group text-muted-foreground hover:text-foreground flex items-center gap-1 self-start">
              <ChevronRight className="size-3.5 transition-transform group-data-[state=open]:rotate-90" />
              {t("settings.externalAi.manual.title")}
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-4">
              <p className="text-muted-foreground">{t("settings.externalAi.manual.hint")}</p>
              {!launch.node && <p className="text-destructive">{t("settings.externalAi.noNode")}</p>}
              <CommandBlock title={t("settings.externalAi.claudeCode")} text={commands.claudeCode} />
              <CommandBlock title={t("settings.externalAi.codex")} text={commands.codex} />
              <CommandBlock
                title={t("settings.externalAi.others")}
                hint={t("settings.externalAi.othersHint")}
                text={commands.json}
              />
              {launch.appHome && (
                <p className="text-muted-foreground">
                  {t("settings.externalAi.appHomeNote", { home: launch.appHome })}
                </p>
              )}
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </div>
  );
}

function ClientRow({
  client,
  paths,
  onChanged,
}: {
  client: ExternalAiClient;
  paths: Record<string, string>;
  onChanged: () => void;
}) {
  const { t } = useTranslation("research");
  const [busy, setBusy] = useState(false);
  const name = t(`settings.externalAi.${client.id}`);
  const { state } = client;

  const act = async (action: "connect" | "disconnect") => {
    setBusy(true);
    try {
      await invoke(action === "connect" ? "external_ai_client_connect" : "external_ai_client_disconnect", {
        clientId: client.id,
        overrides: hostOverrides(paths),
      });
      if (action === "connect")
        toast.success(t("settings.externalAi.connectedToast", { name }), {
          description: t(`settings.externalAi.ready.${client.id}`),
        });
      else toast.success(t("settings.externalAi.disconnectedToast", { name }));
    } catch (error) {
      const { code, detail } = asClientError(error);
      toast.error(
        t(`settings.externalAi.errors.${code}`, { name, defaultValue: t("settings.externalAi.errors.failed") }),
        {
          description: detail ?? undefined,
        },
      );
    } finally {
      setBusy(false);
      onChanged();
    }
  };

  return (
    <li className="border-border flex flex-col gap-2 rounded-md border p-3">
      <div className="flex items-center gap-2">
        <span className="font-medium">{name}</span>
        <span className="flex-1" />
        <span
          className={cn(
            "flex items-center gap-1.5 text-[12px]",
            state === "connected" ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              state === "connected"
                ? "bg-emerald-500"
                : state === "outdated" || state === "error"
                  ? "bg-amber-500"
                  : "bg-muted-foreground/40",
            )}
          />
          {t(`settings.externalAi.state.${state}`)}
        </span>
      </div>
      {state === "notInstalled" && (
        <p className="text-muted-foreground">
          {t("settings.externalAi.notInstalledHint", { name })}
          <span className="font-mono text-[12px] break-all select-text">{HOMEPAGES[client.id]}</span>
        </p>
      )}
      {state === "connected" && <p className="text-muted-foreground">{t(`settings.externalAi.ready.${client.id}`)}</p>}
      {state === "outdated" && <p className="text-muted-foreground">{t("settings.externalAi.outdatedHint")}</p>}
      {state === "error" && (
        <p className="text-destructive">
          {t(`settings.externalAi.errors.${client.problem ?? "failed"}`, {
            name,
            defaultValue: t("settings.externalAi.errors.failed"),
          })}
          {client.detail && (
            <code className="text-muted-foreground mt-1 block font-mono text-[12px] break-all whitespace-pre-wrap select-text">
              {client.detail}
            </code>
          )}
        </p>
      )}
      {(state === "notConnected" || state === "outdated") && client.id === "claudeCode" && (
        <p className="text-muted-foreground">{t("settings.externalAi.skillNote")}</p>
      )}
      {state !== "notInstalled" && (
        <div className="flex flex-wrap gap-1.5">
          {busy && <Loader2 className="text-muted-foreground my-1.5 size-3.5 animate-spin" />}
          {!busy && (state === "notConnected" || state === "outdated") && (
            <Button variant="outline" size="sm" className="h-7 text-[13px]" onClick={() => void act("connect")}>
              {state === "outdated" ? <RefreshCw className="size-3.5" /> : <Link2 className="size-3.5" />}
              {t(`settings.externalAi.${state === "outdated" ? "update" : "connect"}`)}
            </Button>
          )}
          {!busy && (state === "connected" || state === "outdated") && (
            <Button variant="ghost" size="sm" className="h-7 text-[13px]" onClick={() => void act("disconnect")}>
              <Unlink className="size-3.5" />
              {t("settings.externalAi.disconnect")}
            </Button>
          )}
          {!busy && state === "error" && (
            <Button variant="ghost" size="sm" className="h-7 text-[13px]" onClick={onChanged}>
              <RefreshCw className="size-3.5" />
              {t("settings.externalAi.refresh")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function Usage() {
  const { t } = useTranslation("research");
  return (
    <section className="flex flex-col gap-1.5">
      <span className="font-medium">{t("settings.externalAi.usage.title")}</span>
      <span className="text-muted-foreground">{t("settings.externalAi.usage.hint")}</span>
      <ul className="flex flex-col gap-1">
        {EXAMPLES.map((key) => (
          <li key={key} className="flex items-center gap-2">
            <span className="bg-muted rounded-md px-2 py-1 select-text">{t(`settings.externalAi.usage.${key}`)}</span>
            <CopyButton text={t(`settings.externalAi.usage.${key}`)} compact />
          </li>
        ))}
      </ul>
      <span className="text-muted-foreground">{t("settings.externalAi.usage.prompts")}</span>
    </section>
  );
}

function CopyButton({ text, compact }: { text: string; compact?: boolean }) {
  const { t } = useTranslation("research");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      toast.error(String(error));
    }
  };
  const label = copied ? t("settings.externalAi.copied") : t("settings.externalAi.copy");
  return (
    <Button
      variant={compact ? "ghost" : "outline"}
      size="sm"
      className={compact ? "size-7 p-0" : "h-7 text-[13px]"}
      onClick={copy}
      title={compact ? label : undefined}
      aria-label={compact ? label : undefined}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {!compact && label}
    </Button>
  );
}

function CommandBlock({ title, hint, text }: { title: string; hint?: string; text: string }) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        <CopyButton text={text} />
      </div>
      {hint && <span className="text-muted-foreground">{hint}</span>}
      <pre className="bg-muted text-foreground rounded-md p-2.5 font-mono text-[12px] break-all whitespace-pre-wrap select-text">
        {text}
      </pre>
    </section>
  );
}
