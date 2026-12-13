import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Patrimonio } = await load("src/finance/Patrimonio.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO(), cur = calc.ymOf(T);
const mk = (o = {}) => {
  const snapshots = Object.assign(makeEntity(o.snaps || []), { cloud: false, loading: false, refresh: async () => {} });
  return {
    accounts: makeEntity([{ id: "C", name: "Cartão", kind: "credit_card" }]), investments: makeEntity([{ id: "i1", current_value: 5000, active: true }]),
    debts: makeEntity([{ id: "d1", name: "Emp", total: 3000, paid: 1000 }]), assets: makeEntity(o.assets || []), liabilities: makeEntity(o.liab || []), snapshots,
    bank: { accounts: [], details: [] }, bal: { cardTotals: { C: { purchases: 700, payments: 200 } } }, cashTotal: 2500, hideValues: false,
  };
};
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(20); }); };

await test("patrimônio = contas + investimentos + bens − dívidas − cartão − obrigações, e grava a fotografia do mês", async () => {
  const fin = mk({ assets: [{ id: "a1", name: "Carro", kind: "veiculo", value: 30000 }], liab: [{ id: "l1", name: "Financ.", kind: "financiamento", value: 10000 }] });
  const { container } = render(<Patrimonio session={null} fin={fin} />);
  await act(async () => { await tick(20); });
  // ativos 2500+5000+30000 = 37500 ; passivos 2000 (dívida) + 500 (cartão) + 10000 = 12500 ; líquido 25000
  const stats = container.querySelector(".stats").textContent.replace(/\s/g, " ");
  assert.match(stats, /37\.500,00/); assert.match(stats, /12\.500,00/); assert.match(stats, /25\.000,00/);
  const s = fin.snapshots.calls.add[0];
  assert.equal(s.month, cur); assert.equal(s.assets, 37500); assert.equal(s.liabilities, 12500); assert.equal(s.net, 25000);
  assert.equal(fin.snapshots.calls.add.length, 1, "uma única gravação");
  cleanup();
});

await test("já existe a fotografia atual igual: não grava de novo; mudou: atualiza", async () => {
  const fin = mk({ snaps: [{ id: "s1", month: cur, assets: 7500, liabilities: 2500, net: 5000 }] });
  render(<Patrimonio session={null} fin={fin} />); await act(async () => { await tick(20); });
  assert.equal(fin.snapshots.calls.add.length + fin.snapshots.calls.update.length, 0);
  cleanup();
  const fin2 = mk({ snaps: [{ id: "s1", month: cur, assets: 1, liabilities: 1, net: 0 }] });
  render(<Patrimonio session={null} fin={fin2} />); await act(async () => { await tick(20); });
  assert.equal(fin2.snapshots.calls.update[0][0], "s1"); assert.equal(fin2.snapshots.calls.update[0][1].net, 5000);
  cleanup();
});

await test("cadastrar bem e obrigação; mês anterior manual", async () => {
  const fin = mk(); const { container } = render(<Patrimonio session={null} fin={fin} />); await act(async () => { await tick(20); });
  fireEvent.click(btn(container, "Bem / ativo"));
  let m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "Apartamento" } });
  fireEvent.change(field(m, "Valor atual estimado"), { target: { value: "250000" } });
  await submit();
  assert.equal(fin.assets.calls.add[0].kind, "imovel"); assert.equal(fin.assets.calls.add[0].value, 250000);
  fireEvent.click(btn(container, "Obrigação"));
  m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "Financiamento" } });
  fireEvent.change(field(m, "Valor devido"), { target: { value: "100000" } });
  await submit();
  assert.equal(fin.liabilities.calls.add[0].value, 100000);
  fireEvent.click(btn(container, "+ Mês anterior"));
  m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Mês"), { target: { value: "2026-01" } });
  fireEvent.change(field(m, "Total de ativos"), { target: { value: "1000" } });
  fireEvent.change(field(m, "Total de passivos"), { target: { value: "400" } });
  await submit();
  const added = fin.snapshots.calls.add.find((x) => x.month === "2026-01");
  assert.equal(added.net, 600);
  cleanup();
});
done();
