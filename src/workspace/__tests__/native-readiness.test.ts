import { nativeReadiness } from "../native-readiness";

const criteria = ["AC-1", "AC-2"].map(criterionId => ({ criterionId, requirementId: "REQ-1" }));
const files = ["client", "server"].map(repositoryId => ({ repositoryId, path: "index.ts", action: "modify" }));
const units = files.map(file => ({ repositoryId: file.repositoryId, requirementIds: ["REQ-1"], files: [file], checks: criteria }));
const passed = (repositoryId: string, criterionId: string, commit: string) => ({
  repositoryId, criterionId, commit, status: "PASSED" as const,
});
const reports = [passed("client", "AC-1", "a"), passed("client", "AC-2", "a"),
  passed("server", "AC-1", "b"), passed("server", "AC-2", "b")];

describe("current native evidence", () => {
  it("allows a distinct commit per repository for shared criteria", () => {
    const result = nativeReadiness(criteria, units, files, reports);
    expect(result.mixed).toBe(false);
    expect(result.criteria.map(c => c.status)).toEqual(["PASSED", "PASSED"]);
    expect(result.repositoryCommits).toEqual([
      { repositoryId: "client", commits: ["a"] }, { repositoryId: "server", commits: ["b"] },
    ]);
  });
  it("does not allow a pass in one repository to hide a missing or failed report elsewhere", () => {
    const missing = nativeReadiness(criteria, units, files, reports.slice(1));
    expect(missing.criteria[0].status).toBe("MISSING");
    const failed = nativeReadiness(criteria, units, files, [{ ...reports[0], status: "FAILED" }, ...reports.slice(1)]);
    expect(failed.criteria[0].status).toBe("FAILED");
  });
  it("ignores a repaired failure but flags genuinely mixed current commits", () => {
    const repaired = nativeReadiness(criteria, units, files, [{ ...reports[0], commit: "old", status: "FAILED" }, ...reports]);
    expect(repaired.mixed).toBe(false);
    expect(repaired.criteria[0].status).toBe("PASSED");
    const mixed = nativeReadiness(criteria, units, files, [...reports, passed("client", "AC-1", "new")]);
    expect(mixed.mixed).toBe(true);
  });
  it("uses only assigned files and fails closed with no matching scope", () => {
    const partial = nativeReadiness(criteria, units, files.slice(0, 1), reports.slice(0, 2));
    expect(partial.criteria[0].status).toBe("PASSED");
    expect(nativeReadiness(criteria, units, [], reports).criteria[0].status).toBe("MISSING");
  });
});
