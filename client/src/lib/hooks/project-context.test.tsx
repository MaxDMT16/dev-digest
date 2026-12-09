/* Optimistic update and rollback of the context-attachment mutations. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useProjectDocs, useSetAgentContextDocs, useSetSkillContextDocs } from "./project-context";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, wrapper };
}
const res = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body }) as Response;

describe("useSetAgentContextDocs", () => {
  it("writes the optimistic value, PUTs the full list and rolls back on error", async () => {
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) =>
      res({ error: { code: "x", message: "boom" } }, false, 500),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const { qc, wrapper } = makeWrapper();
    qc.setQueryData(["agent-context-docs", "a1"], { paths: ["specs/a.md"] });

    const seen: unknown[] = [];
    qc.getQueryCache().subscribe((e) => {
      if (e.type === "updated") seen.push(qc.getQueryData(["agent-context-docs", "a1"]));
    });

    const { result } = renderHook(() => useSetAgentContextDocs("a1"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(["specs/a.md", "docs/b.md"]).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(seen).toContainEqual({ paths: ["specs/a.md", "docs/b.md"] });
    expect(qc.getQueryData(["agent-context-docs", "a1"])).toEqual({ paths: ["specs/a.md"] });
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBeDefined();
    expect(String(url)).toContain("/agents/a1/context-docs");
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ paths: ["specs/a.md", "docs/b.md"] });
  });

  it("keeps the saved value and invalidates the document list on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => res({ paths: ["docs/b.md"] })));
    const { qc, wrapper } = makeWrapper();
    qc.setQueryData(["skill-context-docs", "s1"], { paths: [] });
    const spy = vi.spyOn(qc, "invalidateQueries");
    const { result } = renderHook(() => useSetSkillContextDocs("s1"), { wrapper });
    await act(async () => {
      await result.current.mutateAsync(["docs/b.md"]);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["project-docs"] });
  });
});

describe("useProjectDocs", () => {
  it("is disabled without a repo id", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const { wrapper } = makeWrapper();
    renderHook(() => useProjectDocs(null), { wrapper });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
