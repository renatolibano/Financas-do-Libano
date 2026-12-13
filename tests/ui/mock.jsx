import React, { useState, useRef } from "react";
// Entidade de mentira (em memória) com a mesma interface de useEntity/useTransactions.
export function makeEntity(initial = []) {
  const calls = { add: [], addMany: [], update: [], remove: [] };
  let data = initial.slice(); const subs = new Set(); let seq = 1000;
  const emit = () => subs.forEach((f) => f());
  const e = {
    get data() { return data; }, calls, cloud: false, loadMonth() {}, loadedMonths: new Set(), loadingAny: false, refresh() {}, loading: false, balanceVersion: 0, userId: null,
    async add(r) { calls.add.push(r); const it = { id: r.id || "n" + seq++, created_at: new Date().toISOString(), ...r }; data = [it, ...data]; emit(); return it; },
    async addMany(rs) { calls.addMany.push(rs); const items = rs.map((r) => ({ id: "n" + seq++, created_at: new Date().toISOString(), ...r })); data = [...items, ...data]; emit(); return items; },
    async update(id, p) { calls.update.push([id, p]); data = data.map((x) => (x.id === id ? { ...x, ...p } : x)); emit(); return true; },
    async remove(id) { calls.remove.push(id); data = data.filter((x) => x.id !== id); emit(); },
    _sub: (f) => { subs.add(f); return () => subs.delete(f); },
  };
  return e;
}
// Componente-casca que re-renderiza quando a entidade muda
export function Host({ entity, children }) {
  const [, force] = useState(0);
  React.useEffect(() => entity._sub(() => force((x) => x + 1)), [entity]);
  return children();
}
