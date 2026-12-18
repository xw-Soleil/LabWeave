import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Settings } from "@/core/service/Settings";
import { getAIConfigProblems } from "@/core/service/dataManageService/aiEngine/AIProvider";
import type { LocalAgentId } from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { store } from "@/state";
import { composerMenuTriggerClass, isLocalAgentReady, LocalAgentModelMenu } from "@/sub/AIWindowLocalAgent";
import { useLocalAgentCatalog } from "@/sub/SettingsWindow/LocalAgentsPage";
import { useAtomValue } from "jotai";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  chatSourceAtom,
  reportAgentProblem,
  reportConnectionsAtom,
  reportSourceAtom,
  resolveReportSource,
  runReportAgent,
} from "./ReportModel";

const dotColors = {
  ready: "bg-green-600 dark:bg-green-400",
  checking: "bg-amber-500",
  failed: "bg-destructive",
  unknown: "bg-muted-foreground/55",
};
type Connection = { status: keyof typeof dotColors; label: string; detail?: string };

function StatusDot({ status, label }: Connection) {
  return (
    <span
      role="img"
      aria-label={label}
      data-connection={status}
      className={`size-[7px] shrink-0 rounded-full ${dotColors[status]}`}
    />
  );
}

export function ReportModelPicker({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation("research");
  const [catalog, refresh] = useLocalAgentCatalog();
  const [backend] = Settings.use("aiBackend");
  const [agentId] = Settings.use("aiLocalAgent");
  const [paths] = Settings.use("aiLocalAgentPaths");
  const [folder] = Settings.use("researchFolderPath");
  const [apiModel] = Settings.use("aiModel");
  const [aiApiKey] = Settings.use("aiApiKey");
  const [aiApiFormat] = Settings.use("aiApiFormat");
  const [aiApiBaseUrl] = Settings.use("aiApiBaseUrl");
  const checks = useAtomValue(reportConnectionsAtom, { store });
  const explicit = useAtomValue(reportSourceAtom, { store });
  const chat = useAtomValue(chatSourceAtom, { store });
  const source = resolveReportSource(explicit, chat, backend, agentId);
  const local = source.backend === "localAgent" ? source : undefined;
  const controls = local?.failed ? undefined : local?.controls;
  const name = local
    ? (catalog?.find((agent) => agent.id === local.agentId)?.name ?? local.agentName ?? local.agentId)
    : "API";
  const value = !explicit ? "chat" : (local?.agentId ?? "api");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const expires = Math.min(...Object.values(checks).map((check) => check?.expires ?? Infinity));
    if (!Number.isFinite(expires)) return;
    const expiry = setTimeout(
      () => {
        store.set(reportConnectionsAtom, (current) =>
          Object.fromEntries(
            Object.entries(current).filter(([, check]) => check && (!check.expires || check.expires > Date.now())),
          ),
        );
      },
      Math.max(0, expires - Date.now()),
    );
    return () => clearTimeout(expiry);
  }, [checks]);

  function localConnection(id: LocalAgentId): Connection {
    const agent = catalog?.find((item) => item.id === id);
    if (catalog && !isLocalAgentReady(agent, paths[id])) {
      return {
        status: "failed",
        label: t("ai.localAgent.missing"),
        detail: t("ai.localAgent.notFound", { name: agent?.name ?? id }),
      };
    }
    const check = checks[id];
    const current =
      check?.folder === folder && check.path === paths[id] && (!check.expires || check.expires > Date.now())
        ? check
        : undefined;
    if (current && !current.expires) return { status: "checking", label: t("report.connection.checking") };
    const problem = !folder
      ? "agentFolder"
      : ((local?.agentId === id ? local.failed?.problem : undefined) ?? current?.problem);
    if (problem)
      return {
        status: "failed",
        label: t("report.connection.failed"),
        detail: problem === "timeout" ? t("report.connection.timeout") : t(`report.errors.${problem}`),
      };
    if (current) return { status: "ready", label: t("report.connection.ready") };
    return { status: "unknown", label: t("report.connection.unknown") };
  }

  const api: Connection = getAIConfigProblems({ aiApiFormat, aiApiBaseUrl, aiApiKey, aiModel: apiModel }).length
    ? { status: "failed", label: t("ai.composer.sourceNotReady") }
    : { status: "unknown", label: t("report.connection.configured") };
  const active = local ? localConnection(local.agentId) : api;
  const currentName = explicit ? name : `${t("ai.composer.followChat")} · ${name}`;

  async function loadModels(id: LocalAgentId, model?: string) {
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    const previous = local?.agentId === id ? local.controls : undefined;
    const effort = model && model === previous?.currentModel ? previous.thoughtLevel?.current : undefined;
    const next = {
      backend: "localAgent" as const,
      agentId: id,
      agentName: catalog?.find((agent) => agent.id === id)?.name,
      controls: previous,
    };
    const busy = { ...next, loading: true };
    store.set(reportSourceAtom, busy);
    try {
      const result = await runReportAgent({ ...next, model, effort }, controller.signal);
      if (folder !== Settings.researchFolderPath || paths[id] !== Settings.aiLocalAgentPaths[id]) return;
      if (!controller.signal.aborted && store.get(reportSourceAtom) === busy)
        store.set(reportSourceAtom, { ...next, controls: result.controls });
    } catch (error) {
      if (folder !== Settings.researchFolderPath || paths[id] !== Settings.aiLocalAgentPaths[id]) return;
      if (!controller.signal.aborted && store.get(reportSourceAtom) === busy)
        store.set(reportSourceAtom, { ...next, failed: { problem: reportAgentProblem(error), model } });
    } finally {
      if (store.get(reportSourceAtom) === busy)
        store.set(reportSourceAtom, explicit?.backend === "localAgent" && explicit.loading ? null : explicit);
      if (pending.current === controller) pending.current = null;
    }
  }

  function option(id: LocalAgentId | "api" | "chat", title: string, connection: Connection, unavailable = false) {
    return (
      <DropdownMenuItem
        key={id}
        role="menuitemradio"
        aria-checked={id === value}
        title={connection.detail ?? connection.label}
        disabled={unavailable}
        onSelect={() => {
          pending.current?.abort();
          if (id === "chat") store.set(reportSourceAtom, null);
          else if (id === "api") store.set(reportSourceAtom, { backend: "api" });
          else void loadModels(id);
        }}
      >
        <StatusDot {...connection} />
        <span className="min-w-0 truncate">{title}</span>
        <span aria-hidden className="text-muted-foreground ml-auto max-w-28 truncate text-xs">
          {connection.label}
        </span>
        <span className="size-4 shrink-0">{id === value && <Check />}</span>
      </DropdownMenuItem>
    );
  }

  return (
    <div className="min-w-0 text-xs">
      <div className="flex min-w-0 items-center gap-0.5">
        <DropdownMenu
          onOpenChange={(open) => {
            if (open) refresh();
          }}
        >
          <DropdownMenuTrigger
            disabled={disabled}
            className={composerMenuTriggerClass}
            title={`${currentName} · ${active.detail ?? active.label}`}
          >
            <StatusDot {...active} />
            <span className="truncate">{name}</span>
            <ChevronDown className="size-3 shrink-0" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1rem)] rounded-xl">
            <DropdownMenuGroup>
              {option(
                "chat",
                `${t("ai.composer.followChat")} · ${backend === "api" ? "API" : (catalog?.find((a) => a.id === agentId)?.name ?? agentId)}`,
                backend === "api" ? api : localConnection(agentId),
              )}
              <DropdownMenuSeparator />
              {(catalog ?? []).map((agent) => {
                const ready = isLocalAgentReady(agent, paths[agent.id]);
                if (!ready && !["codex", "claude", "antigravity", local?.agentId].includes(agent.id)) return null;
                return option(agent.id, agent.name, localConnection(agent.id), !ready);
              })}
              <DropdownMenuSeparator />
              {option("api", ["API", apiModel].filter(Boolean).join(" · "), api)}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {local ? (
          <>
            {local.loading && (
              <LoaderCircle
                className="text-muted-foreground size-3.5 shrink-0 animate-spin"
                aria-label={t("ai.composer.loadingModels")}
              />
            )}
            {controls && (controls.models.length > 0 || (controls.thoughtLevel?.options.length ?? 0) > 1) ? (
              <LocalAgentModelMenu
                controls={controls}
                disabled={disabled || !!local.loading}
                onSelect={(id) => loadModels(local.agentId, id)}
                onSelectThoughtLevel={(id) => {
                  if (controls.thoughtLevel)
                    store.set(reportSourceAtom, {
                      ...local,
                      controls: { ...controls, thoughtLevel: { ...controls.thoughtLevel, current: id } },
                    });
                }}
              />
            ) : (
              !active.detail && (
                <button
                  type="button"
                  disabled={disabled || local.loading}
                  className={composerMenuTriggerClass}
                  onClick={() => void loadModels(local.agentId)}
                >
                  {local.loading
                    ? t("ai.composer.loadingModels")
                    : controls?.currentModel ||
                      (controls ? t("ai.composer.defaultModel") : t("ai.composer.loadModels"))}
                </button>
              )
            )}
          </>
        ) : (
          <span className="text-muted-foreground truncate" title={apiModel}>
            {api.status === "failed" ? api.label : apiModel}
          </span>
        )}
      </div>
      {local && active.detail && (
        <div role="alert" className="text-muted-foreground flex items-center gap-2 pl-2.5 text-[11px]">
          <span>{active.detail}</span>
          <button
            type="button"
            disabled={disabled || local.loading}
            className="text-foreground hover:bg-accent ml-auto shrink-0 cursor-pointer rounded-md px-2 py-1 disabled:opacity-50"
            onClick={() => {
              refresh();
              void loadModels(local.agentId, local.failed?.model ?? local.controls?.currentModel ?? undefined);
            }}
          >
            {t("ai.localAgent.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
