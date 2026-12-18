import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Settings } from "@/core/service/Settings";
import type { LocalAgentId } from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { store } from "@/state";
import { composerMenuTriggerClass, isLocalAgentReady, LocalAgentModelMenu } from "@/sub/AIWindowLocalAgent";
import { useLocalAgentCatalog } from "@/sub/SettingsWindow/LocalAgentsPage";
import { useAtomValue } from "jotai";
import { ChevronDown, LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { chatSourceAtom, reportSourceAtom, resolveReportSource, runReportAgent } from "./ReportModel";
import { reportErrorText } from "./ReportTask";

export function ReportModelPicker({ disabled = false }: { disabled?: boolean }) {
  const { t } = useTranslation("research");
  const [catalog, refresh] = useLocalAgentCatalog();
  const [backend] = Settings.use("aiBackend");
  const [agentId] = Settings.use("aiLocalAgent");
  const [paths] = Settings.use("aiLocalAgentPaths");
  const [apiModel] = Settings.use("aiModel");
  const explicit = useAtomValue(reportSourceAtom, { store });
  const chat = useAtomValue(chatSourceAtom, { store });
  const source = resolveReportSource(explicit, chat, backend, agentId);
  const local = source.backend === "localAgent" ? source : undefined;
  const controls = local?.controls;
  const name = local
    ? (catalog?.find((agent) => agent.id === local.agentId)?.name ?? local.agentName ?? local.agentId)
    : "API";
  const value = !explicit ? "chat" : (local?.agentId ?? "api");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function loadModels(id: LocalAgentId, model?: string) {
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    const previous = local?.agentId === id ? local.controls : undefined;
    const next = {
      backend: "localAgent" as const,
      agentId: id,
      agentName: catalog?.find((agent) => agent.id === id)?.name,
      controls: previous,
    };
    const busy = { ...next, loading: true };
    store.set(reportSourceAtom, busy);
    try {
      const result = await runReportAgent({ ...next, model }, controller.signal);
      if (!controller.signal.aborted && store.get(reportSourceAtom) === busy)
        store.set(reportSourceAtom, { ...next, controls: result.controls });
    } catch (error) {
      if (!controller.signal.aborted) toast.error(reportErrorText(error));
    } finally {
      if (store.get(reportSourceAtom) === busy) store.set(reportSourceAtom, next);
      if (pending.current === controller) pending.current = null;
    }
  }

  return (
    <div className="flex min-w-0 items-center gap-0.5 text-xs">
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) refresh();
        }}
      >
        <DropdownMenuTrigger
          disabled={disabled}
          className={composerMenuTriggerClass}
          title={explicit ? name : `${t("ai.composer.followChat")} · ${name}`}
        >
          <span className="truncate">{name}</span>
          <ChevronDown className="size-3 shrink-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56 rounded-xl">
          <DropdownMenuRadioGroup
            value={value}
            onValueChange={(id) => {
              pending.current?.abort();
              if (id === "chat") store.set(reportSourceAtom, null);
              else if (id === "api") store.set(reportSourceAtom, { backend: "api" });
              else void loadModels(id as LocalAgentId);
            }}
          >
            <DropdownMenuRadioItem value="chat">{t("ai.composer.followChat")}</DropdownMenuRadioItem>
            <DropdownMenuSeparator />
            {(catalog ?? []).map((agent) => {
              const ready = isLocalAgentReady(agent, paths[agent.id]);
              if (!ready && !["codex", "claude", "antigravity", local?.agentId].includes(agent.id)) return null;
              return (
                <DropdownMenuRadioItem value={agent.id} key={agent.id} disabled={!ready}>
                  {agent.name}
                  {!ready && (
                    <span className="text-muted-foreground ml-auto text-xs">{t("ai.localAgent.missing")}</span>
                  )}
                </DropdownMenuRadioItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuRadioItem value="api">
              API{" "}
              <span className="text-muted-foreground truncate text-xs">
                {apiModel || t("ai.composer.sourceNotReady")}
              </span>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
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
            <button
              type="button"
              disabled={disabled || local.loading}
              className={composerMenuTriggerClass}
              onClick={() => void loadModels(local.agentId)}
            >
              {local.loading
                ? t("ai.composer.loadingModels")
                : controls?.currentModel || (controls ? t("ai.composer.defaultModel") : t("ai.composer.loadModels"))}
            </button>
          )}
        </>
      ) : (
        <span className="text-muted-foreground truncate" title={apiModel}>
          {apiModel || t("ai.composer.sourceNotReady")}
        </span>
      )}
    </div>
  );
}
