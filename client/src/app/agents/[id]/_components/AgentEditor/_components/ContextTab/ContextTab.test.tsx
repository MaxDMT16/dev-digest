import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, within, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Agent, ProjectDoc } from "@devdigest/shared";
import agents from "../../../../../../../../messages/en/agents.json";
import context from "../../../../../../../../messages/en/context.json";
import { ToastProvider } from "../../../../../../../lib/toast";

let activeRepoId: string | null = "r1";
vi.mock("../../../../../../../lib/repo-context", () => ({
  useActiveRepo: () => ({ repoId: activeRepoId, setRepoId: vi.fn(), repos: [], activeRepo: null, reposLoaded: true }),
}));

import { ContextTab } from "./ContextTab";

const doc = (path: string, type: ProjectDoc["type"], tokens: number): ProjectDoc => {
  const i = path.lastIndexOf("/");
  return { path, name: path.slice(i + 1), dir: path.slice(0, i), type, size_bytes: tokens * 4, tokens, used_by: 0 };
};
const DOCS = [
  doc("docs/architecture.md", "docs", 100),
  doc("insights/perf.md", "insights", 50),
  doc("specs/api.md", "specs", 200),
  doc("specs/rate.md", "specs", 10),
];
const AGENT = { id: "ag1", name: "Security Reviewer" } as Agent;

let attached: string[];
let putBodies: string[][];
let failPut: boolean;
let listStatus: "ok" | "no_clone";

const json = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, statusText: "x", json: async () => body, text: async () => JSON.stringify(body) }) as Response;

beforeEach(() => {
  attached = ["specs/api.md", "docs/gone.md"];
  putBodies = [];
  failPut = false;
  listStatus = "ok";
  activeRepoId = "r1";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/agents/ag1/context-docs")) {
        if (init?.method === "PUT") {
          if (failPut) return json({ error: { message: "boom" } }, 500);
          const paths = (JSON.parse(String(init.body)) as { paths: string[] }).paths;
          putBodies.push(paths);
          attached = paths;
          return json({ paths });
        }
        return json({ paths: attached });
      }
      if (u.includes("/context-docs/content")) {
        return json({ status: "ok", path: "specs/api.md", content: "# Rendered Title", size_bytes: 5 });
      }
      if (u.includes("/repos/r1/context-docs")) {
        return json({
          status: listStatus,
          docs: listStatus === "ok" ? DOCS : [],
          total: DOCS.length,
          truncated: false,
          scanned_at: "2026-12-06T00:00:00Z",
          folders: ["specs"],
        });
      }
      return json({}, 404);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderTab() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ agents, context }}>
        <ToastProvider>
          <ContextTab agent={AGENT} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const names = () => screen.getAllByRole("listitem").map((el) => el.querySelector(".mono")?.textContent);
const box = (path: string) => screen.getByRole("checkbox", { name: `Attach ${path}` });

