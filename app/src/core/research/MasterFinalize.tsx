import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { rememberFinal } from "./ReportStyle";
import { Check, FolderCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { documentKey } from "./DocumentFile";
import { canCleanupMaster, cleanupMaster } from "./PptMasterCleanup";

const cleared = "labweave:master-job-cleared";

export function MasterFinalize({ root, path }: { root: string; path: string }) {
  const { t } = useTranslation("research");
  const [remember, setRemember] = useState(false);
  const [state, setState] = useState<"hidden" | "ready" | "confirm" | "busy" | "done" | "error">("hidden");
  useEffect(() => {
    let stale = false;
    setState("hidden");
    setRemember(false);
    void canCleanupMaster(root, path).then((available) => {
      if (!stale && available) setState("ready");
    });
    // 成品打开后，任务条和版本面板可能同时显示同一份原稿。
    const finish = (event: Event) => {
      if ((event as CustomEvent<string>).detail === documentKey(path)) {
        stale = true;
        setState("done");
      }
    };
    window.addEventListener(cleared, finish);
    return () => {
      stale = true;
      window.removeEventListener(cleared, finish);
    };
  }, [root, path]);

  if (state === "hidden") return null;
  if (state === "done")
    return (
      <p role="status" className="text-muted-foreground flex w-full items-center gap-1.5 px-2 py-1 text-xs">
        <Check className="size-4 shrink-0" />
        {t("report.studio.cleanupDone")}
      </p>
    );
  if (state === "ready")
    return (
      <Button
        size="sm"
        variant="outline"
        className="my-1 h-auto w-full gap-1.5 py-1.5 text-xs whitespace-normal"
        onClick={() => setState("confirm")}
      >
        <FolderCheck className="size-4" /> {t("report.studio.finalize")}
      </Button>
    );

  const busy = state === "busy";
  const confirm = async () => {
    setState("busy");
    try {
      await cleanupMaster(root, path);
      if (remember) {
        try {
          rememberFinal(root, path);
        } catch {
          toast.error(t("reportAssets.storageError"));
        }
      }
      window.dispatchEvent(new CustomEvent(cleared, { detail: documentKey(path) }));
    } catch {
      setState("error");
    }
  };
  return (
    <div className="bg-muted/60 my-1 w-full space-y-2 rounded-lg border p-2.5 text-[13px] leading-relaxed">
      <p>{t("report.studio.cleanupHint", { file: path.split(/[\\/]/).at(-1) })}</p>
      <label className="flex cursor-pointer items-center gap-2">
        <Checkbox checked={remember} disabled={busy} onCheckedChange={(value) => setRemember(value === true)} />
        {t("reportAssets.rememberFinal")}
      </label>
      {state === "error" && (
        <p role="alert" className="text-destructive">
          {t("report.errors.masterCleanup")}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-1">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setState("ready")}>
          {t("report.cancel")}
        </Button>
        <Button size="sm" disabled={busy} onClick={confirm}>
          {t(busy ? "report.studio.cleanupBusy" : "report.studio.cleanupConfirm")}
        </Button>
      </div>
    </div>
  );
}
