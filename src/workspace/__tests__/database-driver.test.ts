import fs from "node:fs";
import os from "node:os";
import { DatabaseService } from "../../utils/database";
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

test("legacy SQLite helper reopens local rows and keeps the async API", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "diversify-sqlite-"));
  const schema = path.join(dir, "schema.sql");
  const file = path.join(dir, "sample.db");
  fs.writeFileSync(schema, "CREATE TABLE IF NOT EXISTS items (id INTEGER PRIMARY KEY, active INTEGER, payload BLOB);");
  let db = new DatabaseService(file, schema);
  try {
    const bytes = Buffer.from("sample");
    const inserted = await db.run("INSERT INTO items (active, payload) VALUES (?, ?)", [true, bytes]);
    expect(inserted).toEqual({ lastID: 1, changes: 1 });
    db.close();
    db = new DatabaseService(file, schema);
    expect(await db.get("SELECT * FROM items WHERE id = ?", [inserted.lastID]))
      .toEqual({ id: 1, active: 1, payload: bytes });
    expect(await db.get("SELECT * FROM items WHERE id = ?", [2])).toBeUndefined();
    expect((await db.run("UPDATE items SET active = ?", [false])).changes).toBe(1);
    expect(await db.query("SELECT active FROM items")).toEqual([{ active: 0 }]);
    await expect(db.query("SELECT * FROM missing")).rejects.toThrow();
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
