import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import prReview from "../../../../../../../../messages/en/prReview.json";
import { agentIdentity, identityColor } from "@/lib/multi-agent";
import { RunReviewPicker } from "./RunReviewPicker";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const agent = (n: number, enabled = true) => ({
  id: `a${n}`,
  name: `Agent ${n}`,
  model: "gpt-4.1",
  enabled,
});

interface Setup {
  agents?: ReturnType<typeof agent>[];
  post?: (url: string, body: unknown) => Response;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubFetch({ agents = [agent(1), agent(2)], post }: Setup = {}) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url, method, body });
      if (method === "POST") return post ? post(url, body) : json({ runs: [] });
      if (url.endsWith("/agents")) return json(agents);
      if (url.includes("/agent-estimates"))
        return json({
          agents: [
            {
              agent_id: "a1",
              agent_name: "Agent 1",
              agent_description: "",
              last_run: { run_id: "r1", duration_ms: 6200, cost_usd: 0.01, summary: null },
            },
          ],
        });
      return json({});
    }),
  );
  return calls;
}

function renderPicker(props: Partial<React.ComponentProps<typeof RunReviewPicker>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <NextIntlClientProvider locale="en" messages={{ prReview }}>
        <RunReviewPicker prId="pr1" {...props} />
      </NextIntlClientProvider>
    </QueryClientProvider>,
  );
}

async function openPanel() {
  fireEvent.click(screen.getByRole("button", { name: /Run Review/ }));
  return screen.findByRole("dialog", { name: "Pick agents to run" });
}

beforeEach(() => push.mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RunReviewPicker", () => {
  it("opens with nothing checked, rows with estimates, Clear and two links; Escape closes", async () => {
    stubFetch();
    renderPicker();
    const trigger = screen.getByRole("button", { name: /Run Review/ });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");

    const panel = await openPanel();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(within(panel).getByRole("button", { name: "Clear" })).toBeTruthy();
    const boxes = await within(panel).findAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    boxes.forEach((b) => expect(b.getAttribute("aria-checked")).toBe("false"));
    expect(await within(panel).findByText("~6s")).toBeTruthy();
    expect(within(panel).getByText("—")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /Manage agents/ }).getAttribute("href")).toBe("/agents");
    expect(within(panel).getByRole("link", { name: /Configure run with this PR/ }).getAttribute("href")).toBe(
      "/multi-agent?pr=pr1",
    );
    expect((within(panel).getByRole("button", { name: /Run multi-agent review \(0\)/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("closes on outside click and does not list disabled agents", async () => {
    stubFetch({ agents: [agent(1), agent(2, false)] });
    renderPicker();
    const panel = await openPanel();
    expect(await within(panel).findAllByRole("checkbox")).toHaveLength(1);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("disables the run button above 5 agents with the hint and Clear resets", async () => {
    stubFetch({ agents: [1, 2, 3, 4, 5, 6].map((n) => agent(n)) });
    renderPicker();
    const panel = await openPanel();
    const boxes = await within(panel).findAllByRole("checkbox");
    boxes.slice(0, 5).forEach((b) => fireEvent.click(b));
    expect((screen.getByRole("button", { name: /Run multi-agent review \(5\)/ }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(boxes[5]!);
    expect((screen.getByRole("button", { name: /Run multi-agent review \(6\)/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Select at most 5 agents.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    boxes.forEach((b) => expect(b.getAttribute("aria-checked")).toBe("false"));
    expect(screen.queryByText("Select at most 5 agents.")).toBeNull();
  });

  it("one agent uses the single review route and calls the callbacks", async () => {
    const calls = stubFetch();
    const onRunStart = vi.fn();
    const onRunsStarted = vi.fn();
    renderPicker({ onRunStart, onRunsStarted });
    const panel = await openPanel();
    fireEvent.click((await within(panel).findAllByRole("checkbox"))[0]!);
    fireEvent.click(screen.getByRole("button", { name: /Run multi-agent review \(1\)/ }));
    await waitFor(() => expect(onRunsStarted).toHaveBeenCalled());
    expect(onRunStart).toHaveBeenCalled();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toMatch(/\/pulls\/pr1\/review$/);
    expect(post?.body).toEqual({ agentId: "a1" });
    expect(push).not.toHaveBeenCalled();
  });

  it("two agents start a multi-run and navigate to its page", async () => {
    const calls = stubFetch({ post: () => json({ multi_agent_run_id: "m9", runs: [] }) });
    renderPicker();
    const panel = await openPanel();
    (await within(panel).findAllByRole("checkbox")).forEach((b) => fireEvent.click(b));
    fireEvent.click(screen.getByRole("button", { name: /Run multi-agent review \(2\)/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/multi-agent/m9"));
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toMatch(/\/pulls\/pr1\/multi-agent-runs$/);
    expect(post?.body).toEqual({ agent_ids: ["a1", "a2"] });
  });

  it("409 shows a link to the active run; other errors show the message and keep the selection", async () => {
    let n = 0;
    stubFetch({
      post: () =>
        n++ === 0
          ? json(
              { error: { code: "multi_agent_run_active", message: "busy", details: { active_multi_agent_run_id: "m1" } } },
              409,
            )
          : json({ error: { code: "internal", message: "Boom happened" } }, 500),
    });
    renderPicker();
    const panel = await openPanel();
    (await within(panel).findAllByRole("checkbox")).forEach((b) => fireEvent.click(b));
    const run = () => fireEvent.click(screen.getByRole("button", { name: /Run multi-agent review \(2\)/ }));
    run();
    const link = await screen.findByRole("link", { name: "Open the active run" });
    expect(link.getAttribute("href")).toBe("/multi-agent/m1");

    run();
    expect(await screen.findByText("Boom happened")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open the active run" })).toBeNull();
    screen.getAllByRole("checkbox").forEach((b) => expect(b.getAttribute("aria-checked")).toBe("true"));
    expect(push).not.toHaveBeenCalled();
  });

  it("shows the empty state with a link to /agents when no agent is enabled", async () => {
    stubFetch({ agents: [agent(1, false)] });
    renderPicker();
    const panel = await openPanel();
    expect(await within(panel).findByText("No enabled agents yet.")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: "Create or enable an agent" }).getAttribute("href")).toBe("/agents");
    expect(within(panel).queryByRole("checkbox")).toBeNull();
  });

  it("warns on a merged PR", async () => {
    stubFetch();
    renderPicker({ warnMerged: true });
    const panel = await openPanel();
    expect(within(panel).getByText("Already merged — review is informational")).toBeTruthy();
  });

  it("AC-31/AC-79: each row shows the decorative identity icon derived from the agent id, next to the agent name as text", async () => {
    stubFetch();
    renderPicker();
    const panel = await openPanel();
    await within(panel).findAllByRole("checkbox");
    for (const a of [agent(1), agent(2)]) {
      const name = within(panel).getByText(a.name);
      expect(name).toBeVisible();
      const icon = name.parentElement!.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(icon).not.toBeNull();
      expect(icon.querySelector("svg")).not.toBeNull();
      // same helper and same agent id as the multi-agent columns, so the identity matches across screens
      const probe = document.createElement("span");
      probe.style.color = identityColor(agentIdentity(a.id));
      expect(icon.style.color).toBe(probe.style.color);
    }
  });
});
