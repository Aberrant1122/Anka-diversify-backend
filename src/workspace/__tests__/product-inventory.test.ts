import { inventory } from "../product-inventory";
const base = "a".repeat(40),
  head = "b".repeat(40);
const repo = {
  id: "repo",
  githubUrl: "https://github.com/example/unit.git",
  defaultBranch: "main",
  currentIndexedCommit: base,
  githubToken: null,
};
const request = async (url: string) => {
  if (url.includes("/commits/")) return { sha: head };
  if (url.includes("/compare/"))
    return {
      status: "ahead",
      files: [
        {
          filename: "src/Inbox.tsx",
          previous_filename: "src/Past.tsx",
          patch: "private",
        },
      ],
    };
  if (url.includes("/git/trees/"))
    return {
      truncated: false,
      tree: [
        "src/Inbox.tsx",
        "lib/inbox.test.ts",
        "private/key.pem",
        ".env",
        "../escape.js",
        "node_modules/pkg/app.js",
      ].map((path) => ({ path, type: "blob" })),
    };
  if (url.includes("/pulls?")) return [{ number: 4 }];
  if (url.includes("/pulls/4/files"))
    return [{ filename: "src/Inbox.tsx", patch: "private" }];
  throw Error("unexpected call");
};
test("inventory is revision bound and contains only scoped source metadata", async () => {
  const r = await inventory(repo, request);
  expect(r).toMatchObject({
    head,
    base,
    comparison: "ahead",
    paths: ["src/Inbox.tsx", "lib/inbox.test.ts"],
    changed: ["src/Inbox.tsx", "src/Past.tsx"],
    reviews: [{ number: 4, paths: ["src/Inbox.tsx"] }],
  });
  expect(JSON.stringify(r)).not.toMatch(/private|patch|token/);
});
test("never send a credential to an arbitrary endpoint", async () => {
  const read = jest.fn(request);
  for (const githubUrl of [
    "https://elsewhere.invalid/a/b",
    "https://github.com/a/..",
    "https://github.com/a/b?x=1",
  ])
    await expect(inventory({ ...repo, githubUrl }, read)).rejects.toThrow();
  expect(read).not.toHaveBeenCalled();
});
test("a missing baseline, a partial tree and a failed review are not clean", async () => {
  const r = await inventory(
    { ...repo, currentIndexedCommit: null },
    async (url) => {
      if (url.includes("/pulls")) throw Error("private");
      if (url.includes("/trees/")) return { truncated: true, tree: [] };
      return request(url);
    },
  );
  expect(r.comparison).toBe("unknown");
  expect(r.partial).toBe(true);
  expect(r.reviewPartial).toBe(true);
});
test("compare failure preserves the tree without asserting equality", async () => {
  const r = await inventory(repo, async (u) => {
    if (u.includes("/compare/")) throw Error("network");
    return request(u);
  });
  expect(r.comparison).toBe("unknown");
  expect(r.paths).toContain("src/Inbox.tsx");
});
