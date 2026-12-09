import React from "react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useGenerateBrief, usePrBrief } from "./brief";

afterEach(() => vi.unstubAllGlobals());

const record = { summary: "S", risks: [], review_focus: [], inputs: [], head_sha: "h1", model: "m", tokens_in: 1, tokens_out: 2, cost_usd: null, generated_at: "x" };
const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

function setup() {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    json({ brief: init?.method === "POST" ? record : null, stale: false }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return { fetchMock, qc, wrapper };
}

describe("brief hooks", () => {
  it("stays disabled until ready, then GETs under [brief, prId, headSha] and never POSTs on mount", async () => {
    const { fetchMock, qc, wrapper } = setup();
    const { result, rerender } = renderHook(({ ready }) => usePrBrief("pr-1", "h1", ready), { wrapper, initialProps: { ready: false } });
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toMatch(/\/pulls\/pr-1\/brief$/);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBeUndefined();
    expect(qc.getQueryData(["brief", "pr-1", "h1"])).toEqual({ brief: null, stale: false });
  });

  it("generate success writes the brief into the cache", async () => {
    const { fetchMock, qc, wrapper } = setup();
    const { result } = renderHook(() => useGenerateBrief("pr-1", "h1"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync();
    });
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(qc.getQueryData<{ brief: { summary: string } }>(["brief", "pr-1", "h1"])?.brief.summary).toBe("S");
  });

  it("a head change or tab-switch remount only ever GETs, never POSTs (AC-33)", async () => {
    const { fetchMock, qc, wrapper } = setup();
    const { result, rerender, unmount } = renderHook(({ sha }) => usePrBrief("pr-1", sha, true), {
      wrapper,
      initialProps: { sha: "h1" },
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // new head sha = new key = one more GET
    rerender({ sha: "h2" });
    await waitFor(() => expect(qc.getQueryData(["brief", "pr-1", "h2"])).toBeDefined());

    // tab switch: unmount and mount again
    unmount();
    const again = renderHook(() => usePrBrief("pr-1", "h2", true), { wrapper });
    await waitFor(() => expect(again.result.current.isSuccess).toBe(true));

    const calls = fetchMock.mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2);
    for (const c of calls) {
      expect(String(c[0])).toMatch(/\/pulls\/pr-1\/brief$/);
      expect(c[1]?.method).toBeUndefined();
    }
    expect(calls.some((c) => c[1]?.method === "POST")).toBe(false);
  });
});
