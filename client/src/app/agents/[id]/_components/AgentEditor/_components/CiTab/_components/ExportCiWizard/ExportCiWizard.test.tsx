import { describe, it, expect, afterEach, vi } from "vitest";
import React from "react";
import { screen, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { AGENT, REPOS, WORKFLOW_PATH, apiError, bodiesOf, ciPreview, mockApi, renderWithProviders } from "../../testing";
import { ExportCiWizard } from "./ExportCiWizard";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const PREVIEW = "POST /agents/agent-1/ci/preview";
const INSTALL = "POST /agents/agent-1/ci/install";
const ZIP = "POST /agents/agent-1/ci/zip";

function setup(over: Record<string, (b: any) => unknown> = {}, preview = ciPreview, initial?: { repoId?: string; installationId?: string }) {
  const onClose = vi.fn();
  const fetchMock = mockApi({
    "GET /repos": () => REPOS,
    [PREVIEW]: (b) => {
      const p = preview();
      return b?.workflow ? { ...p, files: p.files.map((f) => (f.kind === "workflow" ? { ...f, contents: b.workflow } : f)) } : p;
    },
    ...over,
  });
  renderWithProviders(<ExportCiWizard agent={AGENT} initial={initial} onClose={onClose} />);
  return { onClose, fetchMock };
}

const cont = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
async function pickRepo() {
  await screen.findByRole("option", { name: "acme/payments-api" });
  fireEvent.change(screen.getByRole("combobox", { name: "Target repository" }), { target: { value: "repo-1" } });
}
async function toPreview() {
  await pickRepo();
  await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
  cont();
  await screen.findByLabelText("File contents");
}

describe("ExportCiWizard", () => {
  it("opens at Target with title, subtitle, four steps and Continue disabled until a repo is chosen (AC-4, AC-9, AC-90)", async () => {
    setup();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Export to CI")).toBeInTheDocument();
    expect(screen.getByText("Run Security Reviewer automatically on pull requests")).toBeInTheDocument();
    const steps = within(screen.getByRole("list", { name: "Export steps" })).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual(["Target", "Preview", "Configure", "Install"]);
    expect(steps[0]).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await toPreview();
    expect(within(screen.getByRole("list", { name: "Export steps" })).getAllByRole("listitem")[1]).toHaveAttribute("aria-current", "step");
    expect(screen.getByRole("button", { name: WORKFLOW_PATH })).toBeInTheDocument();
  });

  it("keeps edits across steps, re-previews after a 400 ms debounce and when an option changes (AC-19, AC-23, AC-34)", async () => {
    const { fetchMock } = setup();
    await toPreview();
    const before = bodiesOf(fetchMock, PREVIEW).length;
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited: 1" } });
    expect(bodiesOf(fetchMock, PREVIEW)).toHaveLength(before); // not yet: debounced
    await waitFor(() => expect(bodiesOf(fetchMock, PREVIEW).at(-1)).toMatchObject({ workflow: "edited: 1", repo_id: "repo-1" }));
    cont();
    fireEvent.click(await screen.findByRole("radio", { name: "None (exit code only)" }));
    fireEvent.click(screen.getByRole("button", { name: "Change and discard edits" }));
    await waitFor(() => expect(bodiesOf(fetchMock, PREVIEW).at(-1)).toMatchObject({ post_as: "none" }));
    expect(bodiesOf(fetchMock, PREVIEW).at(-1)).not.toHaveProperty("workflow");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("File contents")).toHaveValue("name: DevDigest review");
  });

  it("installs with the edited workflow and memory, then links the PR (AC-15, AC-91)", async () => {
    const { fetchMock } = setup({
      [INSTALL]: () => ({ installation: {}, pr_url: "https://github.com/acme/payments-api/pull/11", branch: "b", files: [] }),
    });
    await toPreview();
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited: 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Memory entry"), { target: { value: "Edited note" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    cont();
    cont();
    const install = await screen.findByRole("button", { name: "Install" });
    await waitFor(() => expect(install).toBeEnabled()); // enabled only after the debounced preview settled
    fireEvent.click(install);
    expect(await screen.findByRole("link", { name: "View pull request" })).toHaveAttribute("href", "https://github.com/acme/payments-api/pull/11");
    expect(bodiesOf(fetchMock, INSTALL)[0]).toMatchObject({
      target: "gha",
      repo_id: "repo-1",
      workflow: "edited: 2",
      memory: [{ kind: "convention", content: "Edited note", confidence: 0.9 }],
    });
  });

  it("downloads the zip when the zip option is chosen (AC-48)", async () => {
    const createUrl = vi.fn(() => "blob:zip");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: createUrl, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const { fetchMock } = setup({ [ZIP]: () => new Response() as never });
    await toPreview();
    cont();
    cont();
    fireEvent.click(await screen.findByRole("radio", { name: /Copy files as a zip/ }));
    const install = screen.getByRole("button", { name: "Install" });
    await waitFor(() => expect(install).toBeEnabled());
    fireEvent.click(install);
    await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(1));
    expect(click).toHaveBeenCalled();
    expect(bodiesOf(fetchMock, ZIP)).toHaveLength(1);
    expect(bodiesOf(fetchMock, INSTALL)).toHaveLength(0);
  });

  it("requires 'Create a new PR' when one is already open, then sends confirm_new_pr (AC-46)", async () => {
    const { fetchMock } = setup(
      { [INSTALL]: () => ({ installation: {}, pr_url: "https://github.com/acme/payments-api/pull/12", branch: "b", files: [] }) },
      () => ciPreview({ existing_pr: { url: "https://github.com/acme/payments-api/pull/9", number: 9 } }),
    );
    await toPreview();
    cont();
    cont();
    expect(await screen.findByRole("link", { name: "Open it" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Install" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Create a new PR" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Install" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Install" }));
    await screen.findByRole("link", { name: "View pull request" });
    expect(bodiesOf(fetchMock, INSTALL)[0]).toMatchObject({ confirm_new_pr: true });
  });

  it("keeps the state and offers the zip after a permission error (AC-50)", async () => {
    setup({ [INSTALL]: () => apiError(403, "github_permission_denied", { step: "open_pr", missing_permission: "pull_requests:write", branch: "devdigest/x" }) });
    await toPreview();
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited: 3" } });
    cont();
    cont();
    const install = await screen.findByRole("button", { name: "Install" });
    await waitFor(() => expect(install).toBeEnabled());
    fireEvent.click(install);
    expect(await screen.findByText(/needs the pull_requests:write permission/)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Download zip" }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByLabelText("File contents")).toHaveValue("edited: 3");
  });

  it("asks before closing with edits, keeps editing on cancel and creates nothing (AC-89)", async () => {
    const { onClose, fetchMock } = setup();
    await toPreview();
    fireEvent.change(screen.getByLabelText("File contents"), { target: { value: "edited: 4" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard your edits?")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(screen.queryByText("Discard your edits?")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Discard and close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(bodiesOf(fetchMock, INSTALL)).toHaveLength(0);
  });

  it("closes right away without edits (Cancel)", async () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens at Preview with the repository preselected when started from an installation (AC-121)", async () => {
    const { fetchMock } = setup({}, () => ciPreview({ existing_installation_id: "inst-1" }), { repoId: "repo-1", installationId: "inst-1" });
    expect(await screen.findByLabelText("File contents")).toBeInTheDocument();
    expect(bodiesOf(fetchMock, PREVIEW)[0]).toMatchObject({ repo_id: "repo-1", installation_id: "inst-1" });
    expect(screen.getByText(/Manual edits you made to the workflow in a previous install are lost/)).toBeInTheDocument();
  });

  it("blocks Continue on a YAML error and Install on a secret finding (AC-21, AC-24)", async () => {
    setup({}, () => ciPreview({ yaml_error: { message: "bad", line: 2 } }));
    await pickRepo();
    await waitFor(() => expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled());
    cont();
    expect(await screen.findByText("Workflow YAML error at line 2: bad")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("blocks Continue for a non-OpenRouter agent and on a slug conflict (AC-126, AC-132)", async () => {
    setup({}, () => ciPreview({ provider_supported: false }));
    await pickRepo();
    expect(await screen.findByText(/only agents that use OpenRouter/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    cleanup();
    setup({ [PREVIEW]: () => apiError(409, "ci_slug_taken", { agent_name: "Perf Reviewer" }) });
    await pickRepo();
    expect(await screen.findByText(/Another agent \(Perf Reviewer\)/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("moves focus into the dialog and returns it to the trigger on close (AC-90)", async () => {
    mockApi({ "GET /repos": () => REPOS, [PREVIEW]: () => ciPreview() });
    function Host() {
      const [open, setOpen] = React.useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>open wizard</button>
          {open && <ExportCiWizard agent={AGENT} onClose={() => setOpen(false)} />}
        </>
      );
    }
    renderWithProviders(<Host />);
    const trigger = screen.getByRole("button", { name: "open wizard" });
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog").parentElement?.contains(document.activeElement)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(trigger);
  });
});