describe("agent ContextTab", () => {
  it("lists attached docs first (incl. a missing one), counts, estimates tokens and shows notes (AC-27, 28, 35, 36, 37)", async () => {
    renderTab();
    await screen.findByText("api.md");
    expect(names()).toEqual(["api.md", "gone.md", "architecture.md", "perf.md", "rate.md"]);
    expect(screen.getByText("1 of 4 attached")).toBeInTheDocument();
    expect(screen.getByText("Order matters — earlier docs appear earlier in the assembled ## Project context block.")).toBeInTheDocument();
    // only the present attached doc (200) counts; the missing one adds nothing
    expect(screen.getByText("≈ 200 tokens")).toBeInTheDocument();
    expect(screen.getByText("Injected as an untrusted block (## Project context) into every run.")).toBeInTheDocument();
    const gone = screen.getByText("gone.md").closest('[role="listitem"]') as HTMLElement;
    expect(within(gone).getByText("missing in this repository")).toBeInTheDocument();
    expect(within(gone).queryByRole("button", { name: /Preview/ })).not.toBeInTheDocument();
    expect(screen.getAllByText(/^(specs|docs|insights)$/).length).toBeGreaterThan(0);
  });

  it("ticking appends the path and unticking (even a missing doc) removes it, saving the full set (AC-29, 30, 37)", async () => {
    renderTab();
    await screen.findByText("api.md");
    fireEvent.click(box("docs/architecture.md"));
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["specs/api.md", "docs/gone.md", "docs/architecture.md"]));
    fireEvent.click(box("docs/gone.md"));
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["specs/api.md", "docs/architecture.md"]));
    fireEvent.click(box("specs/api.md"));
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["docs/architecture.md"]));
  });

  it("reorders with the move buttons and by drag and drop (AC-31)", async () => {
    attached = ["specs/api.md", "docs/architecture.md"];
    renderTab();
    await screen.findByText("api.md");
    fireEvent.click(screen.getByRole("button", { name: "Move down: specs/api.md" }));
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["docs/architecture.md", "specs/api.md"]));
    await waitFor(() => expect(names().slice(0, 2)).toEqual(["architecture.md", "api.md"]));

    const dataTransfer = { effectAllowed: "", setData: vi.fn() };
    const from = screen.getByText("api.md").closest('[role="listitem"]') as HTMLElement;
    const to = screen.getByText("architecture.md").closest('[role="listitem"]') as HTMLElement;
    fireEvent.dragStart(from, { dataTransfer });
    fireEvent.dragOver(to, { dataTransfer });
    fireEvent.drop(to, { dataTransfer });
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["specs/api.md", "docs/architecture.md"]));
  });

  it("restores the last saved state and shows an error toast when saving fails (AC-32)", async () => {
    failPut = true;
    renderTab();
    await screen.findByText("api.md");
    fireEvent.click(box("docs/architecture.md"));
    expect(await screen.findByText(context.agentTab.saveError)).toBeInTheDocument();
    await waitFor(() => expect(box("docs/architecture.md")).not.toBeChecked());
    expect(names().slice(0, 2)).toEqual(["api.md", "gone.md"]);
    expect(screen.getByText("1 of 4 attached")).toBeInTheDocument();
  });

  it("filters by path ignoring case without changing attachments (AC-33)", async () => {
    renderTab();
    await screen.findByText("api.md");
    fireEvent.change(screen.getByRole("textbox", { name: "Filter documents…" }), { target: { value: "SPECS/" } });
    expect(names()).toEqual(["api.md", "rate.md"]);
    expect(screen.getByText("1 of 4 attached")).toBeInTheDocument();
    expect(putBodies).toEqual([]);
    expect(attached).toEqual(["specs/api.md", "docs/gone.md"]);
  });

  it("previews a document in a dialog without leaving the tab (AC-34)", async () => {
    renderTab();
    await screen.findByText("api.md");
    fireEvent.click(screen.getByRole("button", { name: "Preview: specs/api.md" }));
    expect(await screen.findByText("Rendered Title")).toBeInTheDocument();
    expect(screen.getByText("Injected as an untrusted block (## Project context) into every run.")).toBeInTheDocument();
  });

  it("shows a notice and keeps attachments detachable when the repo is not cloned (AC-38)", async () => {
    listStatus = "no_clone";
    renderTab();
    expect(await screen.findByText(/Documents can’t be listed/)).toBeInTheDocument();
    expect(names()).toEqual(["api.md", "gone.md"]);
    fireEvent.click(box("docs/gone.md"));
    await waitFor(() => expect(putBodies.at(-1)).toEqual(["specs/api.md"]));
  });

  it("shows the notice with no repository selected (AC-38)", async () => {
    activeRepoId = null;
    renderTab();
    expect(await screen.findByText(/Select a repository to see its documents/)).toBeInTheDocument();
    expect(names()).toEqual(["api.md", "gone.md"]);
  });
});
