import { WorkspaceError } from "./document-contract";
type Repo = {
  id: string;
  githubUrl: string;
  defaultBranch: string;
  currentIndexedCommit: string | null;
  githubToken: string | null;
};
type Read = (url: string) => Promise<unknown>;
const sha = (s: unknown): s is string =>
  typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
const source = (s: unknown): s is string =>
  typeof s === "string" &&
  s.length <= 300 &&
  /^(?:[a-zA-Z0-9_@()[\].-]+\/)*[a-zA-Z0-9_@()[\].-]+\.(?:[cm]?[jt]sx?|py|sql|go|rs|php|vue|svelte|css|swift|java|kt|cs|rb)$/i.test(
    s,
  ) &&
  !s
    .split("/")
    .some(
      (x) =>
        x.startsWith(".") ||
        /^(node_modules|dist|vendor|coverage|build|secrets?|credentials?|private|keys?)$/i.test(
          x,
        ),
    );
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("shape");
  return v as Record<string, unknown>;
}
function rows(v: unknown) {
  if (!Array.isArray(v)) throw new Error("list");
  return v.map(object);
}
function paths(v: unknown) {
  return [
    ...new Set(
      rows(v)
        .flatMap((f) => [f.filename, f.previous_filename])
        .filter(source),
    ),
  ];
}
// Only the connected repository and configured branch are read. No code, patches,
// identities, titles or remote error text are returned to the browser.
export async function inventory(repo: Repo, read: Read) {
  const remote =
    /^https:\/\/github\.com\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_][A-Za-z0-9_.-]*?)\/?$/.exec(
      repo.githubUrl.replace(/^git@github\.com:/, "https://github.com/"),
    );
  if (
    !remote ||
    !/^[-A-Za-z0-9_./]+$/.test(repo.defaultBranch) ||
    repo.defaultBranch.includes("..") ||
    repo.defaultBranch === "."
  )
    throw new WorkspaceError("REPOSITORY_SOURCE_INVALID", 422);
  const root =
    "https://api.github.com/repos/" +
    remote[1] +
    "/" +
    remote[2].replace(/\.git$/, "");
  const get = async (path: string) => read(root + path);
  try {
    const head = object(
      await get("/commits/" + encodeURIComponent(repo.defaultBranch)),
    ).sha;
    if (!sha(head)) throw Error("head");
    const base = sha(repo.currentIndexedCommit)
      ? repo.currentIndexedCommit
      : null;
    const tree = object(await get("/git/trees/" + head + "?recursive=1"));
    const all = rows(tree.tree)
      .filter((f) => f.type === "blob" && f.mode !== "120000")
      .map((f) => f.path)
      .filter(source);
    let comparison = base === head ? "same" : "unknown",
      changed: string[] = [];
    if (base && base !== head) {
      try {
        const diff = object(
          await get("/compare/" + base + "..." + head + "?per_page=1"),
        );
        const files = rows(diff.files);
        changed = paths(files);
        comparison =
          diff.status === "ahead" && files.length < 300 ? "ahead" : "partial";
      } catch {
        comparison = "unknown";
      }
    }
    const reviews: { number: number; paths: string[] }[] = [];
    let reviewPartial = false;
    try {
      const pulls = rows(
        await get(
          "/pulls?state=open&sort=updated&direction=desc&per_page=5&base=" +
            encodeURIComponent(repo.defaultBranch),
        ),
      );
      reviewPartial = pulls.length > 4;
      for (const pull of pulls.slice(0, 4)) {
        if (
          typeof pull.number !== "number" ||
          !Number.isSafeInteger(pull.number)
        ) {
          reviewPartial = true;
          continue;
        }
        const files = rows(
          await get("/pulls/" + pull.number + "/files?per_page=100"),
        );
        if (files.length >= 100) reviewPartial = true;
        reviews.push({ number: pull.number, paths: paths(files) });
      }
    } catch {
      reviewPartial = true;
    }
    return {
      repositoryId: repo.id,
      observedAt: new Date().toISOString(),
      base,
      head,
      paths: all.slice(0, 6000),
      partial: tree.truncated !== false || all.length > 6000,
      comparison,
      changed,
      reviews,
      reviewPartial,
    };
  } catch {
    throw new WorkspaceError("INVENTORY_UNAVAILABLE", 503);
  }
}
export function githubReader(token?: string): Read {
  const signal = AbortSignal.timeout(20000);
  return async (url) => {
    const response = await fetch(url, {
      redirect: "error",
      signal,
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Diversify-workshop",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
    });
    if (!response.ok || !response.body) throw Error("read");
    const reader = response.body.getReader(),
      parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if ((size += part.value.length) > 8000000) {
        await reader.cancel();
        throw Error("limit");
      }
      parts.push(part.value);
    }
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  };
}
