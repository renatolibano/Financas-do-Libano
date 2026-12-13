import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity, Host } from "./mock.jsx";
const mod = await load("src/finance/Movimentacoes.jsx");
const TxExplorer = mod.default;

const acc = (id, name, kind = "bank") => ({ id, name, kind, initial_balance: 0, archived: false });
const mkFin = () => ({
  accounts: { data: [acc("A", "Conta A"), acc("B", "Carteira", "cash"), { ...acc("C", "Nubank", "credit_card"), closing_day: 10, due_day: 17 }] },
  debts: { data: [{ id: "d1", name: "Empréstimo", total: 1000, paid: 300, current_balance: 600 }], update: async (id, p) => { globalThis.__debtPatch = [id, p]; } },
  debtPayments: { data: [{ id: "p1", debt_id: "d1", transaction_id: "tdebt", amount: 100 }], remove: async (id) => { globalThis.__payRemoved = id; } },
});
const today = new Date(); const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const T = iso(today);
const rows = () => [
  { id: "t1", desc: "Salário", type: "in", value: 3000, date: T, cat: "Salário", status: "paid", kind: "normal", account_id: "A", created_at: "2026-01-01T10:00:00Z" },
  { id: "t2", desc: "Mercado", type: "out", value: 400, date: T, cat: "Mercado", status: "paid", kind: "normal", account_id: "A", created_at: "2026-01-01T09:00:00Z", tags: ["casa"] },
  { id: "t3", desc: "Transf. A>B", type: "out", value: 500, date: T, status: "paid", kind: "transfer", account_id: "A", account_to_id: "B", created_at: "2026-01-01T08:00:00Z" },
  { id: "t4", desc: "Conta de luz", type: "out", value: 120, date: T, cat: "Contas", status: "scheduled", kind: "normal", account_id: "A", created_at: "2026-01-01T07:00:00Z" },
  { id: "tdebt", desc: "Parcela empréstimo", type: "out", value: 100, date: T, cat: "Dívidas", status: "paid", kind: "normal", account_id: "A", debt_id: "d1", created_at: "2026-01-01T06:00:00Z" },
  { id: "tfat", desc: "Pagamento de fatura", type: "out", value: 50, date: T, status: "paid", kind: "card_payment", account_id: "A", card_id: "C", invoice_ref: "2026-12", created_at: "2026-01-01T05:00:00Z" },
];
const mount = (entity, fin = mkFin()) => render(<Host entity={entity}>{() => <TxExplorer entity={entity} fin={fin} session={null} details={[]} />}</Host>);
const submitForm = async (c) => { await act(async () => { fireEvent.submit(c.querySelector("form")); await tick(10); }); };

await test("extrato: totais não contam transferência, pagamento de fatura nem agendada", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  const txt = container.querySelector(".txSummary").textContent.replace(/\s/g, " ");
  // receitas 3000; despesas 400 + 100 (parcela empréstimo) = 500; resultado 2500
  assert.match(txt, /3\.000,00/); assert.match(txt, /500,00/); assert.match(txt, /2\.500,00/);
  assert.ok(container.textContent.includes("A confirmar"), "agendada com data de hoje aparece como a confirmar");
  cleanup();
});

await test("filtros: busca, tipo transferência e tag", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  fireEvent.change(container.querySelector(".txTools input"), { target: { value: "mercado" } });
  assert.equal(container.querySelectorAll(".transaction").length, 1);
  fireEvent.change(container.querySelector(".txTools input"), { target: { value: "" } });
  fireEvent.click(btn(container.querySelector(".txTools"), "Transf."));
  assert.equal(container.querySelectorAll(".transaction").length, 2, "transferência + pagamento de fatura");
  cleanup();
});

