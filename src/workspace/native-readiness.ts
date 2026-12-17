type Expectation = { requirementId: string; criterionId: string; description?: string };
type Unit = {
  repositoryId: string;
  requirementIds: string[];
  checks: { criterionId: string }[];
  files: { path: string; action: string }[];
};
type Receipt = {
  repositoryId: string;
  criterionId: string;
  commit: string | null;
  status: "PASSED" | "FAILED" | "NOT_RUN";
};

// Receipts arrive in ledger state-version order. Only the last report for each
// scoped repository/criterion contributes to readiness. The ledger stays intact.
export function nativeReadiness(
  expectations: Expectation[], units: Unit[],
  files: { repositoryId: string; path: string; action: string }[],
  receipts: Receipt[],
) {
  const key = (repo: string, criterion: string) => JSON.stringify([repo, criterion]);
  const latest = new Map(receipts.map(r => [key(r.repositoryId, r.criterionId), r]));
  const byRepo = new Map<string, Set<string>>();
  const scoped = units.filter(u => files.some(f => f.repositoryId === u.repositoryId &&
    u.files.some(file => file.path === f.path && file.action === f.action)));
  const criteria = expectations.map(({ criterionId, requirementId, description }) => {
    const repos = new Set(scoped.filter(u => u.requirementIds.includes(requirementId) &&
      u.checks.some(c => c.criterionId === criterionId)).map(u => u.repositoryId));
    const results = Array.from(repos, repositoryId => {
      const receipt = latest.get(key(repositoryId, criterionId));
      if (receipt?.commit) {
        const commits = byRepo.get(repositoryId) ?? new Set<string>();
        commits.add(receipt.commit);
        byRepo.set(repositoryId, commits);
      }
      return { repositoryId, status: receipt?.status ?? "MISSING" as const, commit: receipt?.commit ?? null };
    });
    const status = results.some(r => r.status === "FAILED") ? "FAILED" as const :
      !results.length || results.some(r => r.status === "MISSING") ? "MISSING" as const :
      results.some(r => r.status === "NOT_RUN") ? "NOT_RUN" as const : "PASSED" as const;
    return { description: description ?? "", criterionId, requirementId, status, results };
  });
  const repositoryCommits = Array.from(byRepo, ([repositoryId, commits]) => ({ repositoryId, commits: [...commits] }));
  return { criteria, repositoryCommits, mixed: repositoryCommits.some(r => r.commits.length > 1) };
}
