import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Fluxo } = await load("src/finance/FluxoCaixa.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO(), D = (n) => calc.addDays(T, n);
const mk = (o = {}) => ({
  fixed: makeEntity(o.fixed || []), recurring: makeEntity(o.rec || []), accounts: makeEntity([]), debts: makeEntity(o.debts || []), debtPayments: makeEntity([]),
  bank: { bills: o.bills || [], loans: [] }, cashTotal: o.cash ?? 1000, hideValues: false,
});
await test("previsão: alerta de saldo negativo com data, totais por janela e lista com saldo depois", async () => {
  const tx = makeEntity([
    { id: "a", desc: "Aluguel", type: "out", value: 1500, date: D(5), status: "scheduled", kind: "normal" },
    { id: "b", desc: "Freela", type: "in", value: 400, date: D(10), status: "pending", kind: "normal" },
    { id: "c", desc: "Compra paga", type: "out", value: 999, date: D(2), status: "paid", kind: "normal" },
  ]);
  const { container } = render(<Fluxo tx={tx} fin={mk()} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /negativo a partir de/); assert.match(t, /Aluguel/); assert.match(t, /Freela/); assert.ok(!t.includes("Compra paga"));
  assert.match(t, /1\.500,00/, "saída prevista do aluguel"); assert.match(t, /Menor saldo no período/);
  cleanup();
});
await test("sem pendências: tudo cobre; recorrentes e dívidas entram uma vez; 90 dias troca a janela", async () => {
  const fin = mk({ rec: [{ id: "r1", name: "Salário", value: 3000, day: Number(D(3).slice(8)), type: "in", frequency: "monthly" }], debts: [{ id: "d1", name: "Emp", total: 600, paid: 0, installment_value: 200, due_day: Number(D(6).slice(8)) }], bills: [{ due_date: D(8), total_amount: 150 }, { due_date: D(-8), total_amount: 777 }] });
  const { container } = render(<Fluxo tx={makeEntity([])} fin={fin} />);
  let t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /Salário/); assert.match(t, /Parcela · Emp/); assert.match(t, /Fatura do cartão \(banco\)/); assert.ok(!t.includes("777,00"));
  assert.match(t, /receitas previstas cobrem/);
  const before = container.querySelectorAll(".finList > div").length;
  fireEvent.click(btn(container, "90 dias"));
  assert.ok(container.querySelectorAll(".finList > div").length >= before, "90 dias mostra pelo menos tantos itens quanto 30");
  assert.match(container.textContent, /Saldo em 90 dias/);
  cleanup();
});
done();
