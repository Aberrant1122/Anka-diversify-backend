import fs from "node:fs";
import path from "node:path";

test("PostgreSQL services and scripts have no runtime dependency on the retired SQLite driver", () => {
  const root = path.resolve(__dirname, "../../..");
  const references: string[] = [];
  function inspect(directory: string) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "dist", "__tests__", ".git"].includes(entry.name)) inspect(file);
      } else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name)) {
        const source = fs.readFileSync(file, "utf8");
        if (/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)["']sqlite3(?:\/[^"']*)?["']/.test(source)) {
          references.push(path.relative(root, file));
        }
      }
    }
  }
  for (const directory of ["src", "scripts", "prisma"]) inspect(path.join(root, directory));
  expect(references).toEqual([]);
});
