import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  buttons: vi.fn(),
  close: vi.fn(),
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => "progress-toast"),
    dismiss: vi.fn(),
  },
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: mocks.invoke,
  Channel: class Channel {
    onmessage: (message: unknown) => void = () => undefined;
  },
}));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: async () => "0.3.2" }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ close: mocks.close }) }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { buttons: mocks.buttons } }));
vi.mock("@/utils/platform", () => ({ isWeb: false }));
vi.mock("sonner", () => ({ toast: mocks.toast }));
vi.mock("i18next", () => ({
  default: { t: (key: string) => key, exists: (key: string) => key.startsWith("errors.APP_UPDATE_") },
}));

import {
  cancelAppUpdateOnClose,
  checkForAppUpdate,
  finishAppUpdateOnClose,
  formatAppVersion,
  isAppUpdateWaitingForClose,
} from "./AppUpdate";

const available = { version: "0.3.3", currentVersion: "0.3.2", notes: "改了几处" };

describe("AppUpdate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.toast.loading.mockReturnValue("progress-toast");
  });

  it.each([
    ["0.3.5+1", "0.3.5.1"],
    ["10.20.30+42", "10.20.30.42"],
    ["0.3.5", "0.3.5"],
    ["0.3.5-mcp.2+1", "0.3.5-mcp.2+1"],
    ["0.3.5+1.sha", "0.3.5+1.sha"],
    ["0.3.5+abc", "0.3.5+abc"],
  ])("formats only numeric app build numbers for display: %s", (version, display) => {
    expect(formatAppVersion(version)).toBe(display);
  });

  it("reports an up-to-date app only when checking by hand", async () => {
    mocks.invoke.mockResolvedValue(null);
    await checkForAppUpdate({ manual: false });
    expect(mocks.toast.success).not.toHaveBeenCalled();

    await checkForAppUpdate({ manual: true });
    expect(mocks.toast.success).toHaveBeenCalledTimes(1);
    expect(mocks.buttons).not.toHaveBeenCalled();
  });

  it("keeps automatic check failures quiet but shows them when checking by hand", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.invoke.mockRejectedValue("APP_UPDATE_CHECK_FAILED");
    await checkForAppUpdate({ manual: false });
    expect(mocks.toast.error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();

    await checkForAppUpdate({ manual: true });
    expect(mocks.toast.error).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("does nothing more when the user chooses later", async () => {
    mocks.invoke.mockResolvedValueOnce(available);
    mocks.buttons.mockResolvedValueOnce("later");
    await checkForAppUpdate({ manual: false });
    expect(mocks.buttons).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).toHaveBeenCalledTimes(1);
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("downloads, then closes through the normal close flow and finishes there", async () => {
    mocks.invoke.mockResolvedValueOnce(available).mockResolvedValueOnce(true);
    mocks.buttons.mockResolvedValueOnce("update");
    await checkForAppUpdate({ manual: true });

    expect(mocks.invoke).toHaveBeenNthCalledWith(2, "app_update_download", { onProgress: expect.anything() });
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(isAppUpdateWaitingForClose()).toBe(true);

    mocks.invoke.mockResolvedValueOnce(undefined);
    await finishAppUpdateOnClose();
    expect(mocks.invoke).toHaveBeenLastCalledWith("app_update_finish");
    expect(isAppUpdateWaitingForClose()).toBe(false);
  });

  it("drops the downloaded update when the close flow is cancelled", async () => {
    mocks.invoke.mockResolvedValueOnce(available).mockResolvedValueOnce(false);
    mocks.buttons.mockResolvedValueOnce("update");
    await checkForAppUpdate({ manual: false });
    expect(isAppUpdateWaitingForClose()).toBe(true);

    mocks.invoke.mockResolvedValueOnce(undefined);
    await cancelAppUpdateOnClose();
    expect(mocks.invoke).toHaveBeenLastCalledWith("app_update_discard");
    expect(mocks.toast.dismiss).toHaveBeenCalledWith("progress-toast");
    expect(mocks.toast.info).toHaveBeenCalledTimes(1);
    expect(isAppUpdateWaitingForClose()).toBe(false);

    // 没在等更新时，取消关闭什么也不做
    await cancelAppUpdateOnClose();
    expect(mocks.toast.info).toHaveBeenCalledTimes(1);
  });

  it("stops after a failed download without closing the window", async () => {
    mocks.invoke.mockResolvedValueOnce(available).mockRejectedValueOnce("APP_UPDATE_SIGNATURE_INVALID");
    mocks.buttons.mockResolvedValueOnce("update");
    await checkForAppUpdate({ manual: false });
    expect(mocks.toast.error).toHaveBeenCalledWith("errors.APP_UPDATE_SIGNATURE_INVALID", { id: "progress-toast" });
    expect(mocks.close).not.toHaveBeenCalled();
    expect(isAppUpdateWaitingForClose()).toBe(false);

    // 失败以后还能再查
    mocks.invoke.mockResolvedValueOnce(null);
    await checkForAppUpdate({ manual: true });
    expect(mocks.toast.success).toHaveBeenCalledTimes(1);
  });

  it("turns an install failure at close into a readable error", async () => {
    mocks.invoke.mockResolvedValueOnce(available).mockResolvedValueOnce(false);
    mocks.buttons.mockResolvedValueOnce("update");
    await checkForAppUpdate({ manual: false });

    mocks.invoke.mockRejectedValueOnce("APP_UPDATE_INSTALL_FAILED");
    await expect(finishAppUpdateOnClose()).rejects.toThrow("errors.APP_UPDATE_INSTALL_FAILED");
    expect(isAppUpdateWaitingForClose()).toBe(false);
  });
});
