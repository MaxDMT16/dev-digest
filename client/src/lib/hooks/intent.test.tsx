/* intent hooks — auto-derive gating and cache seeding on regenerate. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { type ReactNode } from "react";
import type { PrIntentRecord } from "@devdigest/shared";
import { useAutoDeriveIntent, useDeriveIntent, usePrIntent } from "./intent";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const rec = (over: Partial<PrIntentRecord> = {}): PrIntentRecord => ({
  pr_id: "pr-1",
  intent: "Do the thing.",
  in_scope: [],
  out_of_scope: [],
  risk_areas: [],
  confidence: "high",
  sources: [],
  model: null,
  tokens_in: null,
  tokens_out: null,
  cost_usd: null,
  head_sha: null,
  derived_at: "2026-11-29T00:00:00.000Z",
  ...over,
});

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

function setup(initial: PrIntentRecord | null, derived: PrIntentRecord = rec()) {
  const fetchMock = vi.fn(async (_u: string, init?: RequestInit) =>
    init?.method === "POST" ? json(derived) : json({ intent: initial }),
  );
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <React.StrictMode>
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    </React.StrictMode>
  );
  const posts = () => fetchMock.mock.calls.filter(([, i]) => i?.method === "POST");
  return { qc, wrapper, posts, fetchMock };
}

describe("useAutoDeriveIntent", () => {
  it("derives exactly once when ready and no intent exists", async () => {
    const { wrapper, posts, qc } = setup(null);
    const { rerender } = renderHook(() => useAutoDeriveIntent("pr-1", true), { wrapper });
    await waitFor(() => expect(posts()).toHaveLength(1));
    await waitFor(() => expect(qc.getQueryData(["pr-intent", "pr-1"])).toEqual({ intent: rec() }));
    rerender();
    expect(posts()).toHaveLength(1);
    expect(JSON.parse(String(posts()[0]?.[1]?.body))).toEqual({ force: false });
  });

  it("does not derive when not ready", async () => {
    const { wrapper, posts, fetchMock } = setup(null);
    renderHook(() => useAutoDeriveIntent("pr-1", false), { wrapper });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(posts()).toHaveLength(0);
  });

  it("does not derive when an intent already exists", async () => {
    const { wrapper, posts, fetchMock } = setup(rec());
    renderHook(() => useAutoDeriveIntent("pr-1", true), { wrapper });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    expect(posts()).toHaveLength(0);
  });

  it("does not retry automatically after an error", async () => {
    const fetchMock = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === "POST"
        ? ({ ok: false, status: 500, json: async () => ({ error: { message: "boom" } }) } as Response)
        : json({ intent: null }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={qc}>{children}</QueryClientProvider>
    );
    renderHook(() => useAutoDeriveIntent("pr-1", true), { wrapper });
    await waitFor(() => expect(fetchMock.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1));
    await act(async () => {});
    expect(fetchMock.mock.calls.filter(([, i]) => i?.method === "POST")).toHaveLength(1);
  });
});

describe("useDeriveIntent", () => {
  it("regenerate sends force true and updates the cache", async () => {
    const { wrapper, posts } = setup(rec({ intent: "Old." }), rec({ intent: "New." }));
    const { result } = renderHook(() => ({ read: usePrIntent("pr-1"), derive: useDeriveIntent("pr-1") }), {
      wrapper,
    });
    await waitFor(() => expect(result.current.read.data?.intent?.intent).toBe("Old."));
    await act(async () => {
      await result.current.derive.mutateAsync({ force: true });
    });
    expect(JSON.parse(String(posts()[0]?.[1]?.body))).toEqual({ force: true });
    await waitFor(() => expect(result.current.read.data?.intent?.intent).toBe("New."));
  });
});
