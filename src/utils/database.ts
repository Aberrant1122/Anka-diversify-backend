import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { types } from "node:util";
import { dirname, join } from "node:path";
import { mkdirSync, readFileSync } from "node:fs";

const DB_PATH = join(process.cwd(), "data", "anka.db");
const SCHEMA_PATH = join(__dirname, "../database/schema.sql");

// Match the legacy driver's positional bindings and Buffer results.
function bind(value: unknown): SQLInputValue {
  if (value == null) return null;
  if (typeof value === "boolean") return Number(value);
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string" || typeof value === "number" ||
      typeof value === "bigint" || types.isUint8Array(value)) return value;
  throw new TypeError("Unsupported SQLite parameter");
}

function rowObject(row: Record<string, SQLOutputValue>) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) =>
    [key, types.isUint8Array(value) ? Buffer.from(value) : value]));
}

// Compatibility adapter for local SQLite files. Application data stays in Prisma.
export class DatabaseService {
  private db: DatabaseSync;

  constructor(path = DB_PATH, schemaPath = SCHEMA_PATH) {
    const schema = readFileSync(schemaPath, "utf8");
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    try {
      this.db.exec("PRAGMA busy_timeout = 1000");
      this.db.exec(schema);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  async query(sql: string, params: unknown[] = []): Promise<any[]> {
    return this.db.prepare(sql).all(...params.map(bind)).map(rowObject);
  }

  async get(sql: string, params: unknown[] = []): Promise<any> {
    const row = this.db.prepare(sql).get(...params.map(bind));
    return row && rowObject(row);
  }

  async run(sql: string, params: unknown[] = []): Promise<any> {
    const result = this.db.prepare(sql).run(...params.map(bind));
    return { changes: Number(result.changes), lastID: Number(result.lastInsertRowid) };
  }

  close() {
    this.db.close();
  }
}
