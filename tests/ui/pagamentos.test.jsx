import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { FinFixed, FinRecurring } = await load("src/finance/Pagamentos.jsx");
const { TxFormModal } = await load("src/finance/Movimentacoes.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO();
const mkFin = (o = {}) => ({
  accounts: makeEntity([{ id: "A", name: "Conta A", kind: "bank", archived: false }]), debts: makeEntity([]), debtPayments: makeEntity([]),
  fixed: Object.assign(makeEntity(o.fixed || []), { loading: false }), recurring: Object.assign(makeEntity(o.rec || []), { loading: false }), hideValues: false,
});
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(20); }); };
const settle = () => act(async () => { await tick(30); });

await test("abrir Pagamentos Fixos gera as agendadas do mês sem duplicar ao reabrir", async () => {
  const fin = mkFin({ fixed: [{ id: "f1", name: "Internet", value: 100, day: 28, created_at: "2020-01-01" }, { id: "f2", name: "Pausado", value: 50, day: 28, active: false }] });
  const tx = makeEntity([]); tx.refresh = () => {};
  const { unmount } = render(<FinFixed tx={tx} fin={fin} session={null} />); await settle();
  const gen = tx.data.filter((r) => r.recurrence_key);
  // fixo legado sem início: só do dia de hoje em diante → no máx. 2 ocorrências nos próximos 45 dias; pausado não gera
  assert.ok(gen.length >= 1 && gen.every((r) => r.recurrence_key.startsWith("fixed:f1:") && r.status === "scheduled" && r.type === "out" && r.value === 100), JSON.stringify(gen.map(g => g.recurrence_key)));
  const n = gen.length; unmount();
  render(<FinFixed tx={tx} fin={fin} session={null} />); await settle();
  assert.equal(tx.data.filter((r) => r.recurrence_key).length, n, "reabrir não duplica");
  cleanup();
});

await test("cadastrar recorrente (salário mensal, receita): salva e gera agendadas com tipo certo", async () => {
  const fin = mkFin(); const tx = makeEntity([]); tx.refresh = () => {};
  const { container } = render(<FinRecurring tx={tx} fin={fin} session={null} />); await settle();
  fireEvent.click(btn(container.querySelectorAll(".panel")[1], "Novo"));
  const m = document.body.querySelector(".modal");
  fireEvent.click(btn(m, "Receita"));
  fireEvent.change(field(m, "Nome"), { target: { value: "Salário" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "5000" } });
  fireEvent.change(field(m, "Dia do mês"), { target: { value: "5" } });
  fireEvent.change(field(m, "Frequência"), { target: { value: "monthly" } });
  await submit(); await settle();
  const it = fin.recurring.calls.add[0];
  assert.equal(it.type, "in"); assert.equal(it.frequency, "monthly"); assert.equal(it.day, 5); assert.equal(it.value, 5000);
  const gen = tx.data.filter((r) => r.recurrence_key);
  assert.ok(gen.length >= 1 && gen.every((r) => r.type === "in" && r.status === "scheduled" && r.recurrence_key.startsWith("recurring:" + it.id)));
  cleanup();
});

await test("agenda: confirmar paga com valor ajustado; pular uma ocorrência gerada a dispensa para sempre", async () => {
  const item = { id: "r1", name: "Academia", value: 90, day: Number(calc.addDays(T, 3).slice(8)), type: "out", frequency: "monthly", start_date: calc.addMonths(T, -1) };
  const fin = mkFin({ rec: [item] });
  const key = "recurring:r1:" + calc.addDays(T, 3);
  const tx = makeEntity([{ id: "g1", desc: "Academia", value: 90, type: "out", date: calc.addDays(T, 3), status: "scheduled", kind: "normal", recurrence_key: key, cat: "Saúde", created_at: "2026-01-01" }]); tx.refresh = () => {};
  const { container } = render(<FinRecurring tx={tx} fin={fin} session={null} />); await settle();
  fireEvent.click(container.querySelector('button[title="Confirmar pagamento"]'));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor efetivo"), { target: { value: "95" } });
  await submit();
  assert.equal(tx.calls.update[0][1].status, "paid"); assert.equal(tx.calls.update[0][1].value, 95);
  cleanup();
  // pular
  const tx2 = makeEntity([{ id: "g2", desc: "Academia", value: 90, type: "out", date: calc.addDays(T, 3), status: "scheduled", kind: "normal", recurrence_key: key, created_at: "2026-01-01" }]); tx2.refresh = () => {};
  const fin2 = mkFin({ rec: [item] });
  const r2 = render(<FinRecurring tx={tx2} fin={fin2} session={null} />); await settle();
  await act(async () => { fireEvent.click(r2.container.querySelector('button[title="Pular desta vez"]')); await tick(20); });
  assert.deepEqual(tx2.calls.remove, ["g2"]);
  assert.deepEqual(fin2.recurring.calls.update[0][1].skipped_keys, [key]);
  cleanup();
});

await test("formulário de movimentação com 'Repetir' cria o recorrente, grava a de hoje com a chave e não a duplica", async () => {
  const fin = mkFin(); const tx = makeEntity([]); tx.refresh = () => {};
  render(<TxFormModal entity={tx} fin={fin} session={null} categories={[]} onClose={() => {}} />);
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "Aluguel" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "1200" } });
  fireEvent.change(field(m, "Repetir"), { target: { value: "monthly" } });
  await submit(); await settle();
  const rec = fin.recurring.calls.add[0];
  assert.equal(rec.frequency, "monthly"); assert.equal(rec.start_date, T);
  const keyToday = `recurring:${rec.id}:${T}`;
  assert.equal(tx.data.filter((r) => r.recurrence_key === keyToday).length, 1, "a de hoje existe uma única vez");
  const keys = tx.data.map((r) => r.recurrence_key).filter(Boolean);
  assert.equal(new Set(keys).size, keys.length, "sem chaves repetidas");
  assert.ok(keys.length >= 1);
  cleanup();
});
done();
