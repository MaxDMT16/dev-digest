import { MultiAgentResultsView } from "./_components/MultiAgentResultsView";

/* Route: /multi-agent/:id. Thin entry (Next 15: params is async). */
export default async function MultiAgentResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <MultiAgentResultsView id={id} />;
}
