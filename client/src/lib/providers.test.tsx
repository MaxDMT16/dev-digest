import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClientProvider, useMutation } from "@tanstack/react-query";
import { makeQueryClient } from "./providers";
import { notify } from "./toast";
import { useCiAutoSync, useCiSync, useDeleteCiInstallation, useDownloadCiZip, useInstallCi } from "./hooks/ci";

const failing = () =>
  vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ message: "boom", code: "internal" }), text: async () => "boom" }) as unknown as Response);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup() {
  vi.stubGlobal("fetch", failing());
  const error = vi.spyOn(notify, "error").mockImplementation(() => {});
  const qc = makeQueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { error, wrapper };
}

describe("global error toast", () => {
  it("does not toast for CI mutations that render their error inline", async () => {
    const { error, wrapper } = setup();
    const hooks = renderHook(
      () => ({ install: useInstallCi("a1"), zip: useDownloadCiZip("a1"), del: useDeleteCiInstallation(), sync: useCiSync() }),
      { wrapper },
    );
    await act(async () => {
      await Promise.allSettled([
        hooks.result.current.install.mutateAsync({ repo_id: "r", triggers: ["opened"], post_as: "github_review", mode: "pr" } as never),
        hooks.result.current.zip.mutateAsync({ repo_id: "r", triggers: ["opened"], post_as: "github_review", mode: "zip" } as never),
        hooks.result.current.del.mutateAsync("i1"),
        hooks.result.current.sync.mutateAsync({ force: true }),
      ]);
    });
    await waitFor(() => expect(hooks.result.current.del.isError).toBe(true));
    expect(error).not.toHaveBeenCalled();
  });

  it("still toasts for other mutations", async () => {
    const { error, wrapper } = setup();
    const { result } = renderHook(() => useMutation({ mutationFn: async () => Promise.reject(new Error("nope")) }), { wrapper });
    await act(async () => {
      await result.current.mutateAsync().catch(() => {});
    });
    expect(error).toHaveBeenCalledWith("nope");
  });

  it("does not toast when the background auto-sync fails", async () => {
    const { error, wrapper } = setup();
    const { result } = renderHook(() => useCiAutoSync(), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(error).not.toHaveBeenCalled();
  });
});
