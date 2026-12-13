import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Planejamento } = await load("src/finance/Planejamento.jsx");
const calc = await load("src/finance/calc.js");
const ym = calc.ymOf(calc.todayISO()), pm = calc.addMonthsYM(ym, -1);
const mk = (sc = []) => ({
  scenarios: makeEntity(sc), goals: { data: [{ id: "g1", name: "Casa", target: 300000 }] }, hideValues: false, cashTotal: 4000,
  investments: makeEntity([{ id: "i", current_value: 6000, active: true }]), bank: { accounts: [], details: [] }, debts: makeEntity([]), accounts: makeEntity([]), bal: { cardTotals: {} }, assets: makeEntity([]), liabilities: makeEntity([]),
});
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(10); }); };
const tx = () => { const t = makeEntity([{ id: "a", type: "in", value: 5000, date: pm + "-05", status: "paid", kind: "normal" }, { id: "b", type: "out", value: 3000, date: pm + "-10", status: "paid", kind: "normal" }]); t.loadMonth = () => {}; return t; };

await test("criar cenário com dados reais sugeridos e objetivo vindo de uma meta", async () => {
  const fin = mk(); const { container } = render(<Planejamento tx={tx()} fin={fin} />);
  fireEvent.click(btn(container, "Novo cenário"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome do cenário"), { target: { value: "Conservador" } });
  fireEvent.click(btn(m, "Preencher patrimônio"));
  assert.equal(field(m, "Patrimônio inicial").value, "10000", "caixa 4000 + investimentos 6000");
  assert.equal(field(m, "Renda mensal").value, "5000"); assert.equal(field(m, "Despesas mensais").value, "3000");
  fireEvent.change(field(m, "Aporte mensal"), { target: { value: "1000" } });
  fireEvent.change(field(m, "Rendimento hipotético"), { target: { value: "8" } });
  fireEvent.change(field(m, "Inflação estimada"), { target: { value: "4" } });
  fireEvent.change(m.querySelector("select"), { target: { value: "g1" } });
  await submit();
  const r = fin.scenarios.calls.add[0];
  assert.equal(r.name, "Conservador"); assert.equal(r.initial_wealth, 10000); assert.equal(r.annual_return, 8); assert.equal(r.goal_amount, 300000); assert.equal(r.monthly_contribution, 1000);
  cleanup();
});

await test("projeção: mostra 5 prazos, avisa que não é garantia e alerta quando o plano não fecha", async () => {
  const sc = [{ id: "s1", name: "A", initial_wealth: 10000, monthly_income: 3000, monthly_expense: 3500, monthly_contribution: 500, annual_return: 6, inflation: 4, goal_amount: 100000, goal_years: 10 }];
  const { container } = render(<Planejamento tx={tx()} fin={mk(sc)} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /Em 1 ano/); assert.match(t, /Em 30 anos/); assert.match(t, /não é garantia/);
  assert.match(t, /superam a renda em R\$\s*1\.000,00/);
  assert.match(t, /Aporte necessário em 10 ano/);
  const p = calc.projectScenario(sc[0]);
  assert.ok(t.includes(Math.round(p.table[2].nominal).toLocaleString("pt-BR").slice(0, 3)), "10 anos bate com o cálculo");
  cleanup();
});

await test("comparar cenários: duas projeções lado a lado; duplicar e excluir", async () => {
  const base = { initial_wealth: 1000, monthly_income: 0, monthly_expense: 0, annual_return: 5, inflation: 3 };
  const fin = mk([{ id: "s1", name: "Aporte 500", monthly_contribution: 500, ...base }, { id: "s2", name: "Aporte 1000", monthly_contribution: 1000, ...base }]);
  const { container } = render(<Planejamento tx={tx()} fin={fin} />);
  const boxes = container.querySelectorAll('.finChips input[type="checkbox"]');
  fireEvent.click(boxes[0]); fireEvent.click(boxes[1]);
  const th = Array.from(container.querySelectorAll("th")).map((x) => x.textContent);
  assert.ok(th.includes("Aporte 500") && th.includes("Aporte 1000"));
  await act(async () => { fireEvent.click(container.querySelector('button[title="Duplicar cenário"]')); await tick(10); });
  assert.equal(fin.scenarios.calls.add[0].name, "Aporte 500 (cópia)"); assert.equal(fin.scenarios.calls.add[0].id !== "s1", true);
  await act(async () => { fireEvent.click(container.querySelector('button[title="Excluir cenário"]')); await tick(10); });
  assert.equal(fin.scenarios.calls.remove.length, 1);
  cleanup();
});
done();
