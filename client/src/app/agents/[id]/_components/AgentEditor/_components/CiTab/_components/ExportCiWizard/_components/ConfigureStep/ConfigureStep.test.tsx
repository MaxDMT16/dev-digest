import { describe, it, expect, afterEach } from "vitest";
import { screen, cleanup, fireEvent, within } from "@testing-library/react";
import { StepHost, ciPreview, readyPreview, renderWithProviders } from "../../../../testing";
import { ConfigureStep } from "./ConfigureStep";

afterEach(cleanup);

const render = (initial = {}) => renderWithProviders(<StepHost Step={ConfigureStep} preview={readyPreview(ciPreview())} initial={initial} />);

describe("ConfigureStep", () => {
  it("defaults: opened and synchronize checked, reopened not (AC-28)", () => {
    render();
    expect(screen.getByRole("checkbox", { name: "pull_request:opened" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "pull_request:synchronize" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "pull_request:reopened" })).not.toBeChecked();
  });

  it("unchecking every trigger shows the message (AC-29)", () => {
    render();
    fireEvent.click(screen.getByRole("checkbox", { name: "pull_request:opened" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "pull_request:synchronize" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Select at least one trigger.");
  });

  it("lists expected secrets with status 'unknown', never 'ready' (AC-30, AC-31)", () => {
    render();
    const table = screen.getByRole("table");
    expect(within(table).getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
    expect(within(table).getByText("GITHUB_TOKEN")).toBeInTheDocument();
    expect(within(table).getByText("unknown")).toBeInTheDocument();
    expect(within(table).getByText("auto-provided by Actions")).toBeInTheDocument();
    expect(screen.queryByText("ready")).toBeNull();
    expect(screen.getByText("Add these to your repo's Actions secrets before the workflow runs.")).toBeInTheDocument();
  });

  it("has three post-results radios with GitHub review as default and the branch-protection note (AC-32, AC-33)", () => {
    render();
    const radios = screen.getAllByRole("radio");
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual(["github_review", "pr_comment", "none"]);
    expect(screen.getByRole("radio", { name: /GitHub review/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "PR comment" }));
    expect(screen.getByRole("radio", { name: "PR comment" })).toBeChecked();
    expect(screen.getByText(/To block merges: set Fail CI on \(CI tab\)/)).toHaveTextContent("No GitHub App needed.");
  });

  it("asks before an option change discards workflow edits; cancel keeps them (AC-20)", () => {
    render({ workflowText: "edited: true" });
    fireEvent.click(screen.getByRole("radio", { name: "PR comment" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("discards your manual edits");
    fireEvent.click(screen.getByRole("button", { name: "Keep my edits" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("radio", { name: /GitHub review/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "PR comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Change and discard edits" }));
    expect(screen.getByRole("radio", { name: "PR comment" })).toBeChecked();
  });
});
