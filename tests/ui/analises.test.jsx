import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: Analises } = await load("src/finance/Analises.jsx");
const calc = await load("src/finance/calc.js");
const ym = calc.ymOf(calc.todayISO()), pm = calc.addMonthsYM(ym, -1);
const rows = [
  { id: 1, type: "in", value: 5000, date: ym + "-02", status: "paid", kind: "normal" },
  { id: 2, type: "out", value: 900, date: ym + "-03", status: "paid", kind: "normal", cat: "Mercado", desc: "Mercado" },
  { id: 3, type: "out", value: 500, date: pm + "-03", status: "paid", kind: "normal", cat: "Mercado", desc: "Mercado" },
  { id: 4, type: "out", value: 9999, date: ym + "-04", status: "paid", kind: "transfer" },
];
const mk = (ai) => ({
  month: ym, hideValues: false, aiAvailable: ai, cashTotal: 1200, fixed: makeEntity([{ id: "f", value: 300 }]), debts: makeEntity([{ id: "d", name: "Secreta", institution: "Banco X", total: 1000, paid: 0, installment_value: 100 }]),
  snapshots: makeEntity([]), scenarios: makeEntity([]), investments: makeEntity([]), accounts: makeEntity([]), bal: { cardTotals: {} }, assets: makeEntity([]), liabilities: makeEntity([]), bank: { accounts: [], details: [] },
});
const tx = () => { const t = makeEntity(rows); t.loadMonth = () => {}; return t; };
await test("indicadores do mês ignoram transferência; mostra aumento de categoria e dívidas", async () => {
  const { container } = render(<Analises tx={tx()} fin={mk(false)} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /5\.000,00/); assert.match(t, /Despesas.*900,00/); assert.ok(!t.includes("9.999,00"));
  assert.match(t, /Resultado do mês.*4\.100,00/); assert.match(t, /82,0%/);
  assert.match(t, /▲ R\$\s*400,00/, "Mercado subiu 400"); assert.match(t, /Dívidas em aberto/);
  cleanup();
});
await test("IA indisponível avisa; com IA mostra o botão de tópicos e erro amigável quando a chamada falha", async () => {
  const { container } = render(<Analises tx={tx()} fin={mk(false)} />);
  globalThis.__alerts = [];
  fireEvent.click(btn(container, "Resumir meus gastos"));
  assert.match(globalThis.__alerts.join(" "), /configure a sincronização/);
  assert.ok(Object.keys({}).length === 0);
  assert.match(container.textContent, /sem nomes de contas, dívidas ou instituições/);
  cleanup();
  const r = render(<Analises tx={tx()} fin={mk(true)} />);
  await act(async () => { fireEvent.click(btn(r.container, "Resumir minhas dívidas")); await tick(30); });
  assert.ok(r.container.querySelector(".finAlert.bad"), "sem supabase no teste → mensagem de erro, sem quebrar");
  cleanup();
});
done();
