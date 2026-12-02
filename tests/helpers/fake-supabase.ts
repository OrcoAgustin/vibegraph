import type { SupabaseClient } from "@supabase/supabase-js";

// Supabase falso en memoria. Implementa solo lo que usa la app:
// select (con join a items), eq, gte, is, not, or, order, limit, single, count/head,
// insert, upsert (con onConflict / ignoreDuplicates), update.

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

const PRIMARY_KEYS: Record<string, string[]> = {
  user_items: ["user_id", "item_id"],
  items: ["id"],
  recommendations: ["id"],
  rec_requests: ["id"],
  profiles: ["id"],
};

let seq = 0;
const newId = () => `id-${++seq}`;

class Query implements PromiseLike<{ data: unknown; error: unknown; count?: number | null }> {
  private op: "select" | "insert" | "upsert" | "update" | "delete" = "select";
  private filters: ((r: Row) => boolean)[] = [];
  private embed: { inner: boolean } | null = null;
  private countMode = false;
  private head = false;
  private payload: Row | Row[] | null = null;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private singleRow = false;
  private limitN: number | null = null;
  private orderCol: { col: string; asc: boolean } | null = null;

  constructor(
    private db: Tables,
    private table: string,
  ) {}

  private get rows() {
    return (this.db[this.table] ??= []);
  }

  private value(row: Row, col: string): unknown {
    if (col.startsWith("items.")) {
      const item = this.db.items?.find((i) => i.id === row.item_id);
      return item?.[col.slice(6)];
    }
    return row[col];
  }

  select(spec = "*", opts: { count?: string; head?: boolean } = {}) {
    if (this.op === "select") this.op = "select";
    const m = spec.match(/items(!inner)?\(/);
    if (m) this.embed = { inner: !!m[1] };
    this.countMode = !!opts.count;
    this.head = !!opts.head;
    return this;
  }
  insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }
  upsert(payload: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) {
    this.op = "upsert";
    this.payload = payload;
    this.upsertOpts = opts;
    return this;
  }
  update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push((r) => this.value(r, col) === val);
    return this;
  }
  gte(col: string, val: string | number) {
    this.filters.push((r) => (this.value(r, col) as string | number) >= val);
    return this;
  }
  is(col: string, val: null) {
    this.filters.push((r) => (this.value(r, col) ?? null) === val);
    return this;
  }
  not(col: string, op: string, val: null) {
    if (op === "is") this.filters.push((r) => (this.value(r, col) ?? null) !== val);
    return this;
  }
  or(expr: string) {
    const parts = expr.split(",").map((p) => p.split("."));
    this.filters.push((r) =>
      parts.some(([col, op, v]) => {
        const x = this.value(r, col) ?? null;
        return op === "is" ? x === null : x === v;
      }),
    );
    return this;
  }
  order(col: string, opts: { ascending?: boolean } = {}) {
    this.orderCol = { col, asc: opts.ascending ?? true };
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  single() {
    this.singleRow = true;
    return this;
  }
  returns() {
    return this;
  }

  private keyOf(row: Row): string {
    const cols = this.upsertOpts.onConflict?.split(",") ?? PRIMARY_KEYS[this.table] ?? ["id"];
    return cols.map((c) => String(row[c])).join("|");
  }

  private execute(): { data: unknown; error: unknown; count?: number | null } {
    const now = new Date().toISOString();
    if (this.op === "insert" || this.op === "upsert") {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload!];
      const written: Row[] = [];
      for (const p of list) {
        const row: Row = { created_at: now, ...p };
        if (PRIMARY_KEYS[this.table]?.[0] === "id" && !row.id) row.id = newId();
        if (this.op === "upsert") {
          const existing = this.rows.find((r) => this.keyOf(r) === this.keyOf(row));
          if (existing) {
            if (!this.upsertOpts.ignoreDuplicates) Object.assign(existing, p);
            written.push(existing);
            continue;
          }
        }
        this.rows.push(row);
        written.push(row);
      }
      return { data: written, error: null };
    }

    let result = this.rows.filter((r) => this.filters.every((f) => f(r)));

    if (this.op === "update") {
      result.forEach((r) => Object.assign(r, this.payload));
    } else if (this.op === "delete") {
      this.db[this.table] = this.rows.filter((r) => !result.includes(r));
    }

    if (this.orderCol) {
      const { col, asc } = this.orderCol;
      result = [...result].sort((a, b) => ((a[col] as string) > (b[col] as string) ? 1 : -1) * (asc ? 1 : -1));
    }
    if (this.limitN !== null) result = result.slice(0, this.limitN);

    let data: Row[] = result.map((r) => {
      if (!this.embed) return { ...r };
      return { ...r, items: this.db.items?.find((i) => i.id === r.item_id) ?? null };
    });
    if (this.embed?.inner) data = data.filter((r) => r.items);

    if (this.countMode && this.head) return { data: null, error: null, count: data.length };
    if (this.singleRow) {
      return data[0] ? { data: data[0], error: null } : { data: null, error: { message: "No rows" } };
    }
    return { data, error: null };
  }

  then<A = { data: unknown; error: unknown }, B = never>(
    onfulfilled?: ((v: { data: unknown; error: unknown; count?: number | null }) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.execute())
      .then(onfulfilled, onrejected);
  }
}

export function createFakeSupabase(initial: Tables = {}) {
  const db: Tables = structuredClone(initial);
  const client = { from: (table: string) => new Query(db, table) };
  return { db, supabase: client as unknown as SupabaseClient };
}
