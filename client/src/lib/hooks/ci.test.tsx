import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CiAutoSync } from "@/components/ci-auto-sync";
import { apiFetchBlob, ApiError } from "../api";
import { useAgentCiInstallations, useCiRuns, useDeleteCiInstallation, useCiSync } from "./ci";

const ok = (body: unknown, status = 200) =>
  ({ ok: true, status, json: async () => body, blob: async () => new Blob(["zip"], { type: "application/zip" }) }) as Response;

function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } });
}
const wrapperFor = (qc: QueryClient) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const urls = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => `${(c[1] as RequestInit | undefined)?.method ?? "GET"} ${String(c[0]).replace("http://localhost:3001", "")}`);

describe("ci hooks: keys and requests", () => {
  it("useAgentCiInstallations and useCiRuns use the planned keys and endpoints", async () => {
    const fetchMock = vi.fn(async (url: string) =>
      ok(String(url).includes("/ci/runs") ? { runs: [], notices: [], installations: [] } : { agent_slug: "s", items: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const qc = makeClient();
    const wrapper = wrapperFor(qc);
    const a = renderHook(() => useAgentCiInstallations("agent-1"), { wrapper });
    const all = renderHook(() => useCiRuns(), { wrapper });
    const one = renderHook(() => useCiRuns("agent-1"), { wrapper });
    await waitFor(() => expect(a.result.current.isSuccess && all.result.current.isSuccess && one.result.current.isSuccess).toBe(true));
    expect(qc.getQueryCache().find({ queryKey: ["ci", "installations", "agent-1"] })).toBeDefined();
    expect(qc.getQueryCache().find({ queryKey: ["ci", "runs", "all"] })).toBeDefined();
    expect(qc.getQueryCache().find({ queryKey: ["ci", "runs", "agent-1"] })).toBeDefined();
    expect(urls(fetchMock).sort()).toEqual([
      "GET /agents/agent-1/ci/installations",
      "GET /ci/runs",
      "GET /ci/runs?agent_id=agent-1",
    ]);
  });

  it("useDeleteCiInstallation sends DELETE only and refreshes CI lists but not the sync query", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "DELETE" ? ({ ok: true, status: 204 } as Response) : ok({ runs: [], notices: [], installations: [] }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const qc = makeClient();
    const wrapper = wrapperFor(qc);
    const runs = renderHook(() => useCiRuns(), { wrapper });
    await waitFor(() => expect(runs.result.current.isSuccess).toBe(true));
    qc.setQueryData(["ci", "sync"], { checked: 0 });
    const del = renderHook(() => useDeleteCiInstallation(), { wrapper });
    await act(async () => {
      await del.result.current.mutateAsync("inst-1");
    });
    await waitFor(() => expect(urls(fetchMock).filter((u) => u === "GET /ci/runs")).toHaveLength(2));
    expect(urls(fetchMock)).toContain("DELETE /ci/installations/inst-1");
    expect(qc.getQueryState(["ci", "sync"])?.isInvalidated).toBeFalsy();
  });

  it("useCiSync posts force:true (Refresh, AC-70)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      ok({ checked: 1, ingested: 0, rejected: 0, host: { state: "ok", last_success_at: null, next_check_at: null } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useCiSync(), { wrapper: wrapperFor(makeClient()) });
    await act(async () => {
      await result.current.mutateAsync(undefined);
    });
    expect(urls(fetchMock)).toEqual(["POST /ci/sync"]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ force: true });
  });
});

describe("apiFetchBlob", () => {
  it("returns a Blob on success and parses errors like apiFetch", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(null)));
    const blob = await apiFetchBlob("/agents/a/ci/zip", { method: "POST", body: "{}" });
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("application/zip");

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        json: async () => ({ error: { code: "ci_runner_bundle_missing", message: "no bundle", details: { a: 1 } } }),
      }) as Response),
    );
    await expect(apiFetchBlob("/x")).rejects.toMatchObject({ status: 503, code: "ci_runner_bundle_missing" });
    await expect(apiFetchBlob("/x")).rejects.toBeInstanceOf(ApiError);
  });
});

describe("CiAutoSync (AC-115)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("calls POST /ci/sync on mount and again after 60 s, invalidating lists only when something was ingested", async () => {
    let ingested = 0;
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (String(url).endsWith("/ci/sync")) {
        return ok({ checked: ingested ? 1 : 0, ingested, rejected: 0, host: { state: "ok", last_success_at: null, next_check_at: null } });
      }
      return ok({ runs: [], notices: [], installations: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const qc = makeClient();
    qc.setQueryData(["ci", "runs", "all"], { runs: [], notices: [], installations: [] });
    const spy = vi.spyOn(qc, "invalidateQueries");
    render(
      <QueryClientProvider client={qc}>
        <CiAutoSync />
      </QueryClientProvider>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(urls(fetchMock)).toEqual(["POST /ci/sync"]);
    expect(spy).not.toHaveBeenCalled();

    ingested = 2;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59_000);
    });
    expect(urls(fetchMock)).toEqual(["POST /ci/sync"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10); // React Query batches notifications with a 0 ms timer
    });
    expect(urls(fetchMock).filter((u) => u === "POST /ci/sync")).toHaveLength(2);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["ci", "runs"] });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["ci", "installations"] });
  });

  it("does not poll while the browser tab is hidden", () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ checked: 0, ingested: 0, rejected: 0, host: {} })));
    const qc = makeClient();
    render(
      <QueryClientProvider client={qc}>
        <CiAutoSync />
      </QueryClientProvider>,
    );
    const options = qc.getQueryCache().find({ queryKey: ["ci", "sync"] })?.options as { refetchIntervalInBackground?: boolean } | undefined;
    expect(options?.refetchIntervalInBackground).toBe(false);
  });
});
