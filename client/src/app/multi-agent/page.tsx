import { MultiAgentHomeView } from "./_components/MultiAgentHomeView";

/* Route: /multi-agent?pr=<prId>. Thin entry (Next 15: searchParams is async). */
export default async function MultiAgentPage({
  searchParams,
}: {
  searchParams: Promise<{ pr?: string | string[] }>;
}) {
  const { pr } = await searchParams;
  const raw = Array.isArray(pr) ? pr[0] : pr;
  return <MultiAgentHomeView initialPrId={raw || null} />;
}