await test("nova despesa simples", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "Padaria" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "25.5" } });
  fireEvent.change(field(m, "Categoria"), { target: { value: "Alimentação" } });
  fireEvent.change(field(m, "Forma de pagamento"), { target: { value: "Pix" } });
  fireEvent.change(field(m, "Tags"), { target: { value: "#dia, rotina, dia" } });
  await submitForm(document.body);
  assert.equal(e.calls.add.length, 1);
  const r = e.calls.add[0];
  assert.equal(r.desc, "Padaria"); assert.equal(r.value, 25.5); assert.equal(r.type, "out"); assert.equal(r.kind, "normal");
  assert.equal(r.status, "paid"); assert.equal(r.account_id, "A"); assert.equal(r.card_id, null); assert.deepEqual(r.tags, ["dia", "rotina"]); assert.equal(r.splits, null);
  assert.equal(document.body.querySelector(".modal"), null, "fecha ao salvar");
  cleanup();
});

await test("validação: valor zero e descrição vazia", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  await submitForm(document.body);
  assert.match(document.body.querySelector(".finAlert").textContent, /valor maior que zero/);
  assert.equal(e.calls.add.length, 0);
  cleanup();
});

await test("parcelamento no conta: 3 parcelas 33,33/33,33/33,34, futuras agendadas", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "TV" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "100" } });
  fireEvent.change(field(m, "Parcelas"), { target: { value: "3" } });
  await submitForm(document.body);
  assert.equal(e.calls.addMany.length, 1);
  const l = e.calls.addMany[0];
  assert.deepEqual(l.map((x) => x.value), [33.33, 33.33, 33.34]);
  assert.deepEqual(l.map((x) => x.status), ["paid", "scheduled", "scheduled"]);
  assert.equal(new Set(l.map((x) => x.installment_group)).size, 1);
  assert.deepEqual(l.map((x) => x.desc), ["TV (1/3)", "TV (2/3)", "TV (3/3)"]);
  cleanup();
});

await test("compra no cartão de crédito: card_id, sem conta, parcelas por mês", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "Notebook" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "300" } });
  fireEvent.change(field(m, "Forma de pagamento"), { target: { value: "Crédito" } });
  fireEvent.change(field(m, "Cartão"), { target: { value: "C" } });
  fireEvent.change(field(m, "Parcelas"), { target: { value: "2" } });
  await submitForm(document.body);
  const l = e.calls.addMany[0];
  assert.equal(l.length, 2); assert.ok(l.every((x) => x.card_id === "C" && x.account_id === null && x.kind === "normal"));
  assert.deepEqual(l.map((x) => x.value), [150, 150]);
  assert.equal(l[0].status, "paid"); assert.equal(l[1].status, "scheduled");
  cleanup();
});

await test("crédito sem cartão escolhido é recusado", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "x" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "10" } });
  fireEvent.change(field(m, "Forma de pagamento"), { target: { value: "Crédito" } });
  fireEvent.change(field(m, "Cartão"), { target: { value: "" } });
  await submitForm(document.body);
  assert.match(document.body.querySelector(".finAlert").textContent, /cartão/i);
  assert.equal(e.calls.add.length + e.calls.addMany.length, 0);
  cleanup();
});

await test("transferência entre contas: 1 linha, kind transfer, sem categoria; mesma conta é recusada", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Transferência"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor"), { target: { value: "200" } });
  fireEvent.change(field(m, "Conta de origem"), { target: { value: "A" } });
  fireEvent.change(field(m, "Conta de destino"), { target: { value: "A" } });
  await submitForm(document.body);
  assert.match(document.body.querySelector(".finAlert").textContent, /duas contas diferentes/);
  fireEvent.change(field(m, "Conta de destino"), { target: { value: "B" } });
  await submitForm(document.body);
  const r = e.calls.add[0];
  assert.equal(r.kind, "transfer"); assert.equal(r.type, "out"); assert.equal(r.account_id, "A"); assert.equal(r.account_to_id, "B"); assert.equal(r.cat, null); assert.equal(r.value, 200);
  cleanup();
});

