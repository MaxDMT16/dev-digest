/* Eval hooks: routes, polling while a run is active, and invalidation. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import {
  useEvalSummary,
  useCreateEvalCase,
  useStartEvalRun,
  usePromoteEvalRun,
  useEvalCaseDraft,
} from "./evals";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}
const res = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const summary = (active: boolean) => ({ active_run: active ? { id: "r1" } : null, runs: [] });

describe("useEvalSummary", () => {
  it("polls while a run is active and refreshes cases and dashboard when it ends", async () => {
    let active = true;
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => res(summary(active)));
    vi.stubGlobal("fetch", fetchSpy);
    const { qc, wrapper } = makeWrapper();
    const inv = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useEvalSummary("a1", 7), { wrapper });
    await waitFor(() => expect(result.current.data?.active_run).not.toBeNull());
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("/agents/a1/eval-summary?days=7");

    active = false;
    // Polling every 2 s picks up the finished run.
    await waitFor(() => expect(result.current.data?.active_run).toBeNull(), { timeout: 4000 });
    await waitFor(() => {
      expect(inv).toHaveBeenCalledWith({ queryKey: ["eval-cases", "a1"] });
      expect(inv).toHaveBeenCalledWith({ queryKey: ["eval-dashboard"] });
    });
    const calls = fetchSpy.mock.calls.length;
    expect(calls).toBeGreaterThanOrEqual(2);
  }, 10000);
});

describe("mutations", () => {
  it("case create POSTs the body and invalidates cases, summary prefix, dashboard and drafts", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) => res({ id: "c1" }, 201));
    vi.stubGlobal("fetch", fetchSpy);
    const { qc, wrapper } = makeWrapper();
    const inv = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useCreateEvalCase("a1"), { wrapper });
    const body = {
      name: "n",
      inputs: { diff: "d", files: [], pr_title: "", pr_description: "" },
      expectations: [],
    };
    await act(async () => {
      await result.current.mutateAsync(body);
    });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(String(url)).toContain("/agents/a1/eval-cases");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual(body);
    for (const key of [["eval-cases", "a1"], ["eval-summary", "a1"], ["eval-dashboard"], ["eval-case-draft"]]) {
      expect(inv).toHaveBeenCalledWith({ queryKey: key });
    }
  });

  it("start-run invalidates the summary prefix; promote also refreshes the agent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => res({ ok: 1 })));
    const { qc, wrapper } = makeWrapper();
    const inv = vi.spyOn(qc, "invalidateQueries");
    const start = renderHook(() => useStartEvalRun("a1"), { wrapper });
    await act(async () => {
      await start.result.current.mutateAsync();
    });
    expect(inv).toHaveBeenCalledWith({ queryKey: ["eval-summary", "a1"] });
    inv.mockClear();
    const promote = renderHook(() => usePromoteEvalRun("a1"), { wrapper });
    await act(async () => {
      await promote.result.current.mutateAsync("r1");
    });
    expect(inv).toHaveBeenCalledWith({ queryKey: ["agents"] });
    expect(inv).toHaveBeenCalledWith({ queryKey: ["agent", "a1"] });
    expect(inv).toHaveBeenCalledWith({ queryKey: ["eval-summary", "a1"] });
  });
});

describe("useEvalCaseDraft", () => {
  it("is not fetched until enabled", async () => {
    const fetchSpy = vi.fn(async (_url: string) => res({ draft: null }));
    vi.stubGlobal("fetch", fetchSpy);
    const { wrapper } = makeWrapper();
    const { result, rerender } = renderHook(({ on }) => useEvalCaseDraft("f1", on), {
      wrapper,
      initialProps: { on: false },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    rerender({ on: true });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(String(fetchSpy.mock.calls[0]?.[0] ?? "")).toContain("/findings/f1/eval-case-draft");
  });
});
