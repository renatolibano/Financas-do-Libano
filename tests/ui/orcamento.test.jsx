import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: FinBudget } = await load("src/finance/Orcamento.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO(), ym = calc.ymOf(T), pym = calc.addMonthsYM(ym, -1);
const rows = [
  { id: "1", type: "out", value: 400, cat: "Mercado", date: ym + "-02", status: "paid", kind: "normal" },
  { id: "2", type: "out", value: 150, cat: "Lazer", date: ym + "-03", status: "paid", kind: "normal", splits: [{ cat: "Lazer", value: 100 }, { cat: "Mercado", value: 50 }] },
  { id: "3", type: "out", value: 999, cat: "Mercado", date: ym + "-04", status: "paid", kind: "transfer" },
  { id: "4", type: "out", value: 80, cat: "Mercado", date: ym + "-05", status: "scheduled", kind: "normal" },
  { id: "5", type: "out", value: 300, cat: "Mercado", date: pym + "-10", status: "paid", kind: "normal" },
  { id: "6", type: "out", value: 60, cat: "Outros", date: ym + "-06", status: "paid", kind: "normal" },
];
const mk = (b) => { const tx = makeEntity(rows); const loaded = []; tx.loadMonth = (m) => loaded.push(m); return { tx, loaded, fin: { budgets: makeEntity(b), month: ym, hideValues: false } }; };
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(10); }); };

await test("planejado × real: usa divisão de categorias e ignora transferência/agendada; alerta de estouro/perto", async () => {
  const { tx, fin, loaded } = mk([{ id: "b1", cat: "Mercado", limit_value: 450 }, { id: "b2", cat: "Lazer", limit_value: 90 }]);
  const { container } = render(<FinBudget tx={tx} fin={fin} />);
  const t = container.textContent.replace(/\s/g, " ");
  // Mercado: 400 + 50 (split) = 450 (100% → aviso amarelo); Lazer: 100 de 90 → estourou 10
  assert.match(t, /450,00 \/ R\$\s*450,00/); assert.match(t, /100,00 \/ R\$\s*90,00/); assert.match(t, /Lazer estourou R\$\s*10,00/); assert.match(t, /Mercado está em 100%/);
  assert.match(t, /Mês anterior R\$\s*300,00/);
  assert.ok(loaded.includes(ym) && loaded.includes(pym), "carrega só o mês e o anterior");
  assert.match(t, /Gastos sem limite definido/); assert.match(t, /Outros/);
  cleanup();
});

await test("limites: adicionar, impedir duplicado, editar e remover", async () => {
  const { tx, fin } = mk([{ id: "b1", cat: "Mercado", limit_value: 450 }]);
  const { container } = render(<FinBudget tx={tx} fin={fin} />);
  const inputs = container.querySelectorAll(".inlineAdd input");
  fireEvent.change(inputs[0], { target: { value: "Transporte" } }); fireEvent.change(inputs[1], { target: { value: "200" } });
  await act(async () => { fireEvent.click(container.querySelector('button[aria-label="Adicionar limite"]')); await tick(10); });
  assert.deepEqual(fin.budgets.calls.add[0], { cat: "Transporte", limit_value: 200 });
  fireEvent.change(inputs[0], { target: { value: "mercado" } }); fireEvent.change(inputs[1], { target: { value: "10" } });
  globalThis.__alerts = [];
  await act(async () => { fireEvent.click(container.querySelector('button[aria-label="Adicionar limite"]')); await tick(10); });
  assert.match(globalThis.__alerts.join(" "), /Já existe limite/); assert.equal(fin.budgets.calls.add.length, 1);
  const card = () => Array.from(container.querySelectorAll('.budgetCard')).find((c) => c.textContent.includes('Mercado'));
  fireEvent.click(card().querySelector('button[aria-label="Editar limite"]'));
  fireEvent.change(field(document.body.querySelector(".modal"), "Limite mensal"), { target: { value: "700" } });
  await submit();
  assert.deepEqual(fin.budgets.calls.update[0], ["b1", { limit_value: 700 }]);
  await act(async () => { fireEvent.click(card().querySelector('button[aria-label="Remover limite"]')); await tick(10); });
  assert.deepEqual(fin.budgets.calls.remove, ["b1"]);
  cleanup();
});

await test("comparar meses: carrega 6 meses, mostra o que aumentou e a matriz por categoria", async () => {
  const { tx, fin, loaded } = mk([]);
  const { container } = render(<FinBudget tx={tx} fin={fin} />);
  fireEvent.click(btn(container, "Comparar meses"));
  assert.equal(new Set(loaded).size, 6);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /O que mudou vs\./); assert.match(t, /Categorias mês a mês/); assert.match(t, /Mercado/);
  cleanup();
});
done();
