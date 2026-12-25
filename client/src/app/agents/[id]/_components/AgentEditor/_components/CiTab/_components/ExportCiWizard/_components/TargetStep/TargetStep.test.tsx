import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent, within } from "@testing-library/react";
import { ApiError } from "@/lib/api";
import { AGENT, REPOS, StepHost, ciPreview, mockApi, readyPreview, renderWithProviders } from "../../../../testing";
import { TargetStep } from "./TargetStep";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderStep = (preview = readyPreview(ciPreview())) => {
  mockApi({ "GET /repos": () => REPOS });
  renderWithProviders(<StepHost Step={TargetStep} preview={preview} />);
};

describe("TargetStep", () => {
  it("shows four target cards, GitHub Actions selected and recommended, the rest disabled with 'soon' (AC-6, AC-7)", async () => {
    renderStep();
    const group = screen.getByRole("radiogroup", { name: "CI target" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.textContent)).toEqual([
      expect.stringContaining("GitHub Actions"),
      expect.stringContaining("CircleCI"),
      expect.stringContaining("Jenkins"),
      expect.stringContaining("Generic CLI"),
    ]);
    expect(radios[0]).toBeChecked();
    expect(radios[0]).toHaveTextContent("recommended");
    expect(radios[0]).toHaveTextContent("Runs on pull_request events");
    expect(within(group).getAllByText("soon")).toHaveLength(3);
    for (const card of radios.slice(1)) {
      expect(card).toBeDisabled();
      // Native disabled buttons take no pointer or keyboard activation and no focus.
      fireEvent.click(card);
      fireEvent.keyDown(card, { key: "Enter" });
      fireEvent.keyDown(card, { key: " " });
      card.focus();
      expect(card).not.toBeChecked();
      expect(document.activeElement).not.toBe(card);
    }
    expect(radios[0]).toBeChecked();
  });

  it("offers the repositories and no repo is disabled for another agent (A2, AC-9)", async () => {
    renderStep();
    const select = await screen.findByRole("combobox", { name: "Target repository" });
    await screen.findByRole("option", { name: "acme/payments-api" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Select a repository", "acme/payments-api", "acme/billing-worker"]);
    for (const o of screen.getAllByRole("option")) expect(o).toBeEnabled();
    fireEvent.change(select, { target: { value: "repo-2" } });
    expect(select).toHaveValue("repo-2");
  });

  it("shows the update hint for a repo where this agent is installed (AC-131)", () => {
    renderStep(readyPreview(ciPreview({ existing_installation_id: "inst-1" })));
    expect(screen.getByText("Installed: continuing updates the existing installation.")).toBeInTheDocument();
  });

  it("names the other agent on a slug conflict (AC-132)", () => {
    const error = new ApiError("x", 409, "ci_slug_taken", { agent_name: "Perf Reviewer", agent_id: "a2" });
    renderStep(readyPreview(undefined as never, { data: undefined, error }));
    expect(screen.getByRole("alert")).toHaveTextContent("Another agent (Perf Reviewer) already uses this name in the repository. Rename one of the agents.");
  });

  it("shows the OpenRouter-only error when the provider is unsupported (AC-126)", () => {
    renderStep(readyPreview(ciPreview({ provider_supported: false })));
    expect(screen.getByRole("alert")).toHaveTextContent("only agents that use OpenRouter");
    void AGENT;
  });
});
