import { Icon } from "@devdigest/ui";
import { agentIdentity, identityColor } from "@/lib/multi-agent";

interface Props {
  agentId: string | null;
  size?: number;
}

/** Coloured agent icon derived from the agent id (AC-31). Decorative: callers render the name as text (AC-79). */
export function AgentIdentityIcon({ agentId, size = 16 }: Props) {
  const identity = agentIdentity(agentId);
  const color = identityColor(identity);
  const Glyph = Icon[identity.icon];
  return (
    <span
      aria-hidden="true"
      style={{
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: size + 14,
        height: size + 14,
        borderRadius: 8,
        color,
        background: `color-mix(in srgb, ${color} 15%, transparent)`,
        flexShrink: 0,
      }}
    >
      <Glyph size={size} />
    </span>
  );
}