await test("transferência para fora das contas (aporte) e de fora para conta (resgate)", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Transferência"));
  let m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Tipo de transferência"), { target: { value: "out" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "50" } });
  fireEvent.change(field(m, "Conta de origem"), { target: { value: "A" } });
  await submitForm(document.body);
  assert.equal(e.calls.add[0].account_to_id, null); assert.equal(e.calls.add[0].type, "out");
  fireEvent.click(btn(container, "Transferência"));
  m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Tipo de transferência"), { target: { value: "in" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "70" } });
  fireEvent.change(field(m, "Conta que recebe"), { target: { value: "A" } });
  await submitForm(document.body);
  assert.equal(e.calls.add[1].type, "in"); assert.equal(e.calls.add[1].account_id, "A"); assert.equal(e.calls.add[1].account_to_id, null);
  cleanup();
});

await test("divisão em categorias: soma errada é recusada, soma certa salva splits e categoria principal", async () => {
  const e = makeEntity([]); const { container } = mount(e);
  fireEvent.click(btn(container, "Nova movimentação"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Descrição"), { target: { value: "Supermercado" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "100" } });
  fireEvent.click(m.querySelector(".notifToggleRow input"));
  const rowsEl = m.querySelectorAll(".finSplitRow");
  const set = (i, cat, v) => { fireEvent.change(rowsEl[i].querySelector('input[placeholder="Categoria"]'), { target: { value: cat } }); fireEvent.change(rowsEl[i].querySelector('input[type="number"]'), { target: { value: v } }); };
  set(0, "Alimentação", "60"); set(1, "Limpeza", "30");
  await submitForm(document.body);
  assert.match(document.body.querySelector(".finAlert").textContent, /soma da divisão/i);
  set(1, "Limpeza", "40");
  await submitForm(document.body);
  const r = e.calls.add[0];
  assert.equal(r.cat, "Alimentação"); assert.deepEqual(r.splits.map((s) => [s.cat, s.value]), [["Alimentação", 60], ["Limpeza", 40]]);
  cleanup();
});

await test("confirmar pagamento agendado: vira paga com valor ajustado", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  fireEvent.click(container.querySelector('button[title="Confirmar"]'));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor efetivo"), { target: { value: "130" } });
  await submitForm(document.body);
  const [id, p] = e.calls.update[0];
  assert.equal(id, "t4"); assert.equal(p.status, "paid"); assert.equal(p.value, 130);
  cleanup();
});

await test("editar: preenche o formulário e atualiza só o necessário", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  const rowEl = Array.from(container.querySelectorAll(".transaction")).find((r) => r.textContent.includes("Mercado"));
  fireEvent.click(rowEl.querySelector('button[title="Editar"]'));
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "Descrição").value, "Mercado");
  fireEvent.change(field(m, "Valor"), { target: { value: "450" } });
  await submitForm(document.body);
  const [id, p] = e.calls.update[0];
  assert.equal(id, "t2"); assert.equal(p.value, 450); assert.equal(p.desc, "Mercado");
  cleanup();
});

await test("duplicar: abre pré-preenchido, grava nova linha (sem id) com data de hoje", async () => {
  const e = makeEntity(rows()); const { container } = mount(e);
  const rowEl = Array.from(container.querySelectorAll(".transaction")).find((r) => r.textContent.includes("Mercado"));
  fireEvent.click(rowEl.querySelector('button[title="Duplicar"]'));
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "Descrição").value, "Mercado");
  await submitForm(document.body);
  assert.equal(e.calls.add.length, 1); assert.equal(e.calls.add[0].id, undefined); assert.equal(e.calls.update.length, 0);
  cleanup();
});

await test("excluir pagamento de dívida: devolve o valor ao saldo devedor e remove do histórico", async () => {
  const e = makeEntity(rows()); const fin = mkFin(); const { container } = mount(e, fin);
  const rowEl = Array.from(container.querySelectorAll(".transaction")).find((r) => r.textContent.includes("Parcela empréstimo"));
  await act(async () => { fireEvent.click(rowEl.querySelector('button[title="Excluir"]')); await tick(10); });
  assert.deepEqual(e.calls.remove, ["tdebt"]); assert.equal(globalThis.__payRemoved, "p1");
  assert.equal(globalThis.__debtPatch[0], "d1"); assert.equal(globalThis.__debtPatch[1].paid, 200); assert.equal(globalThis.__debtPatch[1].current_balance, 700);
  cleanup();
});

done();
