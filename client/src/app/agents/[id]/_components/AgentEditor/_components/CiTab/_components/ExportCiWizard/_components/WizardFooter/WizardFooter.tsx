"use client";

import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import type { WizardStep } from "../../hooks/useWizardState";
import { s } from "../../styles";

export interface WizardFooterProps {
  step: WizardStep;
  canContinue: boolean;
  canInstall: boolean;
  installing: boolean;
  done: boolean;
  onCancel: () => void;
  onBack: () => void;
  onContinue: () => void;
  onInstall: () => void;
}

export function WizardFooter({ step, canContinue, canInstall, installing, done, onCancel, onBack, onContinue, onInstall }: WizardFooterProps) {
  const t = useTranslations("ci");
  if (done) {
    return (
      <div style={s.footer}>
        <Button kind="primary" onClick={onCancel}>
          {t("exportWizard.close")}
        </Button>
      </div>
    );
  }
  return (
    <div style={s.footer}>
      {step === 0 ? (
        <span style={s.spacer}>
          <Button onClick={onCancel}>{t("exportWizard.cancel")}</Button>
        </span>
      ) : (
        <Button onClick={onBack} disabled={installing}>
          {t("exportWizard.back")}
        </Button>
      )}
      {step < 3 ? (
        <Button kind="primary" iconRight="ArrowRight" onClick={onContinue} disabled={!canContinue}>
          {t("exportWizard.continue")}
        </Button>
      ) : (
        <Button kind="primary" onClick={onInstall} disabled={!canInstall}>
          {installing ? t("exportWizard.installing") : t("exportWizard.installButton")}
        </Button>
      )}
    </div>
  );
}
