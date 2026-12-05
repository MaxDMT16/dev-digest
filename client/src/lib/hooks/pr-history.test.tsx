import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React, { type ReactNode } from "react";
import { usePrHistory } from "./pr-history";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

function setup() {
  const fetchMock = vi.fn(async (_url: string) => json({ history: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper, fetchMock };
}

describe("usePrHistory", () => {
  it("does not fetch until ready, then caches under ['pr-history', prId, headSha]", async () => {
    const { qc, wrapper, fetchMock } = setup();
    const { rerender } = renderHook(({ ready }) => usePrHistory("pr-1", "sha1", ready), {
      wrapper,
      initialProps: { ready: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    rerender({ ready: true });
    await waitFor(() => expect(qc.getQueryData(["pr-history", "pr-1", "sha1"])).toEqual({ history: [] }));
    expect(fetchMock.mock.calls.map((c) => String(c[0])).some((u) => u.endsWith("/pulls/pr-1/history"))).toBe(true);
  });

  it("does not fetch without a prId", () => {
    const { wrapper, fetchMock } = setup();
    renderHook(() => usePrHistory(null, "sha1", true), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
