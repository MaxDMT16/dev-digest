/* Input tabs of the case editor: Diff, Files, PR meta. Every area scrolls inside a fixed height (AC-82). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, IconBtn, Tabs } from "@devdigest/ui";
import type { EvalCaseFile } from "@devdigest/shared";
import type { FormValues } from "./helpers";
import { s } from "./styles";

type TabKey = "diff" | "files" | "meta";

export function InputPanel({
  values,
  onChange,
  diffError,
  missingPatch,
}: {
  values: FormValues;
  onChange: (patch: Partial<FormValues>) => void;
  diffError: string | null;
  missingPatch: boolean;
}) {
  const t = useTranslations("eval");
  const [tab, setTab] = React.useState<TabKey>("diff");

  const setFile = (i: number, patch: Partial<EvalCaseFile>) =>
    onChange({ files: values.files.map((f, j) => (j === i ? { ...f, ...patch } : f)) });

  return (
    <div>
      <div id="eval-input-label" style={s.label}>
        {t("editor.inputLabel")}
      </div>
      <Tabs
        pad="0"
        value={tab}
        onChange={(k) => setTab(k as TabKey)}
        tabs={[
          { key: "diff", label: t("editor.tabs.diff") },
          { key: "files", label: t("editor.tabs.files") },
          { key: "meta", label: t("editor.tabs.prMeta") },
        ]}
      />
      <div style={{ paddingTop: 12 }}>
        {tab === "diff" && (
          <div>
            {missingPatch && <div style={s.notice}>{t("editor.missingPatch")}</div>}
            <textarea
              aria-label={t("editor.diffLabel")}
              aria-invalid={diffError ? true : undefined}
              wrap="off"
              spellCheck={false}
              value={values.diff}
              placeholder={t("editor.diffPlaceholder")}
              onChange={(e) => onChange({ diff: e.target.value })}
              style={s.diffArea}
            />
            {diffError && (
              <div role="alert" style={s.fieldError}>
                {diffError}
              </div>
            )}
          </div>
        )}
        {tab === "files" && (
          <div>
            <div style={{ ...s.muted, marginBottom: 8 }}>{t("editor.filesHint")}</div>
            <div style={{ maxHeight: 300, overflow: "auto", paddingRight: 2 }}>
              {values.files.map((f, i) => (
                <div key={i} style={s.fileRow}>
                  <div style={s.fileHead}>
                    <input
                      aria-label={t("editor.filePath")}
                      value={f.path}
                      onChange={(e) => setFile(i, { path: e.target.value })}
                      style={s.input}
                    />
                    <IconBtn
                      icon="X"
                      label={t("editor.removeFile", { path: f.path })}
                      onClick={() => onChange({ files: values.files.filter((_, j) => j !== i) })}
                    />
                  </div>
                  <textarea
                    aria-label={t("editor.fileContent")}
                    wrap="off"
                    spellCheck={false}
                    value={f.content}
                    onChange={(e) => setFile(i, { content: e.target.value })}
                    style={s.fileArea}
                  />
                </div>
              ))}
            </div>
            <Button
              kind="secondary"
              size="sm"
              icon="Plus"
              onClick={() => onChange({ files: [...values.files, { path: "", content: "" }] })}
            >
              {t("editor.addFile")}
            </Button>
          </div>
        )}
        {tab === "meta" && (
          <div>
            <div style={s.fieldBlock}>
              <label htmlFor="eval-pr-title" style={s.label}>
                {t("editor.titleLabel")}
              </label>
              <input
                id="eval-pr-title"
                value={values.prTitle}
                placeholder={t("editor.titlePlaceholder")}
                onChange={(e) => onChange({ prTitle: e.target.value })}
                style={{ ...s.input, marginTop: 6 }}
              />
            </div>
            <label htmlFor="eval-pr-body" style={s.label}>
              {t("editor.bodyLabel")}
            </label>
            <textarea
              id="eval-pr-body"
              value={values.prDescription}
              placeholder={t("editor.bodyPlaceholder")}
              onChange={(e) => onChange({ prDescription: e.target.value })}
              style={{ ...s.metaArea, marginTop: 6 }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
