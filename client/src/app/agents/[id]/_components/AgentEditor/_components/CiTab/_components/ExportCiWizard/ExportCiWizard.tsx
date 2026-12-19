/* ExportCiWizard — Target → Preview → Configure → Install in a focus-trapped modal (SPEC-04).
   Choices and edits live in `useWizardState`; the preview is one debounced server query shared by all steps. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import type { Agent } from "@devdigest/shared";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { FocusTrapModal } from "@/components/focus-trap";
import { buildInstallInput, errorCode, installBlockers, isDirty } from "./helpers";
import { useInstallFlow } from "./hooks/useInstallFlow";
import { useWizardPreview } from "./hooks/useWizardPreview";
import { useWizardState, type WizardStep } from "./hooks/useWizardState";
import { StepList } from "./_components/StepList";
import { TargetStep } from "./_components/TargetStep";
import { PreviewStep } from "./_components/PreviewStep";
import { ConfigureStep } from "./_components/ConfigureStep";
import { InstallStep } from "./_components/InstallStep";
import { WizardFooter } from "./_components/WizardFooter";

export interface ExportCiWizardProps {
  agent: Agent;
  /** Prefill from an installation row or Update (AC-121): the wizard then opens at Preview. */
  initial?: { repoId?: string; installationId?: string };
  onClose: () => void;
}

export function ExportCiWizard({ agent, initial = {}, onClose }: ExportCiWizardProps) {
  const t = useTranslations("ci");
  const [state, dispatch] = useWizardState(initial);
  const preview = useWizardPreview(agent.id, state);
  const flow = useInstallFlow(agent.id, t("zip.filename", { slug: preview.data?.agent_slug ?? agent.id }));
  const [confirmClose, setConfirmClose] = React.useState(false);

  const requestClose = () => (isDirty(state) && !flow.done ? setConfirmClose(true) : onClose());
  const go = (step: WizardStep) => dispatch({ type: "step", step });
  const mode = preview.data?.open_pr_blocked ? "zip" : state.installMode;
  const body = preview.data && preview.input ? buildInstallInput(state, preview.data, preview.input) : null;
  const existingPrOpen = mode === "pr" && !state.confirmNewPr && (!!preview.data?.existing_pr || errorCode(flow.error) === "ci_open_pr_exists");
  const blocked = installBlockers(preview.data).length > 0;

  const props = { agent, state, dispatch, preview };
  const canContinue = [
    !!state.repoId && errorCode(preview.error) !== "ci_slug_taken" && errorCode(preview.error) !== "ci_provider_unsupported" && preview.data?.provider_supported !== false,
    !preview.isPending && !!preview.data && !preview.data.yaml_error && preview.data.provider_supported,
    state.triggers.length > 0,
    false,
  ][state.step]!;
  const canInstall = !!body && !blocked && !preview.settling && !flow.pending && !flow.done && !existingPrOpen;

  return (
    <>
      <FocusTrapModal
        width={820}
        title={t("exportWizard.title")}
        subtitle={t("exportWizard.subtitle", { agentName: agent.name })}
        onClose={requestClose}
        onEscape={confirmClose ? null : requestClose}
        footer={
          <WizardFooter
            step={state.step}
            canContinue={canContinue}
            canInstall={canInstall}
            installing={flow.pending}
            done={flow.done}
            onCancel={requestClose}
            onBack={() => go((state.step - 1) as WizardStep)}
            onContinue={() => go((state.step + 1) as WizardStep)}
            onInstall={() => body && (mode === "pr" ? flow.openPr(body) : flow.downloadZip(body))}
          />
        }
      >
        <div style={{ padding: "16px 24px 0" }}>
          <StepList step={state.step} />
        </div>
        {state.step === 0 && <TargetStep {...props} />}
        {state.step === 1 && <PreviewStep {...props} />}
        {state.step === 2 && <ConfigureStep {...props} />}
        {state.step === 3 && <InstallStep {...props} flow={flow} mode={mode} onZip={() => body && flow.downloadZip(body)} />}
      </FocusTrapModal>
      {confirmClose && (
        <ConfirmDialog
          title={t("exportWizard.closeConfirmTitle")}
          message={t("exportWizard.closeConfirmBody")}
          confirmLabel={t("exportWizard.closeConfirmDiscard")}
          cancelLabel={t("exportWizard.closeConfirmKeep")}
          destructive
          onConfirm={onClose}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </>
  );
}

