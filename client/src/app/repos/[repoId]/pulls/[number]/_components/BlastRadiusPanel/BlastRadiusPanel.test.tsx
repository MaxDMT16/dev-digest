import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import type { BlastRadius } from "@devdigest/shared";
import blast from "../../../../../../../../messages/en/blast.json";
import brief from "../../../../../../../../messages/en/brief.json";
import { BlastRadiusPanel } from "./BlastRadiusPanel";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const caller = (name: string, line: number) => ({ name, file: "src/server.ts", line });

function fixture(over: Partial<BlastRadius> = {}): BlastRadius {
  return {
    changed_symbols: [
      { name: "listUsers", file: "src/users.ts", kind: "function" },
      { name: "charge", file: "src/pay.ts", kind: "function" },
    ],
    downstream: [
      {
        symbol: "listUsers",
        kind: "function",
        callers: [caller("a", 14), caller("b", 15), caller("c", 16), caller("d", 17)],
        endpoints_affected: ["GET /api/users", "POST /api/public/checkout"],
        crons_affected: ["0 3 * * *"],
      },
      {
        symbol: "charge",
        kind: "function",
        callers: [caller("e", 20), caller("f", 21)],
        endpoints_affected: ["POST /api/public/checkout"],
        crons_affected: [],
      },
    ],
    summary: "",
    ref_sha: "abc123",
    ...over,
  };
}

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;

function setup(data: BlastRadius | Response, extra?: (url: string, init?: RequestInit) => Response | undefined, ready = true) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const e = extra?.(String(url), init);
    if (e) return e;
    if (String(url).includes("/blast-radius")) return data instanceof Object && "ok" in data ? (data as Response) : json(data);
    return json({ status: "full", filesIndexed: 0, filesSkipped: 0, lastIndexedSha: "a", updatedAt: "t" });
  });
  vi.stubGlobal("fetch", fetchMock);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ blast, brief }}>
        <BlastRadiusPanel prId="pr-1" repoId="repo-1" repoFullName="acme/payments-api" headSha="headsha" ready={ready} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
  return fetchMock;
}

