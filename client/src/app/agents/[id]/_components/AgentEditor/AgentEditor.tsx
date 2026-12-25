/* AgentEditor — agent editor: Config (model + system prompt) and Skills
   (attach / enable / reorder). Evals and CI tabs follow; Stats comes later.
   Tab state still lives in ?tab= for forward-compatibility. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Tabs } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { ConfigTab } from "./_components/ConfigTab";
import { SkillsTab } from "./_components/SkillsTab";
import { ContextTab } from "./_components/ContextTab";
import { EvalsTab } from "./_components/EvalsTab";
import { CiTab } from "./_components/CiTab";
import { TABS } from "./constants";
import { s } from "./styles";

type TabComponent = React.ComponentType<{ agent: Agent }>;

const TAB_BODIES: Record<string, TabComponent> = {
  config: ConfigTab,
  skills: SkillsTab,
  context: ContextTab,
  evals: EvalsTab,
  ci: CiTab,
};

export function AgentEditor({ agent, tab, onTab }: { agent: Agent; tab: string; onTab: (t: string) => void }) {
  const t = useTranslations("agents");
  const Body = Object.hasOwn(TAB_BODIES, tab) ? TAB_BODIES[tab]! : ConfigTab;
  const tabs = TABS.map((tb) => ({ key: tb.key, label: t(tb.labelKey), icon: tb.icon }));
  return (
    <div style={s.wrap}>
      <div style={s.tabsBar}>
        <Tabs tabs={tabs} value={tab} onChange={onTab} pad="0 24px" />
      </div>
      <div style={s.body}>
        <Body agent={agent} />
      </div>
    </div>
  );
}
