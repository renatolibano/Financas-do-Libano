import assert from "node:assert/strict";
import * as A from "../src/finance/analysis.js";
let n = 0; const t = (name, fn) => { fn(); n++; console.log("ok -", name); };
const rows = [
  { id: 1, type: "in", value: 5000, date: "2026-12-05", status: "paid", kind: "normal", cat: "Salário" },
  { id: 2, type: "out", value: 800, date: "2026-12-06", status: "paid", kind: "normal", cat: "Mercado", desc: "Mercado grande" },
  { id: 3, type: "out", value: 2000, date: "2026-12-07", status: "paid", kind: "transfer", account_to_id: "B" },
  { id: 4, type: "out", value: 300, date: "2026-12-08", status: "scheduled", kind: "normal", cat: "Lazer" },
  { id: 5, type: "out", value: 500, date: "2026-11-06", status: "paid", kind: "normal", cat: "Mercado" },
  { id: 6, type: "in", value: 4000, date: "2026-11-05", status: "paid", kind: "normal" },
];
t("resumo do mês ignora transferência e agendada; taxa de poupança", () => {
  const m = A.monthSummary(rows, "2026-12", "2026-12-15");
  assert.equal(m.income, 5000); assert.equal(m.expense, 800); assert.equal(m.result, 4200); assert.equal(m.savingsRate, 84);
  assert.deepEqual(m.byCat, { Mercado: 800 }); assert.equal(m.topExpenses[0].desc, "Mercado grande");
  assert.equal(A.monthSummary(rows, "2026-10", "2026-12-15").savingsRate, null);
  assert.equal(A.lastMonths(rows, "2026-12", 3, "2026-12-15").map(x => x.ym).join(), "2026-10,2026-11,2026-12");
});
t("dados enviados à IA: só números reais, sem nomes de dívidas/instituições", () => {
  const cur = A.monthSummary(rows, "2026-12", "2026-12-15"), prev = A.monthSummary(rows, "2026-11", "2026-12-15");
  const debts = [{ name: "Empréstimo Banco Secreto", institution: "Banco Secreto", total: 1000, paid: 400, installment_value: 100, interest_rate: 2, rate_period: "month" }];
  const ctx = { ym: "2026-12", cur, prev, months: [prev, cur], debts, cash: 1234.5, nw: { assets: 10, liabilities: 4, net: 6, items: [{ label: "Contas e dinheiro", value: 10, group: "assets" }] }, snapshots: [{ month: "2026-11", assets: 8, liabilities: 4, net: 4 }], scenario: { nome: "A", aporte: 100 } };
  const all = JSON.stringify(["gastos", "habitos", "comparar", "situacao", "dividas", "patrimonio", "projecoes"].map((k) => A.buildAnalysisData(k, ctx)));
  assert.ok(!all.includes("Secreto"), "nomes de dívidas e instituições não vão para a IA");
  const d = A.buildAnalysisData("dividas", ctx);
  assert.equal(d.total_saldo_devedor, 600); assert.equal(d.soma_parcelas_mensais, 100); assert.equal(d.dividas[0].juros_mensal_pct, 2);
  const h = A.buildAnalysisData("habitos", ctx); assert.equal(h.aumentos[0].cat, "Mercado");
  assert.equal(A.buildAnalysisData("situacao", ctx).saldo_disponivel, 1234.5);
  assert.deepEqual(A.buildAnalysisData("projecoes", { ...ctx, scenario: null }), { aviso: "Nenhum cenário cadastrado." });
  assert.ok(A.AI_TOPICS.projecoes.instruction.includes("não garantias"));
});
console.log(`${n} ok`);
