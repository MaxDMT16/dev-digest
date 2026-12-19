import { AgentEvalView } from "./_components/AgentEvalView";

/* Route: /eval/:agentId?days=7|30|90. Thin entry (Next 15: params and searchParams are async). */
export default async function AgentEvalPage({
  params,
  searchParams,
}: {
  params: Promise<{ agentId: string }>;
  searchParams: Promise<{ days?: string | string[] }>;
}) {
  const { agentId } = await params;
  const { days } = await searchParams;
  const raw = Array.isArray(days) ? days[0] : days;
  const parsed = raw === "7" ? 7 : raw === "90" ? 90 : 30;
  return <AgentEvalView agentId={agentId} days={parsed} />;
}
