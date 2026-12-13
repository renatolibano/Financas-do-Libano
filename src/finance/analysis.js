import { incomeExpense, expenseByCategory, rowsOfMonth, categoryChanges, isOperating, debtRemainingOf, monthlyRateOf, addMonthsYM, num, r2 } from "./calc.js";

// Resumo de um mês a partir das movimentações carregadas (só receitas/despesas reais: sem transferências, faturas pagas nem agendadas).
export function monthSummary(rows, ym, today) {
  const month = rowsOfMonth(rows, ym);
  const ie = incomeExpense(month, today);
  const byCat = expenseByCategory(month, today);
  const top = month.filter((t) => isOperating(t, today) && t.type === "out").sort((a, b) => num(b.value) - num(a.value)).slice(0, 5).map((t) => ({ desc: t.desc, cat: t.cat || "Sem categoria", value: r2(num(t.value)) }));
  return { ym, income: ie.income, expense: ie.expense, result: ie.result, savingsRate: ie.income > 0 ? r2((ie.result / ie.income) * 100) : null, byCat, topExpenses: top };
}
export function lastMonths(rows, ym, n, today) { return Array.from({ length: n }, (_, i) => monthSummary(rows, addMonthsYM(ym, -(n - 1 - i)), today)); }

export const AI_TOPICS = {
  gastos: { label: "Resumir meus gastos", instruction: "Resuma os gastos do mês: onde o dinheiro foi, quais categorias pesam mais e o resultado do mês." },
  habitos: { label: "Mudanças nos meus hábitos", instruction: "Compare o mês com o anterior: aponte categorias que aumentaram ou diminuíram e o que mudou nos hábitos, sem julgar." },
  comparar: { label: "Comparar meses", instruction: "Compare os meses informados (receitas, despesas, resultado e categorias) e descreva a tendência." },
  situacao: { label: "Explicar minha situação", instruction: "Explique a situação financeira atual em linguagem simples: saldo, resultado do mês, dívidas, cartões e patrimônio. Destaque pontos de atenção." },
  dividas: { label: "Resumir minhas dívidas", instruction: "Resuma as dívidas: total, parcelas mensais, quais têm juros mais altos e uma ordem possível de prioridade (como opção, não ordem)." },
  patrimonio: { label: "Analisar o patrimônio", instruction: "Analise a evolução do patrimônio líquido, o que o compõe e o que mudou entre os meses informados." },
  projecoes: { label: "Interpretar minhas projeções", instruction: "Explique o que as projeções do cenário significam, deixando claro que são hipóteses com taxas informadas pelo usuário e não garantias." },
};
const catsTop = (m, n = 8) => Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(([cat, value]) => ({ cat, value }));
// Monta SÓ números que existem no app (nada inventado). Nomes de contas/dívidas/instituições não são enviados.
export function buildAnalysisData(topic, ctx) {
  const { ym, cur, prev, months = [], debts = [], nw, snapshots = [], scenario, cash } = ctx;
  const month = { mes: ym, receitas: cur.income, despesas: cur.expense, resultado: cur.result, taxa_poupanca_pct: cur.savingsRate, categorias: catsTop(cur.byCat), maiores_despesas: cur.topExpenses };
  const before = { mes: prev.ym, receitas: prev.income, despesas: prev.expense, resultado: prev.result, categorias: catsTop(prev.byCat) };
  const dividas = debts.map((d, i) => ({ id: `Dívida ${i + 1}`, saldo_devedor: r2(debtRemainingOf(d)), parcela: d.installment_value != null ? num(d.installment_value) : null, juros_mensal_pct: monthlyRateOf(d) > 0 ? r2(monthlyRateOf(d) * 100) : null }));
  const patr = nw ? { ativos: nw.assets, passivos: nw.liabilities, liquido: nw.net, composicao: nw.items.map((i) => ({ item: i.label, valor: i.value, grupo: i.group })) } : null;
  switch (topic) {
    case "gastos": return { mes_atual: month };
    case "habitos": { const ch = categoryChanges(cur.byCat, prev.byCat); return { mes_atual: month, mes_anterior: before, aumentos: ch.up.slice(0, 6).map((c) => ({ cat: c.cat, antes: c.prev, agora: c.cur })), reducoes: ch.down.slice(0, 4).map((c) => ({ cat: c.cat, antes: c.prev, agora: c.cur })) }; }
    case "comparar": return { meses: months.map((m) => ({ mes: m.ym, receitas: m.income, despesas: m.expense, resultado: m.result, categorias: catsTop(m.byCat, 5) })) };
    case "situacao": return { saldo_disponivel: r2(num(cash)), mes_atual: month, dividas, patrimonio: patr };
    case "dividas": return { dividas, total_saldo_devedor: r2(dividas.reduce((a, d) => a + d.saldo_devedor, 0)), soma_parcelas_mensais: r2(dividas.reduce((a, d) => a + num(d.parcela), 0)), renda_mes: cur.income };
    case "patrimonio": return { atual: patr, historico: snapshots.slice(-12).map((s) => ({ mes: s.month, ativos: num(s.assets), passivos: num(s.liabilities), liquido: num(s.net) })) };
    case "projecoes": return scenario ? { cenario: scenario, aviso: "Projeção com taxas hipotéticas informadas pelo usuário; não é garantia." } : { aviso: "Nenhum cenário cadastrado." };
    default: return {};
  }
}
