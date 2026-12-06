import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, within, waitFor, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ProjectDoc, ProjectDocList } from "@devdigest/shared";
import context from "../../../../../../../messages/en/context.json";
import { ProjectContextView } from "./ProjectContextView";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function doc(path: string, type: ProjectDoc["type"], used_by = 0): ProjectDoc {
  const i = path.lastIndexOf("/");
  return { path, name: path.slice(i + 1), dir: path.slice(0, i), type, size_bytes: 100, tokens: 25, used_by };
}

function list(o: Partial<ProjectDocList> = {}): ProjectDocList {
  return {
    status: "ok",
    docs: [doc("specs/Public-API.md", "specs", 3), doc("docs/guide.md", "docs"), doc("insights/notes.md", "insights", 1)],
    total: 3,
    truncated: false,
    scanned_at: "2026-12-06T10:00:00.000Z",
    folders: ["specs", "docs", "insights"],
    ...o,
  };
}

type Handler = (url: string) => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>;

function setup(handler: Handler) {
  const spy = vi.fn(async (url: string) => {
    const r = await handler(url);
    const status = r.status ?? 200;
    return { ok: status < 400, status, json: async () => r.body, text: async () => JSON.stringify(r.body) } as Response;
  });
  vi.stubGlobal("fetch", spy);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (repoId: string) => (
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ context }}>
        <ProjectContextView key={repoId} repoId={repoId} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  const view = render(ui("r1"));
  return { spy, view, rerenderWith: (id: string) => view.rerender(ui(id)) };
}

const isList = (u: string) => u.includes("/context-docs") && !u.includes("/content");

describe("ProjectContextView", () => {
  it("lists docs with name, folder and type, filters case-insensitively, and shows count + last scan (AC-10, AC-11, AC-14)", async () => {
    setup((u) => (isList(u) ? { body: list() } : { body: { status: "missing", path: "x" } }));

    expect(screen.getByRole("status", { name: "Scanning the repository…" })).toBeInTheDocument();
    const row = (await screen.findByText("Public-API.md")).closest("button") as HTMLElement;
    // folder path and type badge both read "specs"
    expect(within(row).getAllByText("specs")).toHaveLength(2);
    expect(screen.getByText("3 documents")).toBeInTheDocument();
    expect(screen.getByText(/last scan .*2026/)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Search documents…" }), { target: { value: "PUBLIC-api" } });
    expect(screen.getByText("Public-API.md")).toBeInTheDocument();
    expect(screen.queryByText("guide.md")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("textbox", { name: "Search documents…" }), { target: { value: "" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Search documents…" }), { target: { value: "zzz" } });
    expect(screen.getByText("No documents match your search.")).toBeInTheDocument();
  });

  it("selecting a doc shows name, path, Used by N agents and Markdown; offers no write actions (AC-12, AC-24)", async () => {
    setup((u) =>
      isList(u)
        ? { body: list() }
        : { body: { status: "ok", path: "specs/Public-API.md", content: "# Public API PRD", size_bytes: 10 } },
    );
    fireEvent.click((await screen.findByText("Public-API.md")).closest("button") as HTMLElement);
    expect(await screen.findByRole("heading", { name: "Public API PRD" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Public-API.md" })).toBeInTheDocument();
    expect(screen.getByText("specs/Public-API.md")).toBeInTheDocument();
    expect(screen.getByText("Used by 3 agents")).toBeInTheDocument();

    const names = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    expect(names.some((n) => /create|new|edit|upload|move|delete|rename|save/i.test(n))).toBe(false);
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("Refresh rescans and updates list, count and time (AC-15)", async () => {
    let n = 0;
    const { spy } = setup((u) => {
      if (!isList(u)) return { body: { status: "missing", path: "x" } };
      n++;
      return {
        body:
          n === 1
            ? list()
            : list({ docs: [doc("docs/only.md", "docs")], total: 1, scanned_at: "2026-12-06T11:30:00.000Z" }),
      };
    });
    await screen.findByText("Public-API.md");
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("only.md")).toBeInTheDocument();
    expect(screen.queryByText("Public-API.md")).not.toBeInTheDocument();
    expect(screen.getByText("1 document")).toBeInTheDocument();
    expect(spy.mock.calls.filter((c) => isList(String(c[0])))).toHaveLength(2);
  });

  it("shows the not-cloned state (AC-18)", async () => {
    setup(() => ({ body: list({ status: "no_clone", docs: [], total: 0 }) }));
    expect(await screen.findByText(/not cloned yet/)).toBeInTheDocument();
  });

  it("empty clone names the scanned folders (AC-19)", async () => {
    setup(() => ({ body: list({ docs: [], total: 0 }) }));
    expect(await screen.findByText("No Markdown documents found in specs, docs, insights.")).toBeInTheDocument();
  });

  it("shows the truncated note", async () => {
    setup(() => ({ body: list({ truncated: true, total: 900 }) }));
    expect(await screen.findByText(/Showing the first 3 of 900 documents/)).toBeInTheDocument();
  });

  it("error without data offers Retry; a failed rescan keeps previous rows (AC-20)", async () => {
    let fail = true;
    setup(() => (fail ? { status: 500, body: { error: "boom" } } : { body: list() }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("Couldn’t load project documents")).toBeInTheDocument();
    fail = false;
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("guide.md")).toBeInTheDocument();

    fail = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByText("Couldn’t refresh. Showing the last scan.")).toBeInTheDocument();
    expect(screen.getByText("guide.md")).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Couldn’t refresh/)).not.toBeInTheDocument());
  });

  it("too-large and missing previews (AC-21, AC-22)", async () => {
    setup((u) => {
      if (isList(u)) return { body: list() };
      return u.includes("guide.md")
        ? { body: { status: "too_large", path: "docs/guide.md", size_bytes: 2 * 1024 * 1024 } }
        : { body: { status: "missing", path: "specs/Public-API.md" } };
    });
    fireEvent.click((await screen.findByText("guide.md")).closest("button") as HTMLElement);
    expect(await screen.findByText(/too large to preview/)).toBeInTheDocument();
    fireEvent.click(screen.getByText("Public-API.md").closest("button") as HTMLElement);
    expect(await screen.findByText(/missing in the repository/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Refresh" }).length).toBe(2);
  });

  it("clears the selection when repoId changes", async () => {
    const { rerenderWith } = setup((u) =>
      isList(u)
        ? { body: list() }
        : { body: { status: "ok", path: "p", content: "# Hello", size_bytes: 5 } },
    );
    fireEvent.click((await screen.findByText("guide.md")).closest("button") as HTMLElement);
    expect(await screen.findByRole("heading", { name: "Hello" })).toBeInTheDocument();
    rerenderWith("r2");
    await screen.findByText("guide.md");
    expect(screen.getByText("Select a document to preview it.")).toBeInTheDocument();
  });
});
