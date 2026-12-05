import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { type ReactNode } from "react";
import { useBlastRadius, useResyncBlast } from "./blast";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

function setup(fetchImpl: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(fetchImpl);
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper, fetchMock };
}

const urls = (m: ReturnType<typeof vi.fn>) => m.mock.calls.map((c) => String(c[0]));

describe("useBlastRadius", () => {
  it("does not fetch until ready, then caches under ['blast', prId, headSha]", async () => {
    const { qc, wrapper, fetchMock } = setup(async () => json({ changed_symbols: [], downstream: [], summary: "" }));
    const { rerender } = renderHook(({ ready }) => useBlastRadius("pr-1", "sha1", ready), {
      wrapper,
      initialProps: { ready: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(urls(fetchMock).some((u) => u.endsWith("/pulls/pr-1/blast-radius"))).toBe(true));
    await waitFor(() => expect(qc.getQueryData(["blast", "pr-1", "sha1"])).toBeDefined());
  });
});

describe("useResyncBlast", () => {
  it("POSTs resync, waits for index-state to advance, then invalidates ['blast', prId]", async () => {
    let stateCalls = 0;
    const { qc, wrapper, fetchMock } = setup(async (url, init) => {
      if (url.endsWith("/resync")) return json({ status: "accepted" }, 202);
      if (url.endsWith("/index-state")) {
        stateCalls += 1;
        return json({ status: "full", filesIndexed: 1, filesSkipped: 0, lastIndexedSha: "a", updatedAt: stateCalls < 3 ? "t1" : "t2" });
      }
      return json({});
    });
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useResyncBlast("repo-1", "pr-1"), { wrapper });
    await waitFor(() => expect(stateCalls).toBeGreaterThan(0));
    await act(async () => {
      result.current.resync();
    });
    const post = fetchMock.mock.calls.find((c) => String(c[0]).endsWith("/repos/repo-1/resync"));
    expect((post?.[1] as RequestInit).method).toBe("POST");
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["blast", "pr-1"] }), { timeout: 5000 });
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });

  it("stops waiting after the timeout when the index never advances", async () => {
    const { qc, wrapper } = setup(async (url) => {
      if (url.endsWith("/resync")) return json({ status: "no_clone" }, 202);
      return json({ status: "full", filesIndexed: 0, filesSkipped: 0, lastIndexedSha: "a", updatedAt: "t1" });
    });
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useResyncBlast("repo-1", "pr-1", 50), { wrapper });
    await waitFor(() => expect(qc.getQueryData(["repo-intel-state", "repo-1"])).toBeDefined());
    await act(async () => {
      result.current.resync();
    });
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["blast", "pr-1"] }));
    await waitFor(() => expect(result.current.isPending).toBe(false));
  });
});
