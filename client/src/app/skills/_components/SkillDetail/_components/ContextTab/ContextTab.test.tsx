import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Skill } from "@devdigest/shared";
import skills from "../../../../../../../messages/en/skills.json";
import context from "../../../../../../../messages/en/context.json";
import { ToastProvider } from "../../../../../../lib/toast";

vi.mock("../../../../../../lib/repo-context", () => ({ useActiveRepo: () => ({ repoId: "r1" }) }));

import { ContextTab } from "./ContextTab";

const SKILL: Skill = {
  id: "s1", name: "pr-quality-rubric", description: "d", type: "rubric", source: "manual",
  body: "b", enabled: true, version: 5,
};
const doc = (path: string, type = "specs") => {
  const i = path.lastIndexOf("/");
  return { path, name: path.slice(i + 1), dir: path.slice(0, i), type, size_bytes: 10, tokens: 5, used_by: 0 };
};

let attached: string[];
let putFails: boolean;
let calls: { url: string; method: string; body?: string }[];

beforeEach(() => {
  attached = ["specs/public-api.md"];
  putFails = false;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body as string | undefined });
    const json = (b: unknown, status = 200) =>
      new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/skills/s1/context-docs")) {
      if (method === "PUT") {
        if (putFails) return json({ error: "boom" }, 500);
        attached = JSON.parse(init!.body as string).paths;
      }
      return json({ paths: attached });
    }
    if (url.includes("/repos/r1/context-docs")) {
      return json({
        status: "ok", total: 2, truncated: false, scanned_at: "2026-01-01T00:00:00Z", folders: ["specs"],
        docs: [doc("specs/auth.md"), doc("specs/public-api.md")],
      });
    }
    return json({});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderTab() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ skills, context }}>
        <ToastProvider>
          <ContextTab skill={SKILL} />
        </ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

const putBodies = () => calls.filter((c) => c.method === "PUT").map((c) => JSON.parse(c.body!).paths);

describe("skill ContextTab", () => {
  it("shows attached count, inherit note, serialized preview, and autosaves ticks without touching the skill version", async () => {
    renderTab();
    expect(await screen.findByText("Project context to use")).toBeInTheDocument();
    expect(await screen.findByText("1 attached")).toBeInTheDocument();
    expect(screen.getByText("Any agent using this skill inherits these documents.")).toBeInTheDocument();
    const box = screen.getByLabelText("Serializes as");
    expect(box.textContent).toBe("## Project context\n- specs/public-api.md");
    // no reorder controls
    expect(screen.queryByText(/Move up/)).toBeNull();

    fireEvent.click(await screen.findByRole("checkbox", { name: "Attach specs/auth.md" }));
    await waitFor(() => expect(putBodies()).toEqual([["specs/public-api.md", "specs/auth.md"]]));
    await waitFor(() => expect(screen.getByText("2 attached")).toBeInTheDocument());
    expect(screen.getByLabelText("Serializes as").textContent).toBe(
      "## Project context\n- specs/public-api.md\n- specs/auth.md",
    );

    fireEvent.click(screen.getByRole("checkbox", { name: "Attach specs/public-api.md" }));
    await waitFor(() => expect(putBodies()[1]).toEqual(["specs/auth.md"]));
    // only context-docs requests were written; no skill update (version bump)
    expect(calls.filter((c) => c.method !== "GET").every((c) => c.url.endsWith("/skills/s1/context-docs"))).toBe(true);
  });

  it("rolls back and toasts when saving fails", async () => {
    putFails = true;
    renderTab();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Attach specs/auth.md" }));
    expect(await screen.findByText(/Couldn’t save project context/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("1 attached")).toBeInTheDocument());
  });

  it("marks a missing document and lets it be detached", async () => {
    attached = ["specs/gone.md", "specs/auth.md"];
    renderTab();
    expect(await screen.findByText("missing in this repository")).toBeInTheDocument();
    const gone = screen.getByRole("checkbox", { name: "Attach specs/gone.md" });
    expect(gone).toBeChecked();
    expect(screen.getByLabelText("Serializes as").textContent).toBe("## Project context\n- specs/gone.md\n- specs/auth.md");
    fireEvent.click(gone);
    await waitFor(() => expect(putBodies()).toEqual([["specs/auth.md"]]));
  });

  it("filters documents by path", async () => {
    renderTab();
    await screen.findByRole("checkbox", { name: "Attach specs/auth.md" });
    fireEvent.change(screen.getByLabelText("Filter documents…"), { target: { value: "public" } });
    expect(screen.queryByRole("checkbox", { name: "Attach specs/auth.md" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Attach specs/public-api.md" })).toBeInTheDocument();
  });
});
