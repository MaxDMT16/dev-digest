import type { Dispatch } from "react";
import type { Agent } from "@devdigest/shared";
import type { PreviewState } from "./hooks/useWizardPreview";
import type { WizardAction, WizardState } from "./hooks/useWizardState";

export interface StepProps {
  agent: Agent;
  state: WizardState;
  dispatch: Dispatch<WizardAction>;
  preview: PreviewState;
}
