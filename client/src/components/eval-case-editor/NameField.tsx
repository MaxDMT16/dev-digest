/* Required name input of the case editor with its inline validation message. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { s } from "./styles";

export interface NameFieldProps {
  value: string;
  onChange: (name: string) => void;
  inputRef: React.Ref<HTMLInputElement>;
  /** Message to show, already resolved (client validation after submit, or the server's). */
  error: string | null;
}

export function NameField({ value, onChange, inputRef, error }: NameFieldProps) {
  const t = useTranslations("eval");
  return (
    <div style={s.fieldBlock}>
      <label htmlFor="eval-case-name" style={s.label}>
        {t("editor.nameLabel")}
        <span aria-hidden="true" style={s.required}>
          *
        </span>
      </label>
      <input
        id="eval-case-name"
        ref={inputRef}
        required
        aria-invalid={error ? true : undefined}
        value={value}
        placeholder={t("editor.namePlaceholder")}
        onChange={(e) => onChange(e.target.value)}
        style={{ ...s.input, marginTop: 6 }}
      />
      {error && (
        <div role="alert" style={s.fieldError}>
          {error}
        </div>
      )}
    </div>
  );
}