describe("BlastRadiusPanel", () => {
  it("renders the section heading and summary numbers", async () => {
    setup(fixture());
    expect(await screen.findByText("Blast radius")).toBeTruthy();
    // 2 symbols, 6 callers, 2 unique endpoints, 1 cron
    expect((await screen.findByText("symbols")).textContent).toBe("2symbols");
    expect(screen.getByText("callers").textContent).toBe("6callers");
    expect(screen.getByText("endpoints").textContent).toBe("2endpoints");
    expect(screen.getByText("cron/jobs").textContent).toBe("1cron/jobs");
  });

  it("does not fetch until ready", () => {
    const f = setup(fixture(), undefined, false);
    expect(f.mock.calls.some((c) => String(c[0]).includes("/blast-radius"))).toBe(false);
  });

  it("lists every caller as a file:line link", async () => {
    setup(fixture());
    await screen.findByText("src/server.ts:14");
    expect(screen.getAllByRole("link")).toHaveLength(6);
  });

  it("pins links to ref_sha and opens in a new tab safely", async () => {
    setup(fixture());
    const link = await screen.findByRole("link", { name: "src/server.ts:14" });
    expect(link.getAttribute("href")).toBe("https://github.com/acme/payments-api/blob/abc123/src/server.ts#L14");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("falls back to the head sha when ref_sha is null", async () => {
    setup(fixture({ ref_sha: null }));
    const link = await screen.findByRole("link", { name: "src/server.ts:14" });
    expect(link.getAttribute("href")).toContain("/blob/headsha/");
  });

  it("collapses and expands a symbol", async () => {
    setup(fixture());
    const toggle = await screen.findByRole("button", { name: "Collapse listUsers()" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(toggle);
    const collapsed = screen.getByRole("button", { name: "Expand listUsers()" });
    expect(collapsed.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("src/server.ts:14")).toBeNull();
    expect(screen.getByText("src/server.ts:20")).toBeTruthy();
  });

  it("shows endpoints and crons in separate groups", async () => {
    setup(fixture());
    const endpoints = await screen.findAllByRole("list", { name: "Endpoints" });
    const crons = screen.getByRole("list", { name: "Cron / jobs" });
    const first = endpoints[0]!;
    expect(within(first).getByText("GET /api/users")).toBeTruthy();
    expect(within(crons).getByText("0 3 * * *")).toBeTruthy();
    expect(within(first).queryByText("0 3 * * *")).toBeNull();
  });

  it("shows '+N more' from callers_total", async () => {
    const f = fixture();
    f.downstream[0]!.callers_total = 9;
    setup(f);
    expect(await screen.findByText("+5 more")).toBeTruthy();
    expect(screen.getByText("9 callers")).toBeTruthy();
  });

  it("renders callables as name() and variables bare", async () => {
    const f = fixture();
    f.downstream.push({ symbol: "config", kind: "variable", callers: [caller("g", 30)], endpoints_affected: [], crons_affected: [] });
    setup(f);
    expect(await screen.findByText("listUsers()")).toBeTruthy();
    expect(screen.getByText("charge()")).toBeTruthy();
    expect(screen.getByText("config")).toBeTruthy();
    expect(screen.queryByText("config()")).toBeNull();
  });

  it("renders the changed-symbol node in the graph as name()", async () => {
    setup(fixture());
    fireEvent.click(await screen.findByRole("button", { name: "graph" }));
    const svg = screen.getByRole("img", { name: "Blast radius graph" });
    expect(within(svg).getByText("listUsers()")).toBeTruthy();
  });

  it("hides Resync when repo intelligence is off", async () => {
    setup(fixture({ degraded: true, reason: "flag_off" }));
    expect(await screen.findByText(blast.degraded.reason.flag_off)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Resync/ })).toBeNull();
  });

  it("shows the no-downstream message", async () => {
    setup(fixture({ downstream: [] }));
    expect(await screen.findByText("2 changed symbol(s), no downstream callers found.")).toBeTruthy();
  });

  it("shows the no-symbols message", async () => {
    setup(fixture({ changed_symbols: [], downstream: [] }));
    expect(await screen.findByText("No changed symbols detected in this pull request.")).toBeTruthy();
  });

  it("shows a degraded badge, the reason and a Resync button that POSTs and disables", async () => {
    let release: (r: Response) => void = () => {};
    const f = setup(fixture({ degraded: true, reason: "index_partial" }));
    expect(await screen.findByText("degraded")).toBeTruthy();
    expect(screen.getByText(blast.degraded.reason.index_partial)).toBeTruthy();
    f.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") return new Promise<Response>((r) => (release = r));
      return json({ status: "full", filesIndexed: 0, filesSkipped: 0, lastIndexedSha: "a", updatedAt: "t" });
    });
    fireEvent.click(screen.getByRole("button", { name: "Resync" }));
    const busy = await screen.findByRole("button", { name: /Resyncing/ });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => {
      const post = f.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST");
      expect(String(post?.[0])).toMatch(/\/repos\/repo-1\/resync$/);
    });
    release(json({ status: "accepted" }, 202));
  });

  it("shows an error state when the request fails", async () => {
    setup(json({ message: "boom" }, 500));
    expect(await screen.findByText("Couldn't load the blast radius.")).toBeTruthy();
  });

  describe("view switch", () => {
    it("defaults to the tree and toggles to the graph and back", async () => {
      setup(fixture());
      const treeBtn = await screen.findByRole("button", { name: "tree" });
      const graphBtn = screen.getByRole("button", { name: "graph" });
      expect(treeBtn.getAttribute("aria-pressed")).toBe("true");
      expect(graphBtn.getAttribute("aria-pressed")).toBe("false");
      expect(screen.queryByRole("img", { name: "Blast radius graph" })).toBeNull();

      fireEvent.click(graphBtn);
      expect(screen.getByRole("img", { name: "Blast radius graph" })).toBeTruthy();
      expect(graphBtn.getAttribute("aria-pressed")).toBe("true");
      expect(screen.queryByRole("button", { name: "Collapse listUsers()" })).toBeNull();

      fireEvent.click(treeBtn);
      expect(screen.queryByRole("img", { name: "Blast radius graph" })).toBeNull();
      expect(screen.getByRole("button", { name: "Collapse listUsers()" })).toBeTruthy();
    });

    it("renders the legend, one node per symbol/caller/target and separate endpoint and cron groups", async () => {
      setup(fixture());
      fireEvent.click(await screen.findByRole("button", { name: "graph" }));
      const svg = screen.getByRole("img", { name: "Blast radius graph" });
      for (const label of ["changed symbol", "caller", "endpoint", "cron / job"]) {
        expect(within(svg).getByText(label)).toBeTruthy();
      }
      const count = (k: string) => svg.querySelectorAll(`[data-node="${k}"]`).length;
      expect(count("symbol")).toBe(2);
      expect(count("caller")).toBe(6);
      expect(count("endpoint")).toBe(2);
      expect(count("cron")).toBe(1);
      // callers carry file:line in their title
      expect(within(svg).getByText("src/server.ts:14")).toBeTruthy();
    });

    it("shows the empty message in the graph when nothing is downstream", async () => {
      setup(fixture({ downstream: [] }));
      fireEvent.click(await screen.findByRole("button", { name: "graph" }));
      expect(screen.getByText("No downstream callers to graph.")).toBeTruthy();
      expect(screen.queryByRole("img", { name: "Blast radius graph" })).toBeNull();
    });

    it("shows '+N more' under the graph from callers_total", async () => {
      const d = fixture().downstream[1]!;
      setup(fixture({ downstream: [{ ...d, callers_total: 9 }] }));
      fireEvent.click(await screen.findByRole("button", { name: "graph" }));
      expect(screen.getByText("+7 more")).toBeTruthy();
    });
  });
});
