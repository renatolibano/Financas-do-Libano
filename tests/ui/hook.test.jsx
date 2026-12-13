import React from "react";
import { renderHook, act, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { test, done, tick } from "ui-harness";
import { useTransactions } from "../../src/lib/useTransactions.js";
import { supabase, __db, __log, __reset } from "./fake-supabase.js";

const session = { user: { id: "U1" } };
const ym = (d) => d.slice(0, 7);
const wait = (ms = 30) => act(async () => { await tick(ms); });

await test("nuvem: adicionar parcela em mês NÃO carregado não marca o mês como completo", async () => {
  __reset([{ id: "old1", user_id: "U1", desc: "Antiga", value: 1, type: "out", date: "2027-02-03", created_at: "2026-01-01T00:00:00Z" }]);
  const { result } = renderHook(() => useTransactions(session, []));
  await wait();
  // insere uma linha em 2027-02 sem ter carregado esse mês
  await act(async () => { await result.current.addMany([{ desc: "Parcela", value: 10, type: "out", date: "2027-02-10", kind: "normal" }]); });
  assert.equal(__db.transactions.length, 2);
  assert.ok(!result.current.loadedMonths.has("2027-02"), "mês continua não carregado");
  const before = __log.filter((l) => l === "select:transactions").length;
  await act(async () => { await result.current.loadMonth("2027-02"); });
  assert.equal(__log.filter((l) => l === "select:transactions").length, before + 1, "carregar o mês ainda consulta o servidor");
  const rows = result.current.data.filter((r) => ym(r.date) === "2027-02");
  assert.equal(rows.length, 2, "agora mostra a antiga e a nova");
  cleanup();
});

await test("nuvem: update muda mês da linha, sobe balanceVersion e envia o patch ao servidor", async () => {
  __reset([{ id: "a", user_id: "U1", desc: "X", value: 5, type: "out", date: "2026-12-05", status: "scheduled", created_at: "2026-01-01T00:00:00Z" }]);
  const { result } = renderHook(() => useTransactions(session, []));
  await act(async () => { await result.current.loadMonth("2026-12"); });
  assert.equal(result.current.data.length, 1);
  const v0 = result.current.balanceVersion;
  let ok;
  await act(async () => { ok = await result.current.update("a", { status: "paid", date: "2027-01-02", value: 7 }); });
  assert.equal(ok, true); assert.equal(__db.transactions[0].status, "paid"); assert.equal(__db.transactions[0].value, 7);
  assert.ok(result.current.balanceVersion > v0);
  assert.equal(result.current.data.find((r) => r.id === "a").date, "2027-01-02");
  cleanup();
});

await test("nuvem: remove tira da lista e do servidor; update de id inexistente avisa", async () => {
  __reset([{ id: "a", user_id: "U1", desc: "X", value: 5, type: "out", date: "2026-12-05", created_at: "2026-01-01T00:00:00Z" }]);
  const { result } = renderHook(() => useTransactions(session, []));
  await act(async () => { await result.current.loadMonth("2026-12"); });
  globalThis.__alerts = [];
  let ok; await act(async () => { ok = await result.current.update("zzz", { value: 1 }); });
  assert.equal(ok, false); assert.match(globalThis.__alerts.join(" "), /não foi encontrada/);
  await act(async () => { await result.current.remove("a"); });
  assert.equal(__db.transactions.length, 0); assert.equal(result.current.data.length, 0);
  cleanup();
});

await test("offline: update e addMany entram na fila e aparecem na tela na hora", async () => {
  __reset([{ id: "a", user_id: "U1", desc: "X", value: 5, type: "out", date: "2026-12-05", created_at: "2026-01-01T00:00:00Z" }]);
  const { result } = renderHook(() => useTransactions(session, []));
  await act(async () => { await result.current.loadMonth("2026-12"); });
  Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });
  await act(async () => { await result.current.update("a", { value: 99 }); await result.current.addMany([{ desc: "Off", value: 3, type: "out", date: "2026-12-06" }]); });
  assert.equal(__db.transactions[0].value, 5, "servidor ainda não recebeu");
  assert.equal(result.current.data.find((r) => r.id === "a").value, 99);
  assert.equal(result.current.data.length, 2);
  const q = JSON.parse(localStorage.getItem("libano:outbox:U1") || "[]");
  assert.deepEqual(q.map((o) => o.kind), ["update", "insert"], "mesma ordem em que foram feitas");
  Object.defineProperty(globalThis.navigator, "onLine", { value: true, configurable: true });
  const { flushOutbox } = await import("../../src/lib/offlineQueue.js");
  let sent; await act(async () => { sent = await flushOutbox("U1"); });
  assert.equal(sent, 2); assert.equal(__db.transactions.find((r) => r.id === "a").value, 99); assert.equal(__db.transactions.length, 2);
  cleanup();
});
done();
