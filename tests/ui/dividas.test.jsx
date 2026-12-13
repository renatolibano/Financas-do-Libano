import React from "react";
import { render, act, fireEvent, cleanup } from "@testing-library/react";
import assert from "node:assert/strict";
import { load, field, btn, tick, test, done } from "ui-harness";
import { makeEntity } from "./mock.jsx";
const { default: FinDebts } = await load("src/finance/Dividas.jsx");
const calc = await load("src/finance/calc.js");
const T = calc.todayISO();
const mk = (debts, pays = []) => ({
  accounts: makeEntity([{ id: "A", name: "Conta A", kind: "bank", archived: false }]), debts: makeEntity(debts), debtPayments: makeEntity(pays),
  bank: { loans: [] }, hideValues: false,
});
const submit = async () => { await act(async () => { fireEvent.submit(document.body.querySelector("form")); await tick(20); }); };
const openMenu = (c, name, item) => { const card = Array.from(c.querySelectorAll(".reminderCard")).find((x) => x.textContent.includes(name)); fireEvent.click(card.querySelector(".reminderCardMenu")); fireEvent.click(btn(card, item)); };
const D = { id: "d1", name: "Empréstimo", total: 1000, paid: 0, next: "—", installment_value: 250, due_day: 10, interest_rate: 0, rate_period: "month" };

await test("cartões de dívida mostram restante, parcela e previsão de quitação", async () => {
  const fin = mk([D]); const { container } = render(<FinDebts tx={makeEntity([])} fin={fin} />);
  const t = container.textContent.replace(/\s/g, " ");
  assert.match(t, /1\.000,00/); assert.match(t, /Parcela R\$\s*250,00/); assert.match(t, /Quita ~/);
  cleanup();
});

await test("registrar pagamento: 1 movimentação + 1 histórico ligados; saldo e próxima parcela atualizados", async () => {
  const fin = mk([D]); const tx = makeEntity([]);
  const { container } = render(<FinDebts tx={tx} fin={fin} />);
  openMenu(container, "Empréstimo", "Registrar pagamento");
  const m = document.body.querySelector(".modal");
  assert.equal(field(m, "Valor pago").value, "250");
  fireEvent.change(field(m, "Pago com a conta"), { target: { value: "A" } });
  await submit();
  assert.equal(tx.calls.add.length, 1);
  const t = tx.calls.add[0];
  assert.equal(t.debt_id, "d1"); assert.equal(t.value, 250); assert.equal(t.type, "out"); assert.equal(t.kind, "normal"); assert.equal(t.cat, "Dívidas"); assert.equal(t.account_id, "A"); assert.equal(t.status, "paid");
  const p = fin.debtPayments.calls.add[0];
  assert.equal(p.transaction_id, t.id); assert.equal(p.amount, 250); assert.equal(p.balance_after, 750);
  const [id, patch] = fin.debts.calls.update[0];
  assert.equal(id, "d1"); assert.equal(patch.paid, 250); assert.equal(patch.current_balance, undefined, "sem saldo customizado, segue total − pago");
  assert.match(patch.next, /^10\/\d\d$/);
  cleanup();
});

await test("pagamento acima do saldo é recusado; saldo informado diferente é respeitado", async () => {
  const fin = mk([{ ...D, paid: 900 }]); const tx = makeEntity([]);
  const { container } = render(<FinDebts tx={tx} fin={fin} />);
  openMenu(container, "Empréstimo", "Registrar pagamento");
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor pago"), { target: { value: "150" } });
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /passa do saldo/);
  assert.equal(tx.calls.add.length, 0);
  fireEvent.change(field(m, "Valor pago"), { target: { value: "40" } });
  fireEvent.change(field(m, "Saldo devedor depois"), { target: { value: "70" } });
  await submit();
  assert.equal(fin.debts.calls.update[0][1].current_balance, 70);
  assert.equal(fin.debtPayments.calls.add[0].balance_after, 70);
  cleanup();
});

await test("criar dívida valida campos e grava taxa/parcelas/vencimento", async () => {
  const fin = mk([]); const { container } = render(<FinDebts tx={makeEntity([])} fin={fin} />);
  fireEvent.click(btn(container, "Nova dívida"));
  await submit();
  assert.match(document.body.querySelector(".finAlert").textContent, /nome/i);
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Nome"), { target: { value: "Financiamento" } });
  fireEvent.change(field(m, "Valor total a pagar"), { target: { value: "12000" } });
  fireEvent.change(field(m, "Taxa de juros"), { target: { value: "1.5" } });
  fireEvent.change(field(m, "Quantidade de parcelas"), { target: { value: "24" } });
  fireEvent.change(field(m, "Valor da parcela"), { target: { value: "600" } });
  fireEvent.change(field(m, "Dia do vencimento"), { target: { value: "15" } });
  await submit();
  const r = fin.debts.calls.add[0];
  assert.equal(r.total, 12000); assert.equal(r.interest_rate, 1.5); assert.equal(r.rate_period, "month"); assert.equal(r.installments_total, 24); assert.equal(r.installment_value, 600); assert.equal(r.due_day, 15); assert.equal(r.paid, 0);
  assert.match(r.next, /^15\/\d\d$/); assert.equal(r.current_balance, null);
  cleanup();
});

await test("excluir pagamento do histórico devolve o valor e remove a movimentação", async () => {
  const fin = mk([{ ...D, paid: 250, current_balance: 750 }], [{ id: "p1", debt_id: "d1", date: T, amount: 250, balance_after: 750, transaction_id: "tx1" }]);
  const tx = makeEntity([{ id: "tx1", desc: "Pagamento", value: 250, type: "out", date: T, debt_id: "d1" }]);
  const { container } = render(<FinDebts tx={tx} fin={fin} />);
  openMenu(container, "Empréstimo", "Detalhes e histórico");
  await act(async () => { fireEvent.click(document.body.querySelector('button[title="Excluir pagamento"]')); await tick(20); });
  assert.equal(fin.debts.calls.update[0][1].paid, 0); assert.equal(fin.debts.calls.update[0][1].current_balance, 1000);
  assert.deepEqual(fin.debtPayments.calls.remove, ["p1"]); assert.deepEqual(tx.calls.remove, ["tx1"]);
  cleanup();
});

await test("dívida importada do banco não oferece registrar pagamento; simulador de pagamento extra", async () => {
  const fin = mk([{ ...D, id: "d2", name: "Do Banco", source: "pluggy", pluggy_id: "x", interest_rate: 2, rate_period: "month" }]);
  const { container } = render(<FinDebts tx={makeEntity([])} fin={fin} />);
  const card = container.querySelector(".reminderCard"); fireEvent.click(card.querySelector(".reminderCardMenu"));
  assert.ok(!card.textContent.includes("Registrar pagamento"));
  fireEvent.click(btn(card, "Detalhes e histórico"));
  const m = document.body.querySelector(".modal");
  fireEvent.change(field(m, "Valor extra"), { target: { value: "100" } });
  assert.match(m.textContent, /Juros economizados/);
  cleanup();
});
done();
