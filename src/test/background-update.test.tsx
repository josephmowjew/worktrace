import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useBackgroundUpdate } from "../hooks/useBackgroundUpdate";
import { UpdateReadyDialog } from "../components/ui/UpdateReadyDialog";

type Payload = {
  status: string;
  currentVersion: string;
  latestVersion: string | null;
  notes: string | null;
  pubDate: string | null;
  error: string | null;
};

const listeners: Array<(event: { payload: Payload }) => void> = [];
const listenMock = vi.fn(async (_event: string, handler: (event: { payload: Payload }) => void) => {
  listeners.push(handler);
  return () => {
    const index = listeners.indexOf(handler);
    if (index >= 0) listeners.splice(index, 1);
  };
});

const getUpdateStatusMock = vi.fn();
const installAppUpdateMock = vi.fn();

vi.mock("@tauri-apps/api/event", () => ({
  listen: (event: string, handler: (event: { payload: Payload }) => void) => listenMock(event, handler),
}));

vi.mock("../lib/api/appUpdates", () => ({
  getUpdateStatus: () => getUpdateStatusMock(),
  installAppUpdate: () => installAppUpdateMock(),
}));

const READY: Payload = {
  status: "ready",
  currentVersion: "0.2.0",
  latestVersion: "0.3.0",
  notes: "New weekly view",
  pubDate: "2026-11-20T00:00:00Z",
  error: null,
};

function emit(payload: Payload) {
  act(() => {
    for (const handler of [...listeners]) handler({ payload });
  });
}

describe("useBackgroundUpdate", () => {
  beforeEach(() => {
    listeners.length = 0;
    listenMock.mockClear();
    getUpdateStatusMock.mockReset();
    installAppUpdateMock.mockReset();
    // The hook only talks to Tauri when the runtime is present.
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  it("surfaces an update that was already downloaded before the window mounted", async () => {
    getUpdateStatusMock.mockResolvedValue(READY);

    const { result } = renderHook(() => useBackgroundUpdate());

    await waitFor(() => expect(result.current.stagedUpdate).not.toBeNull());
    expect(result.current.stagedUpdate).toMatchObject({ version: "0.3.0", currentVersion: "0.2.0" });
    expect(result.current.isPromptVisible).toBe(true);
  });

  it("stays quiet when nothing has been downloaded", async () => {
    getUpdateStatusMock.mockResolvedValue({
      status: "idle",
      currentVersion: "0.2.0",
      latestVersion: null,
      notes: null,
      pubDate: null,
    });

    const { result } = renderHook(() => useBackgroundUpdate());

    await waitFor(() => expect(getUpdateStatusMock).toHaveBeenCalled());
    expect(result.current.stagedUpdate).toBeNull();
    expect(result.current.isPromptVisible).toBe(false);
  });

  it("shows the prompt when the background check finishes later", async () => {
    getUpdateStatusMock.mockResolvedValue({
      status: "idle",
      currentVersion: "0.2.0",
      latestVersion: null,
      notes: null,
      pubDate: null,
    });

    const { result } = renderHook(() => useBackgroundUpdate());
    await waitFor(() => expect(listeners.length).toBe(1));

    emit(READY);

    await waitFor(() => expect(result.current.stagedUpdate?.version).toBe("0.3.0"));
    expect(result.current.isPromptVisible).toBe(true);
  });

  it("ignores in-progress and failed background checks", async () => {
    getUpdateStatusMock.mockResolvedValue({
      status: "idle",
      currentVersion: "0.2.0",
      latestVersion: null,
      notes: null,
      pubDate: null,
    });

    const { result } = renderHook(() => useBackgroundUpdate());
    await waitFor(() => expect(listeners.length).toBe(1));

    emit({ ...READY, status: "downloading", notes: null });
    emit({ ...READY, status: "error", error: "No connection" });

    expect(result.current.stagedUpdate).toBeNull();
    expect(result.current.isPromptVisible).toBe(false);
  });

  it("hides the prompt on dismiss and brings it back on an explicit check", async () => {
    getUpdateStatusMock.mockResolvedValue(READY);

    const { result } = renderHook(() => useBackgroundUpdate());
    await waitFor(() => expect(result.current.isPromptVisible).toBe(true));

    act(() => result.current.dismiss());
    expect(result.current.isPromptVisible).toBe(false);
    // Dismissing never discards the download.
    expect(result.current.stagedUpdate?.version).toBe("0.3.0");

    act(() => result.current.show());
    expect(result.current.isPromptVisible).toBe(true);
  });

  it("prompts again for a newer version after a dismissal", async () => {
    getUpdateStatusMock.mockResolvedValue(READY);

    const { result } = renderHook(() => useBackgroundUpdate());
    await waitFor(() => expect(result.current.isPromptVisible).toBe(true));

    act(() => result.current.dismiss());
    expect(result.current.isPromptVisible).toBe(false);

    emit({ ...READY, latestVersion: "0.4.0" });

    await waitFor(() => expect(result.current.stagedUpdate?.version).toBe("0.4.0"));
    expect(result.current.isPromptVisible).toBe(true);
  });

  it("reports an install failure instead of throwing", async () => {
    getUpdateStatusMock.mockResolvedValue(READY);
    installAppUpdateMock.mockRejectedValue(new Error("The installer could not start"));

    const { result } = renderHook(() => useBackgroundUpdate());
    await waitFor(() => expect(result.current.isPromptVisible).toBe(true));

    await act(async () => {
      await result.current.install();
    });

    expect(result.current.installError).toBe("The installer could not start");
    expect(result.current.isInstalling).toBe(false);
    // The update is still staged, so the user can retry.
    expect(result.current.stagedUpdate?.version).toBe("0.3.0");
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("does not touch the backend outside the desktop app", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;

    const { result } = renderHook(() => useBackgroundUpdate());

    expect(result.current.stagedUpdate).toBeNull();
    expect(getUpdateStatusMock).not.toHaveBeenCalled();
    expect(listenMock).not.toHaveBeenCalled();
  });
});

describe("UpdateReadyDialog", () => {
  const staged = {
    version: "0.3.0",
    currentVersion: "0.2.0",
    notes: "New weekly view",
    pubDate: "2026-11-20T00:00:00Z",
  };

  it("offers later and restart options", () => {
    const onInstall = vi.fn();
    const onDismiss = vi.fn();
    render(
      <UpdateReadyDialog update={staged} isInstalling={false} onInstall={onInstall} onDismiss={onDismiss} />,
    );

    expect(screen.getByRole("dialog", { name: "Update ready" })).toBeInTheDocument();
    expect(screen.getByText(/WorkTrace 0\.3\.0 has been downloaded/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onInstall).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Restart and update/ }));
    expect(onInstall).toHaveBeenCalledTimes(1);
  });

  it("shows progress and disables both actions while installing", () => {
    render(
      <UpdateReadyDialog update={staged} isInstalling onInstall={vi.fn()} onDismiss={vi.fn()} />,
    );

    expect(screen.getByRole("button", { name: /Restarting/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Later" })).toBeDisabled();
  });

  it("shows an install error so the user knows the restart did not happen", () => {
    render(
      <UpdateReadyDialog
        update={staged}
        isInstalling={false}
        installError="The installer could not start"
        onInstall={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("The installer could not start");
  });
});
