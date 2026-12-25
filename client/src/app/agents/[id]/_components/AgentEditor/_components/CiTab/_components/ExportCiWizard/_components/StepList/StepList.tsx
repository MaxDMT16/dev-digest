/* Step indicator: the vendored visual list (hidden from assistive tech) plus a real ordered list with
   aria-current="step" (AC-90). */
"use client";

import { useTranslations } from "next-intl";
import { ExportWizardSteps } from "@devdigest/ui";
import { STEP_KEYS } from "../../constants";
import { s } from "../../styles";

export function StepList({ step }: { step: number }) {
  const t = useTranslations("ci");
  const labels = STEP_KEYS.map((k) => t(`exportWizard.steps.${k}`));
  return (
    <div>
      <div aria-hidden="true">
        <ExportWizardSteps step={step} labels={labels} />
      </div>
      <ol style={{ ...s.srOnly, listStyle: "none", margin: 0, padding: 0 }} aria-label={t("exportWizard.stepsLabel")}>
        {labels.map((label, i) => (
          <li key={STEP_KEYS[i]} aria-current={i === step ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
    </div>
  );
}
