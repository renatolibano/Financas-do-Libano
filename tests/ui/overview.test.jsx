import React from "react";
import { render, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Overview } = await load("src/finance/Overview.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO(), D = (n) => calc.addDays(T, n);
const go = [];
const fin = {
  hideValues: false, cashTotal: 3000, setPage: (p) => go.push(p), fixed: makeEntity([]), recurring: makeEntity([{ id: "r", name: "Salário", value: 4000, type: "in", day: Number(D(4).slice(8)), frequency: "monthly" }]),
  accounts: makeEntity([{ id: "A", kind: "bank", name: "A" }]), debts: makeEntity([{ id: "d", name: "x", total: 1000, paid: 200, installment_value: 100, due_day: Number(D(6).slice(8)) }]), debtPayments: makeEntity([]),
  investments: makeEntity([{ id: "i", current_value: 700, active: true }]), assets: makeEntity([]), liabilities: makeEntity([]), snapshots: makeEntity([{ id: "s", month: calc.addMonthsYM(calc.ymOf(T), -1), assets: 1000, liabilities: 500, net: 500 }]),
  bank: { accounts: [], details: [], bills: [], loans: [] }, bal: { cardTotals: {} },
};
const tx = makeEntity([{ id: "a", desc: "Aluguel", type: "out", value: 1200, date: D(3), status: "scheduled", kind: "normal" }]);
await test("painel mostra indicadores reais, próximos pagamentos/receitas e navega ao clicar", async () => {
  const { container } = render(<Overview tx={tx} fin={fin} income={5000} expense={1800} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /Saldo total das contas.*3\.000,00/); assert.match(t, /Receitas do mês.*5\.000,00/); assert.match(t, /Despesas do mês.*1\.800,00/);
  assert.match(t, /Resultado mensal.*3\.200,00/); assert.match(t, /Total de dívidas.*800,00/); assert.match(t, /Total investido.*700,00/);
  assert.match(t, /Patrimônio líquido.*2\.900,00/, "3000 + 700 − 800");
  assert.match(t, /Aluguel/); assert.match(t, /Salário/); assert.match(t, /Parcela · x/);
  fin.setPage("x"); go.length = 0;
  const stat = Array.from(container.querySelectorAll(".finStat")).find((x) => x.textContent.includes("Total de dívidas"));
  fireEvent.click(stat); assert.deepEqual(go, ["Dívidas"]);
  cleanup();
});
done();
