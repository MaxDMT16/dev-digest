import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { Agent } from "@devdigest/shared";
import messages from "../../../../../../messages/en/agents.json";
import context from "../../../../../../messages/en/context.json";
import evalMessages from "../../../../../../messages/en/eval.json";
import ciMessages from "../../../../../../messages/en/ci.json";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "../../../../../lib/toast";

// Mock the data hooks so the editor renders without a network/query client.
vi.mock("../../../../../lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: vi.fn(), isPending: false, isSuccess: false, data: undefined }),
  useProviderModels: () => ({ data: [{ id: "gpt-4.1", provider: "openai" }] }),
}));

import { AgentEditor } from "./AgentEditor";
import { TABS, resolveTab } from "./constants";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider locale="en" messages={{ agents: messages, context, eval: evalMessages, ci: ciMessages }}>
        <ToastProvider>{ui}</ToastProvider>
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

describe("A2 Agent Editor (smoke)", () => {
  it("renders the Config tab fields", () => {
    renderWithIntl(<AgentEditor agent={AGENT} tab="config" onTab={() => {}} />);
    expect(screen.getByText("Config")).toBeInTheDocument();
    expect(screen.getByText("Configuration")).toBeInTheDocument();
    expect(screen.getByText("Save agent")).toBeInTheDocument();
  });

  it("shows a Context tab after Skills and renders it when selected (AC-26)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ paths: [] }) }) as Response));
    renderWithIntl(<AgentEditor agent={AGENT} tab="context" onTab={() => {}} />);
    const labels = screen.getAllByRole("button").map((el) => el.textContent?.trim());
    expect(labels.indexOf("Context")).toBe(labels.indexOf("Skills") + 1);
    expect(await screen.findByRole("heading", { name: "Project context" })).toBeInTheDocument();
  });

  it("shows an Evals tab after Context and renders it when selected (AC-18)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.includes("/eval-cases") ? { dataset_version: 1, cases: [] } : { cases_total: 0, confirmed_cases: 0, latest: null, deltas: null, active_run: null };
        return { ok: true, status: 200, json: async () => body } as Response;
      }),
    );
    renderWithIntl(<AgentEditor agent={AGENT} tab="evals" onTab={() => {}} />);
    const labels = screen.getAllByRole("button").map((el) => el.textContent?.trim());
    expect(labels.indexOf("Evals")).toBe(labels.indexOf("Context") + 1);
    expect(await screen.findByText("Eval metrics")).toBeInTheDocument();
    expect(await screen.findByText(/No eval cases yet/)).toBeInTheDocument();
  });

  it("shows a CI tab after Evals and renders it when selected (AC-1)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = url.includes("/ci/installations") ? { agent_slug: "security-reviewer", items: [] } : { runs: [], notices: [], installations: [] };
        return { ok: true, status: 200, json: async () => body } as Response;
      }),
    );
    renderWithIntl(<AgentEditor agent={AGENT} tab="ci" onTab={() => {}} />);
    const labels = screen.getAllByRole("button").map((el) => el.textContent?.trim());
    expect(labels.indexOf("CI")).toBe(labels.indexOf("Evals") + 1);
    expect(await screen.findByRole("heading", { name: "CI deployment" })).toBeInTheDocument();
    expect(await screen.findByText("Not deployed to CI yet")).toBeInTheDocument();
  });
});

describe("resolveTab (?tab= handling)", () => {
  it("accepts every registered tab, including ci, and falls back to config otherwise (AC-1, AC-4)", () => {
    for (const tb of TABS) expect(resolveTab(tb.key)).toBe(tb.key);
    expect(resolveTab("ci")).toBe("ci");
    expect(resolveTab("nope")).toBe("config");
    expect(resolveTab("")).toBe("config");
    expect(resolveTab(null)).toBe("config");
  });
});
