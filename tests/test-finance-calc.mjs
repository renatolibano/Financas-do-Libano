import assert from "node:assert/strict";
import * as C from "../src/finance/calc.js";
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const close = (a, b, m) => assert.ok(Math.abs(a - b) < 0.005, `${m || ""} esperado ${b}, veio ${a}`);

t("datas: addMonths mantém dia âncora e limita ao fim do mês", () => {
  assert.equal(C.addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(C.addMonths("2026-01-31", 2, 31), "2026-03-31");
  assert.equal(C.addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(C.addMonths("2026-12-15", 1), "2027-01-15");
  assert.equal(C.addMonths("2026-01-15", -2), "2025-11-15");
  assert.equal(C.addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(C.diffDays("2026-12-01", "2026-12-31"), 30);
  assert.equal(C.addMonthsYM("2026-11", 3), "2027-02");
});

t("parcelas: centavos exatos, datas e status", () => {
  assert.deepEqual(C.splitAmount(100, 3), [33.33, 33.33, 33.34]);
  assert.equal(C.r2(C.splitAmount(1000.01, 7).reduce((a, b) => a + b, 0)), 1000.01);
  const rows = C.buildInstallmentRows({ base: { desc: "TV", type: "out" }, total: 100, n: 3, firstDate: "2026-12-12", group: "g", today: "2026-12-12" });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].status, "paid"); assert.equal(rows[1].status, "scheduled");
  assert.equal(rows[1].date, "2027-01-12"); assert.equal(rows[2].installment_no, 3);
  assert.equal(rows[0].desc, "TV (1/3)");
  const r31 = C.buildInstallmentRows({ base: { desc: "x", type: "out" }, total: 90, n: 3, firstDate: "2026-01-31", group: "g", today: "2026-01-31" });
  assert.deepEqual(r31.map(r => r.date), ["2026-01-31", "2026-02-28", "2026-03-31"]);
});

// mesmo cenário validado no Postgres (tests SQL): conta A, B, legado e cartão C
const accounts = [
  { id: "A", kind: "bank", initial_balance: 1000 }, { id: "B", kind: "cash", initial_balance: 100 },
  { id: "C", kind: "credit_card", credit_limit: 5000, closing_day: 10, due_day: 17 },
];
const rows = [
  { id: 1, type: "in", value: 500, date: "2026-12-01" }, { id: 2, type: "out", value: 200, date: "2026-12-02" },
  { id: 3, type: "in", value: 3000, date: "2026-12-05", account_id: "A", status: "paid", kind: "normal", cat: "Salário" },
  { id: 4, type: "out", value: 400, date: "2026-12-06", account_id: "A", status: "paid", kind: "normal", cat: "Mercado" },
  { id: 5, type: "out", value: 50, date: "2026-12-07", account_id: "A", status: "pending", kind: "normal", cat: "Mercado" },
  { id: 6, type: "out", value: 70, date: "2027-01-07", account_id: "A", status: "scheduled", kind: "normal", cat: "Mercado" },
  { id: 7, type: "out", value: 300, date: "2026-12-08", account_id: "A", status: "paid", kind: "transfer", account_to_id: "B" },
  { id: 8, type: "out", value: 200, date: "2026-12-08", account_id: "A", status: "paid", kind: "transfer", account_to_id: null },
  { id: 9, type: "out", value: 150, date: "2026-12-09", card_id: "C", status: "paid", kind: "normal", cat: "Lazer" },
  { id: 10, type: "out", value: 100, date: "2026-12-09", card_id: "C", status: "paid", kind: "normal", cat: "Lazer" },
  { id: 11, type: "out", value: 100, date: "2027-01-09", card_id: "C", status: "scheduled", kind: "normal", cat: "Lazer" },
  { id: 12, type: "out", value: 100, date: "2027-02-09", card_id: "C", status: "scheduled", kind: "normal", cat: "Lazer" },
  { id: 13, type: "out", value: 150, date: "2026-12-18", account_id: "A", status: "paid", kind: "card_payment", card_id: "C", invoice_ref: "2026-12" },
];

t("saldos batem com as funções SQL validadas (A 2950, B 400, sem conta 300, total 2550)", () => {
  const b = C.balancesFromRows(accounts, rows);
  close(b.byAccount.A, 2950); close(b.byAccount.B, 400); close(b.unassigned, 300);
  assert.equal(b.byAccount.C, undefined, "cartão não tem saldo de conta");
  close(C.cashEffect(rows), 2550);
  const ct = C.cardTotalsFromRows(rows);
  close(ct.C.purchases, 450); close(ct.C.payments, 150);
});

t("transferência e pagamento de fatura NÃO são receita/despesa; compra no cartão é despesa", () => {
  const r = C.incomeExpense(rows, "2026-12-12");
  // receitas: 500 + 3000. despesas pagas: 200 + 400 + compras de cartão já lançadas (150+100). Parcelas futuras (agendadas) não.
  close(r.income, 3500); close(r.expense, 200 + 400 + 150 + 100); close(r.result, 3500 - 850);
});

t("compra agendada no cartão cuja data já chegou conta sozinha; saída comum agendada não", () => {
  const r = C.incomeExpense(rows, "2027-01-20");
  close(r.expense, 200 + 400 + 150 + 100 + 100, "parcela 2 do cartão virou lançada");
  const r2_ = C.incomeExpense(rows.filter(x => x.id === 6), "2027-01-20");
  close(r2_.expense, 0, "saída agendada em conta exige confirmação");
});

t("gasto por categoria respeita divisão (splits)", () => {
  const rr = [
    { type: "out", value: 100, cat: "Mercado", status: "paid", kind: "normal", date: "2026-12-02" },
    { type: "out", value: 100, cat: "Mercado", status: "paid", kind: "normal", date: "2026-12-03", splits: [{ cat: "Mercado", value: 60 }, { cat: "Casa", value: 40 }] },
    { type: "out", value: 999, cat: "Transf", status: "paid", kind: "transfer", date: "2026-12-03" },
  ];
  assert.deepEqual(C.expenseByCategory(rr, "2026-12-12"), { Mercado: 160, Casa: 40 });
  assert.equal(C.validateSplits([{ value: 60 }, { value: 40 }], 100).ok, true);
  assert.equal(C.validateSplits([{ value: 60 }, { value: 30 }], 100).ok, false);
  assert.equal(C.validateSplits([{ value: 100 }], 100).ok, false);
  assert.equal(C.validateSplits([{ value: 100 }, { value: 0 }], 100).ok, false);
});

t("faturas: ciclo de fechamento/vencimento", () => {
  assert.equal(C.invoiceKeyOf("2026-12-09", 10, 17), "2026-12");
  assert.equal(C.invoiceKeyOf("2026-12-10", 10, 17), "2026-12", "no dia do fechamento ainda entra nesta fatura");
  assert.equal(C.invoiceKeyOf("2026-12-11", 10, 17), "2027-01");
  assert.equal(C.invoiceKeyOf("2026-12-20", 25, 5), "2027-01");
  assert.equal(C.invoiceKeyOf("2026-12-26", 25, 5), "2027-02");
  const d = C.invoiceDates({ y: 2026, m: 2 }, 31, 10);
  assert.equal(d.close, "2026-02-28");
});

t("faturas do cartão: total, pago, status e projeção por parcelas", () => {
  const inv = C.cardInvoices(accounts[2], rows, "2026-12-12");
  assert.deepEqual(inv.map(i => i.key), ["2026-12", "2027-01", "2027-02"]);
  const dec = inv[0];
  close(dec.total, 250); close(dec.paid, 150); close(dec.remaining, 100);
  assert.equal(dec.status, "closed");
  assert.equal(inv[1].status, "open"); close(inv[1].total, 100);
  const u = C.cardUsage(accounts[2], C.cardTotalsFromRows(rows).C);
  close(u.used, 300); close(u.available, 4700);
  // quitando o resto, a fatura de dezembro fica paga e o limite volta
  const paid = rows.concat([{ id: 14, type: "out", value: 100, date: "2026-12-19", account_id: "A", status: "paid", kind: "card_payment", card_id: "C", invoice_ref: "2026-12" }]);
  assert.equal(C.cardInvoices(accounts[2], paid, "2026-12-20")[0].status, "paid");
  // vencida
  assert.equal(C.cardInvoices(accounts[2], rows, "2026-12-30")[0].status, "overdue");
});

t("pagamento de fatura sem referência abate a fatura mais antiga (sem duplicar)", () => {
  const rr = rows.map(x => x.id === 13 ? { ...x, invoice_ref: null } : x);
  const inv = C.cardInvoices(accounts[2], rr, "2026-12-12");
  close(inv[0].paid, 150); close(inv[0].remaining, 100);
});

console.log(`\n${n} grupos de testes passaram.`);

t("filtros do extrato: tipo, status, categoria, conta, período, busca e tags", () => {
  const all = rows.concat([{ id: 20, type: "out", value: 30, date: "2026-12-10", cat: "Casa", tags: ["urgente"], notes: "lâmpada", status: "paid", kind: "normal", account_id: "B" }]);
  const f = (o) => C.filterTransactions(all, o, "2026-12-12").map(x => x.id);
  assert.deepEqual(f({ type: "transfer" }).sort((a, b) => a - b), [7, 8, 13]);
  assert.ok(!f({ type: "out" }).includes(7), "transferência não é saída");
  assert.deepEqual(f({ type: "card" }).sort((a, b) => a - b), [9, 10, 11, 12, 13]);
  assert.deepEqual(f({ status: "pending" }), [5]);
  assert.deepEqual(f({ status: "scheduled" }).sort((a, b) => a - b), [6, 11, 12], "agendada em conta + parcelas futuras do cartão");
  assert.deepEqual(f({ cat: "Casa" }), [20]);
  assert.deepEqual(f({ accountId: "B" }).sort((a, b) => a - b), [7, 20]);
  assert.deepEqual(f({ from: "2026-12-09", to: "2026-12-10" }).sort((a, b) => a - b), [9, 10, 20]);
  assert.deepEqual(f({ q: "LÂMPADA" }), [20]);
  assert.deepEqual(f({ tag: "urgente" }), [20]);
  const sorted = C.sortTransactions(all).map(x => x.id);
  assert.equal(sorted[0], 12, "mais recente primeiro (2027-02-09)");
});

t("duplicar remove vínculos de parcela/recorrência/comprovante", () => {
  const d = C.duplicateRow({ id: 1, desc: "x", value: 10, type: "out", date: "2026-01-01", status: "scheduled", recurrence_key: "k", installment_group: "g", installment_no: 1, installment_total: 3, attachment_path: "a", debt_id: "d", cat: "Casa" }, "2026-12-12");
  assert.equal(d.id, undefined); assert.equal(d.recurrence_key, undefined); assert.equal(d.installment_group, undefined);
  assert.equal(d.debt_id, undefined); assert.equal(d.date, "2026-12-12"); assert.equal(d.status, "paid"); assert.equal(d.cat, "Casa");
});
console.log("filtros ok");

t("evolução do saldo de trás pra frente bate com o saldo atual e com as movimentações", () => {
  const accRows = rows.filter(r => r.account_id === "A" || r.account_to_id === "A");
  // saldo atual da conta A = 2950 (validado). Todas as movimentações de dez/2026.
  const ser = C.balanceSeriesBackward(2950, accRows, "A", 3, "2026-12-12");
  assert.deepEqual(ser.map(s => s.ym), ["2026-10", "2026-11", "2026-12"]);
  close(ser[2].balance, 2950, "mês corrente = saldo atual (nenhuma movimentação paga depois do fim de dezembro)");
  close(ser[1].balance, 1000, "fim de novembro = saldo inicial (nada antes de dezembro)");
  close(C.accountDelta(rows[6], "B"), 300, "transferência entra na conta destino");
  close(C.accountDelta(rows[6], "A"), -300);
  close(C.accountDelta(rows[4], "A"), 0, "pendente não conta");
});

t("fatura corrente, não pagas, projeção e compras em aberto", () => {
  const inv = C.cardInvoices(accounts[2], rows, "2026-12-12");
  assert.equal(C.currentInvoice(inv, "2026-12-12").key, "2027-01", "dez já fechou dia 10");
  assert.deepEqual(C.unpaidClosedInvoices(inv, "2026-12-12").map(i => i.key), ["2026-12"]);
  const pr = C.invoiceProjection(inv, "2026-12-12", 3);
  assert.deepEqual(pr.map(p => p.key), ["2027-01", "2027-02", "2027-03"]);
  close(pr[0].total, 100); close(pr[2].total, 0);
  const un = C.unpaidPurchases(inv);
  assert.ok(un.length >= 3 && un.every(u => u.type === "out"));
});
console.log("contas/cartões ok");

const mk = (o) => C.normalizeSchedule({ id: "1", name: "Aluguel", value: 1000, day: 31, ...o }, o.__src || "recurring");
t("recorrência mensal com dia 31 cai no último dia dos meses curtos sem derrapar", () => {
  const s = mk({ frequency: "monthly", day: 31 });
  assert.deepEqual(C.occurrencesOf(s, "2026-01-01", "2026-05-31"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]);
});
t("frequências: trimestral, anual, semanal e quinzenal respeitando início e término", () => {
  const q = mk({ frequency: "quarterly", day: 10, start_date: "2026-01-10", end_date: "2026-12-31" });
  assert.deepEqual(C.occurrencesOf(q, "2026-01-01", "2027-12-31"), ["2026-01-10", "2026-04-10", "2026-07-10", "2026-10-10"]);
  const y = mk({ frequency: "yearly", day: 15, start_date: "2025-03-15" });
  assert.deepEqual(C.occurrencesOf(y, "2026-01-01", "2027-12-31"), ["2026-03-15", "2027-03-15"]);
  const w = mk({ frequency: "weekly", start_date: "2026-12-07" });
  assert.deepEqual(C.occurrencesOf(w, "2026-12-14", "2027-01-04"), ["2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]);
  const b = mk({ frequency: "biweekly", start_date: "2026-12-01" });
  assert.deepEqual(C.occurrencesOf(b, "2026-12-10", "2027-01-20"), ["2026-12-15", "2026-12-29", "2027-01-12"]);
  const sem = mk({ frequency: "semiannual", day: 5, start_date: "2026-02-05" });
  assert.deepEqual(C.occurrencesOf(sem, "2026-12-01", "2027-12-31"), ["2027-02-05", "2027-08-05"]);
});
t("não gera antes do início, depois do término nem quando pausado", () => {
  const s = mk({ frequency: "monthly", day: 5, start_date: "2026-12-20", end_date: "2027-02-10" });
  assert.deepEqual(C.occurrencesOf(s, "2026-12-01", "2027-06-30"), ["2027-01-05", "2027-02-05"]);
  assert.deepEqual(C.occurrencesOf(mk({ active: false, frequency: "monthly", day: 5 }), "2026-12-01", "2027-06-30"), []);
});
t("pendentes: não duplica o que já existe nem o que foi dispensado; chave estável", () => {
  const s = mk({ frequency: "monthly", day: 10, skipped_keys: ["recurring:1:2027-01-10"] });
  const existing = new Set(["recurring:1:2026-12-10"]);
  const p = C.pendingOccurrences([s], "2026-12-01", "2027-02-28", existing);
  assert.deepEqual(p.map(o => o.key), ["recurring:1:2027-02-10"]);
  const again = C.pendingOccurrences([s], "2026-12-01", "2027-02-28", new Set([...existing, ...p.map(o => o.key)]));
  assert.equal(again.length, 0, "rodar de novo não gera nada");
  assert.deepEqual(C.parseScheduleKey("fixed:abc-1:2026-12-10"), { source: "fixed", id: "abc-1", date: "2026-12-10" });
});
t("fixo antigo (sem início/frequência) vira mensal; ocorrência vira linha agendada", () => {
  const s = C.normalizeSchedule({ id: "9", name: "Internet", value: 99.9, day: 8 }, "fixed");
  assert.equal(s.type, "out"); assert.equal(s.frequency, "monthly");
  const p = C.pendingOccurrences([s], "2026-12-01", "2026-12-31", new Set());
  const row = C.occurrenceRow(p[0]);
  assert.equal(row.status, "scheduled"); assert.equal(row.date, "2026-12-08"); assert.equal(row.recurrence_key, "fixed:9:2026-12-08"); assert.equal(row.value, 99.9); assert.equal(row.type, "out");
  const rc = C.occurrenceRow(C.pendingOccurrences([C.normalizeSchedule({ id: "2", name: "Cartão X", value: 50, day: 3, card_id: "C", type: "out" }, "recurring")], "2026-12-01", "2026-12-31", new Set())[0]);
  assert.equal(rc.card_id, "C"); assert.equal(rc.account_id, null);
  const inc = C.occurrenceRow(C.pendingOccurrences([C.normalizeSchedule({ id: "3", name: "Salário", value: 5000, day: 5, type: "in" }, "recurring")], "2026-12-01", "2026-12-31", new Set())[0]);
  assert.equal(inc.type, "in");
});
console.log("recorrência ok");

t("dívidas: taxa anual→mensal, prazo de quitação, simulação e tabelas Price/SAC", () => {
  close(C.monthlyRateOf({ interest_rate: 1.99, rate_period: "month" }), 0.0199);
  close(C.monthlyRateOf({ interest_rate: 12.6825, rate_period: "year" }) * 100, 1, "12,68% a.a. ≈ 1% a.m.");
  assert.equal(C.monthlyRateOf({}), 0);
  assert.equal(C.payoffMonths(1000, 0, 250), 4);
  assert.equal(C.payoffMonths(1000, 0.01, 10), null, "parcela só cobre os juros");
  assert.equal(C.payoffMonths(1000, 0.01, 100), 11);
  const sim = C.simulatePayoff(1000, 0.01, 100);
  assert.equal(sim.months, 11); close(sim.totalPaid, 1000 + sim.interest); assert.ok(sim.interest > 50 && sim.interest < 70, "juros " + sim.interest);
  const price = C.amortizationSchedule({ principal: 1200, monthlyRate: 0.01, n: 12, system: "price" });
  assert.equal(price.length, 12); close(price[0].payment, 106.62, "PMT Price 1200, 1%, 12x"); assert.ok(price.every(r => Math.abs(r.payment - price[0].payment) < 0.02));
  assert.equal(price[11].balance, 0); close(price.reduce((a, r) => a + r.amortization, 0), 1200);
  const sac = C.amortizationSchedule({ principal: 1200, monthlyRate: 0.01, n: 12, system: "sac" });
  close(sac[0].amortization, 100); close(sac[0].payment, 112); close(sac[11].payment, 101); assert.equal(sac[11].balance, 0);
});
t("dívidas: saldo informado, próxima parcela e previsão de quitação", () => {
  assert.equal(C.debtRemainingOf({ total: 1000, paid: 300 }), 700);
  assert.equal(C.debtRemainingOf({ total: 1000, paid: 300, current_balance: 650 }), 650);
  assert.equal(C.debtRemainingOf({ total: 1000, paid: 1200 }), 0);
  assert.equal(C.nextDueISO({ due_day: 10 }, "2026-12-05"), "2026-12-10");
  assert.equal(C.nextDueISO({ due_day: 10 }, "2026-12-15"), "2027-01-10");
  assert.equal(C.nextDueISO({ due_day: 10 }, "2026-12-05", true), "2027-01-10", "depois de pagar a parcela do mês, a próxima é a do mês seguinte");
  assert.equal(C.nextDueISO({ due_day: 31 }, "2026-02-01"), "2026-02-28");
  assert.equal(C.nextDueISO({ next: "20/03" }, "2026-12-05"), "2027-03-20");
  assert.equal(C.nextDueISO({ next: "—" }, "2026-12-05"), null);
  const e = C.estimatePayoff({ total: 1000, paid: 0, installment_value: 250, due_day: 10 }, 0, "2026-12-05");
  assert.equal(e.months, 4); assert.equal(e.date, "2027-03-10"); assert.ok(e.estimated);
  assert.equal(C.estimatePayoff({ total: 1000, paid: 1000 }).done, true);
  const e2 = C.estimatePayoff({ total: 1200, paid: 0, installments_total: 12 }, 5, "2026-12-05");
  assert.equal(e2.months, 7);
  assert.equal(C.estimatePayoff({ total: 1000, paid: 0, installment_value: 5, interest_rate: 5, rate_period: "month" }).never, true);
  const s = C.debtBalanceSeries({ total: 1000, initial_amount: 900, start_date: "2026-01-10" }, [{ date: "2026-03-01", balance_after: 600 }, { date: "2026-02-01", balance_after: 800 }]);
  assert.deepEqual(s.map(p => p.balance), [900, 800, 600]);
});
console.log("dívidas ok");

t("investimentos: resultado, rentabilidade, preço médio e classes do banco", () => {
  const inv = { id: "i1", current_value: 1200, invested: 0, quantity: null, avg_price: null };
  const moves = [
    { kind: "aporte", amount: 1000, date: "2026-01-10", value_after: 1000 },
    { kind: "aporte", amount: 100, date: "2026-02-10", value_after: 1150 },
    { kind: "rendimento", amount: 30, date: "2026-03-10" },
    { kind: "taxa", amount: 10, date: "2026-03-11" },
    { kind: "retirada", amount: 50, date: "2026-04-10", value_after: 1100 },
  ];
  const s = C.investmentStats({ ...inv, current_value: 1200 }, moves);
  close(s.invested, 1100); close(s.withdrawn, 50); close(s.income, 30); close(s.fees, 10);
  close(s.result, 1200 + 50 + 30 - 1100 - 10); close(s.pct, (170 / 1100) * 100);
  assert.equal(C.investmentStats({ current_value: 500, invested: 400 }, []).result, 100, "sem registros usa o valor investido do cadastro");
  assert.equal(C.investmentStats({ current_value: 500, invested: 0 }, []).pct, null);
  // preço médio
  let a = { current_value: 0, invested: 0, quantity: 10, avg_price: 20 };
  a = { ...a, ...C.applyInvestMove(a, { kind: "aporte", amount: 330, quantity: 10, price: 33 }) };
  assert.equal(a.quantity, 20); close(a.avg_price, 26.5); close(a.invested, 330); close(a.current_value, 330);
  a = { ...a, ...C.applyInvestMove(a, { kind: "retirada", amount: 100, quantity: 5 }) };
  assert.equal(a.quantity, 15); close(a.avg_price, 26.5); close(a.current_value, 230);
  assert.equal(C.applyInvestMove(a, { kind: "valor", amount: 999.5 }).current_value, 999.5);
  assert.equal(C.applyInvestMove({ current_value: 10, invested: 10 }, { kind: "retirada", amount: 50 }).current_value, 0, "não fica negativo");
  assert.equal(C.assetClassOfPluggy("CDB", "FIXED_INCOME"), "cdb"); assert.equal(C.assetClassOfPluggy("REAL_ESTATE_FUND", "MUTUAL_FUND"), "fii");
  assert.equal(C.assetClassOfPluggy("TREASURY", null), "tesouro"); assert.equal(C.assetClassOfPluggy("", "MUTUAL_FUND"), "fundos"); assert.equal(C.assetClassOfPluggy(null, null), "outro");
  const imp = C.importedInvestments([{ type: "INVESTMENT", pluggy_account_id: "p1", name: "CDB X", balance: 1050, institution_name: "Banco" }, { type: "BANK", pluggy_account_id: "b" }], [{ pluggy_account_id: "p1", kind: "CDB", invested_amount: 1000, profit: 50 }]);
  assert.equal(imp.length, 1); assert.equal(imp[0].data_source, "imported"); assert.equal(imp[0].asset_class, "cdb"); close(imp[0].profit, 50);
});
t("carteira: distribuição, evolução mensal e rendimentos recebidos", () => {
  const invs = [{ id: "i1", asset_class: "cdb", current_value: 1200 }, { id: "i2", asset_class: "acoes", current_value: 300 }, { id: "i3", asset_class: "fii", current_value: 0 }];
  const al = C.allocationByClass(invs);
  assert.deepEqual(al.map(x => x.key), ["cdb", "acoes"]); assert.equal(al[0].value, 1200);
  const moves = [
    { investment_id: "i1", kind: "aporte", amount: 1000, date: "2026-10-05", value_after: 1000 },
    { investment_id: "i1", kind: "valor", amount: 1100, date: "2026-11-20", value_after: 1100 },
    { investment_id: "i1", kind: "valor", amount: 1200, date: "2026-12-10", value_after: 1200 },
    { investment_id: "i2", kind: "aporte", amount: 300, date: "2026-12-01", value_after: 300 },
    { investment_id: "i1", kind: "rendimento", amount: 25, date: "2026-11-30" },
  ];
  const s = C.portfolioSeries(invs, moves, 4, "2026-12-12");
  assert.deepEqual(s.map(x => [x.ym, x.value]), [["2026-09", 0], ["2026-10", 1000], ["2026-11", 1100], ["2026-12", 1500]]);
  assert.deepEqual(C.incomeByMonth(moves, 3, "2026-12-12").map(x => x.value), [0, 25, 0]);
});
console.log("investimentos ok");

t("patrimônio líquido: cada item entra uma vez e snapshots", () => {
  const nw = C.computeNetWorth({
    cash: 2000, investments: 10000, assets: [{ kind: "imovel", value: 300000 }, { kind: "veiculo", value: 40000 }, { kind: "veiculo", value: 10000 }],
    debts: 5000, cards: 800, liabilities: [{ kind: "financiamento", value: 200000 }],
  });
  close(nw.assets, 2000 + 10000 + 300000 + 50000); close(nw.liabilities, 5000 + 800 + 200000); close(nw.net, 362000 - 205800);
  assert.equal(nw.items.find(i => i.key === "bem:veiculo").value, 50000);
  const neg = C.computeNetWorth({ cash: -300, debts: 0 });
  close(neg.net, -300, "saldo negativo reduz o patrimônio");
  assert.equal(C.computeNetWorth({}).net, 0);
  assert.equal(C.needsSnapshot(null, nw), true);
  assert.equal(C.needsSnapshot({ assets: nw.assets, liabilities: nw.liabilities }, nw), false);
  assert.equal(C.needsSnapshot({ assets: nw.assets + 5, liabilities: nw.liabilities }, nw), true);
  const ser = C.netWorthSeries([{ month: "2026-10", assets: 100, liabilities: 40, net: 60 }, { month: "2026-12", assets: 1, liabilities: 1, net: 0 }], { assets: 150, liabilities: 50, net: 100 }, "2026-12-12");
  assert.deepEqual(ser.map(s => [s.month, s.net]), [["2026-10", 60], ["2026-12", 100]], "mês atual sempre reflete o cálculo de agora");
});
console.log("patrimônio ok");

t("orçamento: planejado × real, tons e categorias que aumentaram", () => {
  const budgets = [{ id: "b1", cat: "Mercado", limit_value: 500 }, { id: "b2", cat: "Lazer", limit_value: 200 }, { id: "b3", cat: "Casa", limit_value: 100 }];
  const rowsB = C.budgetRows(budgets, { Mercado: 380, Lazer: 260, Casa: 10, Outros: 99 }, { Mercado: 300, Lazer: 100 });
  assert.deepEqual(rowsB.map(r => r.tone), ["warn", "over", "ok"]);
  close(rowsB[0].pct, 76); close(rowsB[1].remaining, -60); close(rowsB[0].delta, 80); close(rowsB[1].deltaPct, 160); assert.equal(rowsB[2].deltaPct, null);
  assert.equal(C.budgetToneOf(75), "warn"); assert.equal(C.budgetToneOf(74.9), "ok"); assert.equal(C.budgetToneOf(100), "warn"); assert.equal(C.budgetToneOf(100.1), "over");
  const ch = C.categoryChanges({ Mercado: 380, Lazer: 260, Novo: 90, Pouco: 12 }, { Mercado: 300, Lazer: 100, Velho: 80, Pouco: 5 });
  assert.deepEqual(ch.up.map(x => x.cat), ["Lazer", "Novo", "Mercado"]);
  assert.deepEqual(ch.down.map(x => x.cat), ["Velho"]);
  assert.equal(ch.up.find(x => x.cat === "Novo").isNew, true);
  assert.equal(C.rowsOfMonth([{ date: "2026-12-01" }, { date: "2026-11-30" }, { date: "01/12" }], "2026-12").length, 1);
});
console.log("orçamento ok");

t("projeções: juros compostos, inflação, meta e aporte necessário", () => {
  const g0 = C.projectGrowth({ initial: 1000, monthly: 100, annualReturn: 0, inflation: 0, months: 12 });
  close(g0.nominal[12], 2200); close(g0.contributed[12], 2200); close(g0.real[12], 2200);
  // 12% a.a., sem aporte: 1000 → 1120 em 1 ano (taxa efetiva anual)
  const g1 = C.projectGrowth({ initial: 1000, monthly: 0, annualReturn: 12, inflation: 0, months: 12 });
  close(g1.nominal[12], 1120);
  // valor real: 1120 / 1,05 com inflação 5% a.a.
  const g2 = C.projectGrowth({ initial: 1000, monthly: 0, annualReturn: 12, inflation: 5, months: 12 });
  close(g2.real[12], 1120 / 1.05);
  // anuidade: 500/mês, 6% a.a. por 10 anos (VF fechado)
  const i = Math.pow(1.06, 1 / 12) - 1, n = 120, fv = 500 * ((Math.pow(1 + i, n) - 1) / i);
  close(C.projectGrowth({ initial: 0, monthly: 500, annualReturn: 6, months: 120 }).nominal[120], fv);
  // aporte indexado à inflação cresce a cada ano
  const idx = C.projectGrowth({ initial: 0, monthly: 100, annualReturn: 0, inflation: 10, months: 24, indexContribution: true });
  close(idx.contributed[24], 100 * 12 + 110 * 12);
  const sc = C.projectScenario({ initial_wealth: 10000, monthly_contribution: 1000, annual_return: 8, inflation: 4 });
  assert.deepEqual(sc.table.map(r => r.years), [1, 5, 10, 20, 30]);
  assert.ok(sc.table.every((r, k) => r.nominal > r.real && r.gain > 0 && (k === 0 || r.nominal > sc.table[k - 1].nominal)));
  close(sc.table[0].contributed, 10000 + 12000);
  // meta
  const s = { initial_wealth: 0, monthly_contribution: 1000, annual_return: 0, inflation: 0 };
  assert.equal(C.monthsToGoal(s, 12000), 12); assert.equal(C.monthsToGoal(s, 0), null);
  assert.equal(C.monthsToGoal({ ...s, monthly_contribution: 0 }, 1000), null, "sem aporte nem rendimento nunca chega");
  assert.ok(C.monthsToGoal({ ...s, annual_return: 6, inflation: 4 }, 100000, { real: true }) > C.monthsToGoal({ ...s, annual_return: 6, inflation: 4 }, 100000));
  // aporte necessário reproduz a meta
  const need = C.requiredContribution({ goal: 100000, years: 10, initial: 5000, annualReturn: 7 });
  const back = C.projectGrowth({ initial: 5000, monthly: need, annualReturn: 7, months: 120 }).nominal[120];
  assert.ok(back >= 100000 - 0.005 && back < 100001, 'aporte arredondado para cima atinge a meta: ' + back); assert.equal(C.requiredContribution({ goal: 1000, years: 5, initial: 5000, annualReturn: 5 }), 0);
  close(C.requiredContribution({ goal: 12000, years: 1, annualReturn: 0 }), 1000);
  assert.equal(C.scenarioSurplus({ monthly_income: 5000, monthly_expense: 3500, monthly_contribution: 1000 }), 500);
  assert.equal(C.scenarioSurplus({ monthly_income: 3000, monthly_expense: 3500, monthly_contribution: 0 }), -500);
});
console.log("planejamento ok");

t("fluxo de caixa: eventos sem duplicar e previsão 30/60/90", () => {
  const today = "2026-12-10";
  const sched = [C.normalizeSchedule({ id: "r1", name: "Salário", value: 5000, day: 20, type: "in", frequency: "monthly" }, "recurring"),
                 C.normalizeSchedule({ id: "f1", name: "Aluguel", value: 1500, day: 15 }, "fixed")];
  const gen = { id: "g", desc: "Aluguel", type: "out", value: 1500, date: "2026-12-15", status: "scheduled", kind: "normal", recurrence_key: "fixed:f1:2026-12-15" };
  const rowsX = [gen,
    { id: "o", desc: "Luz atrasada", type: "out", value: 100, date: "2026-12-01", status: "pending", kind: "normal" },
    { id: "c", desc: "Compra cartão futura", type: "out", value: 300, date: "2026-12-20", status: "scheduled", kind: "normal", card_id: "C" },
    { id: "tr", desc: "Transf interna", type: "out", value: 900, date: "2026-12-12", status: "scheduled", kind: "transfer", account_to_id: "B" },
    { id: "pg", desc: "Pgto fatura agendado", type: "out", value: 400, date: "2026-12-17", status: "scheduled", kind: "card_payment", card_id: "C" },
    { id: "paga", desc: "Já paga", type: "out", value: 70, date: "2026-12-11", status: "paid", kind: "normal" }];
  const card = { id: "C", name: "Nubank", closing_day: 5, due_day: 12 };
  const invs = C.cardInvoices(card, [{ id: "x", card_id: "C", kind: "normal", type: "out", value: 700, date: "2026-12-03", status: "paid" }], today);
  const ev = C.collectCashEvents({
    today, days: 90, rows: rowsX, existingKeys: new Set(["fixed:f1:2026-12-15"]), schedules: sched, cardInvoiceLists: [{ card, invoices: invs }],
    bankBills: [{ due_date: "2026-12-25", total_amount: 250 }, { due_date: "2026-11-25", total_amount: 999 }],
    debts: [{ id: "d1", name: "Emp", total: 1000, paid: 0, installment_value: 400, due_day: 28 }], debtPayments: [],
  });
  const lab = (l) => ev.filter(e => e.label === l);
  assert.equal(lab("Aluguel").filter(e => e.date === "2026-12-15").length, 1, "aluguel gerado não é contado de novo pelo cadastro");
  assert.ok(lab("Aluguel").length >= 3, "meses futuros viram previsão virtual");
  assert.equal(lab("Luz atrasada")[0].date, today); assert.equal(lab("Luz atrasada")[0].overdue, true);
  assert.equal(lab("Compra cartão futura").length, 0, "compra no cartão não sai da conta (só a fatura)");
  assert.equal(lab("Transf interna").length, 0); assert.equal(lab("Pgto fatura agendado").length, 0); assert.equal(lab("Já paga").length, 0);
  assert.equal(lab("Fatura Nubank").length, 1); close(lab("Fatura Nubank")[0].amount, -700); assert.equal(lab("Fatura Nubank")[0].date, "2026-12-12", "compra de 03/12 fecha dia 05 e vence dia 12");
  assert.equal(lab("Fatura do cartão (banco)").length, 1, "fatura passada do banco ignorada");
  const dv = lab("Parcela · Emp"); assert.deepEqual(dv.map(e => e.amount), [-400, -400, -200]);
  assert.equal(lab("Salário")[0].date, "2026-12-20");
  const f = C.buildForecast({ today, days: 90, startBalance: 1000, events: ev });
  assert.equal(f.series.length, 91); assert.equal(f.windows.length, 3);
  assert.equal(f.series[0].date, today); close(f.series[0].balance, 1000 - 100, "hoje já considera a conta atrasada");
  const w30 = f.windows[0]; assert.equal(w30.days, 30); assert.ok(w30.out > 0 && w30.in >= 5000);
  const sumAll = ev.reduce((a, e) => a + e.amount, 0); close(f.series[90].balance, 1000 + sumAll);
  const poor = C.buildForecast({ today, days: 30, startBalance: 0, events: [{ date: "2026-12-12", amount: -50 }, { date: "2026-12-20", amount: 80 }] });
  assert.equal(poor.firstNegative, "2026-12-12"); assert.equal(poor.windows[0].deficit, false); assert.equal(poor.windows[0].minDate, "2026-12-12");
  assert.equal(C.buildForecast({ today, days: 30, startBalance: 100, events: [{ date: "2026-12-12", amount: -500 }] }).windows[0].deficit, true);
});
console.log("fluxo ok");
