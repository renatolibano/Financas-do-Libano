// Supabase de mentira (em memória) só para testar useTransactions no modo nuvem.
export const __db = { transactions: [] };
export const __log = [];
let seq = 1;
export function __reset(rows) { __db.transactions = rows.map((r) => ({ ...r })); __log.length = 0; try { localStorage.clear(); } catch {} }
class Q {
  constructor(t) { this.t = t; this.op = "select"; this.f = []; this.ret = false; this.single = false; }
  select() { if (this.op !== "select") this.ret = true; return this; }
  insert(p) { this.op = "insert"; this.p = p; return this; }
  update(p) { this.op = "update"; this.p = p; return this; }
  delete() { this.op = "delete"; return this; }
  eq(k, v) { this.f.push((r) => r[k] === v); return this; }
  or(s) { const m = /date\.gte\.(\d{4}-\d{2}-\d{2}),date\.lt\.(\d{4}-\d{2}-\d{2})/.exec(s); if (m) this.f.push((r) => String(r.date) >= m[1] && String(r.date) < m[2]); return this; }
  order() { return this; } gte() { return this; } lte() { return this; } limit() { return this; } in() { return this; } not() { return this; }
  maybeSingle() { this.single = true; return this; }
  then(res, rej) { return Promise.resolve(this.run()).then(res, rej); }
  run() {
    __log.push(`${this.op}:${this.t}`);
    const tbl = (__db[this.t] = __db[this.t] || []);
    const match = tbl.filter((r) => this.f.every((fn) => fn(r)));
    if (this.op === "select") return { data: match.map((r) => ({ ...r })), error: null };
    if (this.op === "insert") {
      const arr = (Array.isArray(this.p) ? this.p : [this.p]).map((r) => ({ id: r.id || "srv" + seq++, created_at: new Date().toISOString(), ...r }));
      tbl.push(...arr); return { data: this.ret ? arr : null, error: null };
    }
    if (this.op === "update") { match.forEach((r) => Object.assign(r, this.p)); const out = this.single ? match[0] || null : match; return { data: this.ret ? out : null, error: null }; }
    if (this.op === "delete") { __db[this.t] = tbl.filter((r) => !match.includes(r)); return { data: null, error: null }; }
  }
}
export const supabase = { from: (t) => new Q(t), rpc: async () => ({ data: [], error: null }) };
export const cloudConfigured = true;
