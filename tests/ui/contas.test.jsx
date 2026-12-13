import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity, Host } from "./mock.jsx";
const { default: Contas } = await load("src/finance/Contas.jsx");
const { default: FinCards } = await load("src/finance/Cartoes.jsx");
const calc = await load("src/finance/calc.js");

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const T = calc.todayISO(); const old = calc.addMonths(T, -2);
const A = { id: "A", name: "Conta A", kind: "bank", initial_balance: 1000, archived: false };
const B = { id: "B", name: "Carteira", kind: "cash", initial_balance: 100, archived: true };
const C = { id: "C", name: "Nubank", kind: "credit_card", credit_limit: 5000, closing_day: 28, due_day: 5, archived: false, pay_account_id: "A" };
const txRows = [
  { id: "p1", desc: "Compra antiga", type: "out", value: 200, date: old, status: "paid", kind: "normal", card_id: "C", cat: "Lazer" },
  { id: "p2", desc: "Compra hoje", type: "out", value: 80, date: T, status: "paid", kind: "normal", card_id: "C", cat: "Mercado" },
  { id: "s1", desc: "Salário", type: "in", value: 500, date: T, status: "paid", kind: "normal", account_id: "A" },
];
const mkFin = (extra = {}) => ({
  accounts: makeEntity([A, B, C]), debts: { data: [] }, debtPayments: { data: [] },
  bal: { ok: true, byAccount: { A: 1500, B: 100 }, unassigned: 300, cardTotals: { C: { purchases: 280, payments: 0 } }, total: 1600 },
  bank: { accounts: [], bills: [], details: [], loans: [] }, hideValues: false, effectiveBalance: 1900, ...extra,
});
const mount = (ui, ents) => render(<Host entity={ents[0]}>{() => ui}</Host>);
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(10); }); };

await test("Contas: lista contas, saldo por conta e movimentações sem conta", async () => {
  const fin = mkFin(); const tx = makeEntity(txRows);
  const { container } = render(<Contas tx={tx} fin={fin} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /Conta A/); assert.match(t, /1\.500,00/); assert.match(t, /Movimentações sem conta/); assert.match(t, /300,00/);
  assert.match(t, /1\.900,00/, "saldo total do contexto");
  assert.ok(!container.textContent.includes("Carteira") || container.textContent.includes("arquivadas"), "arquivada fica oculta");
  cleanup();
});

await test("Contas: criar conta grava campos certos; nome vazio é recusado", async () => {
  const fin = mkFin(); const tx = makeEntity([]);
  const { container } = mount(<Contas tx={tx} fin={fin} />, [fin.accounts]);
  fireEvent.click(btn(container, "+ Nova conta"));
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /nome/i);
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "Poupança" } });
  fireEvent.change(field(m, "Tipo"), { target: { value: "reserve" } });
  fireEvent.change(field(m, "Saldo inicial"), { target: { value: "250.75" } });
  await submit();
  const r = fin.accounts.calls.add[0];
  assert.equal(r.name, "Poupança"); assert.equal(r.kind, "reserve"); assert.equal(r.initial_balance, 250.75);
  cleanup();
});

await test("Contas: não exclui conta que tem movimentações (manda arquivar)", async () => {
  const fin = mkFin(); const tx = makeEntity([{ id: "x", desc: "y", type: "out", value: 1, date: T, account_id: "B" }]);
  const { container } = mount(<Contas tx={tx} fin={fin} />, [fin.accounts]);
  fireEvent.click(btn(container, "Mostrar arquivadas"));
  globalThis.__alerts = [];
  await act(async () => { fireEvent.click(container.querySelector('button[title="Excluir"]')); await tick(20); });
  assert.match(globalThis.__alerts.join(" "), /arquive a conta/i);
  assert.equal(fin.accounts.calls.remove.length, 0);
  cleanup();
});

await test("Cartões: fatura aberta, vencida, limite usado e disponível", async () => {
  const fin = mkFin(); const tx = makeEntity(txRows);
  const { container } = render(<FinCards tx={tx} fin={fin} session={null} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /Nubank/); assert.match(t, /Vencida/); assert.match(t, /Aberta/);
  assert.match(t, /280,00/, "em uso"); assert.match(t, /4\.720,00/, "disponível 5000-280");
  assert.match(t, /Compras ainda não pagas/);
  cleanup();
});

await test("Pagar fatura: cria card_payment ligado à fatura, sem virar despesa; recusa valor acima do devido", async () => {
  const fin = mkFin(); const tx = makeEntity(txRows);
  const { container } = render(<FinCards tx={tx} fin={fin} session={null} />);
  fireEvent.click(btn(container, "Pagar fatura"));
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "Valor pago").value, "200", "sugere o saldo da fatura mais antiga");
  fireEvent.change(field(m, "Valor pago"), { target: { value: "250" } });
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /passa do que falta/);
  assert.equal(tx.calls.add.length, 0);
  fireEvent.change(field(m, "Valor pago"), { target: { value: "120" } });
  await submit();
  const r = tx.calls.add[0];
  assert.equal(r.kind, "card_payment"); assert.equal(r.type, "out"); assert.equal(r.value, 120); assert.equal(r.card_id, "C");
  assert.equal(r.account_id, "A", "usa a conta padrão do cartão"); assert.equal(r.invoice_ref, calc.invoiceKeyOf(old, 28, 5)); assert.equal(r.cat, null);
  cleanup();
});

await test("Nova compra no cartão abre o formulário já com cartão e crédito", async () => {
  const fin = mkFin(); const tx = makeEntity(txRows);
  const { container } = render(<FinCards tx={tx} fin={fin} session={null} />);
  fireEvent.click(btn(container, "Nova compra"));
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "Forma de pagamento").value, "Crédito"); assert.equal(field(m, "Cartão").value, "C");
  fireEvent.change(field(m, "Descrição"), { target: { value: "Cinema" } });
  fireEvent.change(field(m, "Valor"), { target: { value: "60" } });
  await submit();
  const r = tx.calls.add[0];
  assert.equal(r.card_id, "C"); assert.equal(r.account_id, null); assert.equal(r.kind, "normal");
  cleanup();
});

await test("Cartão: criar exige fechamento e vencimento válidos", async () => {
  const fin = mkFin(); const tx = makeEntity([]);
  const { container } = mount(<FinCards tx={tx} fin={fin} session={null} />, [fin.accounts]);
  fireEvent.click(btn(container, "+ Novo cartão"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "Inter" } });
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /fechamento/);
  fireEvent.change(field(m, "Dia de fechamento"), { target: { value: "20" } });
  fireEvent.change(field(m, "Dia de vencimento"), { target: { value: "27" } });
  fireEvent.change(field(m, "Limite total"), { target: { value: "3000" } });
  await submit();
  const r = fin.accounts.calls.add[0];
  assert.equal(r.kind, "credit_card"); assert.equal(r.closing_day, 20); assert.equal(r.due_day, 27); assert.equal(r.credit_limit, 3000);
  cleanup();
});
done();
