import { describe, it, expect, afterEach, vi } from "vitest";
import { screen, cleanup, fireEvent } from "@testing-library/react";
import { ApiError } from "@/lib/api";
import type { InstallFlow } from "../../hooks/useInstallFlow";
import { StepHost, ciPreview, readyPreview, renderWithProviders } from "../../../../testing";
import { InstallStep } from "./InstallStep";

afterEach(cleanup);

const idleFlow = (over: Partial<InstallFlow> = {}): InstallFlow => ({ pending: false, error: null, pr: null, zipDone: false, done: false, openPr: vi.fn(), downloadZip: vi.fn(), ...over });

const render = (preview = readyPreview(ciPreview()), flow = idleFlow(), mode: "pr" | "zip" = "pr", initial = {}) => {
  const onZip = vi.fn();
  renderWithProviders(<StepHost Step={InstallStep} preview={preview} initial={initial} extra={{ flow, mode, onZip }} />);
  return { onZip };
};

describe("InstallStep", () => {
  it("shows both options, the repo, title, file count, permissions hint and docs link (AC-42, AC-97)", () => {
    render();
    expect(screen.getByRole("radio", { name: /Open a PR with these files/ })).toBeChecked();
    expect(screen.getByText("DevDigest opens a PR in acme/payments-api titled “Add DevDigest CI review” with the 3 generated files.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Copy files as a zip/ })).toBeEnabled();
    expect(screen.getByText(/needs a GitHub token with write access/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Need help\? See the GitHub Action setup docs/ });
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("disables the PR option with a hint when there is no token or too many files; zip stays enabled (AC-52, AC-53)", () => {
    const { unmount } = { unmount: () => cleanup() };
    render(readyPreview(ciPreview({ open_pr_blocked: "no_token" })), idleFlow(), "zip");
    expect(screen.getByRole("radio", { name: /Open a PR/ })).toBeDisabled();
    expect(screen.getByText(/No GitHub token is configured, so a pull request cannot be opened/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Copy files as a zip/ })).toBeEnabled();
    unmount();
    render(readyPreview(ciPreview({ open_pr_blocked: "too_many_files" })), idleFlow(), "zip");
    expect(screen.getByRole("radio", { name: /Open a PR/ })).toBeDisabled();
    expect(screen.getByText(/too many files for one pull request/)).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Copy files as a zip/ })).toBeEnabled();
  });

  it("offers the existing PR and a 'Create a new PR' choice (AC-46)", () => {
    render(readyPreview(ciPreview({ existing_pr: { url: "https://github.com/acme/payments-api/pull/9", number: 9 } })));
    expect(screen.getByRole("link", { name: "Open it" })).toHaveAttribute("href", "https://github.com/acme/payments-api/pull/9");
    fireEvent.click(screen.getByRole("button", { name: "Create a new PR" }));
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });

  it("never links a non-http PR url", () => {
    render(readyPreview(ciPreview({ existing_pr: { url: "javascript:alert(1)", number: 9 } })));
    expect(screen.queryByRole("link", { name: "Open it" })).toBeNull();
  });

  it("names the missing permission, keeps the state and offers the zip (AC-50)", () => {
    const error = new ApiError("x", 403, "github_permission_denied", { step: "create_branch", missing_permission: "contents:write" });
    const flow = idleFlow({ error });
    const { onZip } = render(readyPreview(ciPreview()), flow);
    expect(screen.getByRole("alert")).toHaveTextContent("GitHub denied the request at step create_branch. The token needs the contents:write permission.");
    fireEvent.click(screen.getByRole("button", { name: "Download zip" }));
    expect(onZip).toHaveBeenCalledTimes(1);
  });

  it("shows the branch when the PR could not be opened (AC-51), the PR link when it was (AC-91) and the zip note (AC-48)", () => {
    const { unmount } = { unmount: () => cleanup() };
    render(readyPreview(ciPreview()), idleFlow({ error: new ApiError("x", 502, "ci_pr_open_failed", { branch: "devdigest/ci-1", message: "boom" }) }));
    expect(screen.getByRole("alert")).toHaveTextContent("The branch devdigest/ci-1 may already exist.");
    unmount();
    const pr = { installation: {} as never, pr_url: "https://github.com/acme/payments-api/pull/10", branch: "b", files: [] };
    render(readyPreview(ciPreview()), idleFlow({ pr, done: true }));
    expect(screen.getByRole("link", { name: "View pull request" })).toHaveAttribute("href", pr.pr_url);
    unmount();
    render(readyPreview(ciPreview()), idleFlow({ zipDone: true, done: true }), "zip");
    expect(screen.getByText(/The zip was downloaded./)).toBeInTheDocument();
  });

  it("tells the user to fix blocking problems first", () => {
    render(readyPreview(ciPreview({ secret_findings: [{ file: "a", line: 1, kind: "private_key" }] })));
    expect(screen.getByRole("alert")).toHaveTextContent("Fix the problems listed in the Preview step");
  });
});
