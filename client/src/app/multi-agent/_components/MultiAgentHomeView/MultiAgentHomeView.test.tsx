import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import multiAgent from "../../../../../messages/en/multiAgent.json";
import { MultiAgentHomeView } from "./MultiAgentHomeView";

vi.mock("@/components/app-shell", () => ({
  AppShell: ({ children, crumb }: { children: React.ReactNode; crumb?: { label: string }[] }) => (
    <div>
      <nav aria-label="breadcrumb">{crumb?.map((c) => <span key={c.label}>{c.label}</span>)}</nav>
      {children}
    </div>
  ),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/multi-agent" }));
vi.mock("@/lib/repo-context", () => ({
  useActiveRepo: () => ({ repoId: "r1", repos: [], activeRepo: null, reposLoaded: true }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MultiAgentHomeView", () => {
  it("renders the breadcrumb, Configure run and the recent runs list (AC-43, 58)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const path = url.replace(/^https?:\/\/[^/]+/, "");
        const body = path === "/multi-agent-runs" ? { items: [] } : path === "/repos/r1/pulls" ? [] : [];
        return { ok: true, status: 200, statusText: "OK", json: async () => body } as Response;
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <NextIntlClientProvider locale="en" messages={{ multiAgent }}>
          <MultiAgentHomeView initialPrId={null} />
        </NextIntlClientProvider>
      </QueryClientProvider>,
    );
    const crumb = screen.getByRole("navigation", { name: "breadcrumb" });
    expect(crumb).toHaveTextContent("Multi-Agent Review");
    expect(crumb).toHaveTextContent("Configure run");
    expect(screen.getByRole("heading", { level: 1, name: "Run a Multi-Agent Review" })).toBeInTheDocument();
    expect(await screen.findByText("No multi-agent runs yet")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Recent multi-agent runs" })).toBeInTheDocument();
  });
});
