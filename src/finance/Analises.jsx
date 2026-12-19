import React, { useEffect, useMemo, useState } from "react";
import { Sparkles, TrendingUp, TrendingDown, PiggyBank, Percent } from "lucide-react";
import { StatCard, MonthNav, BarChart, LineChart, Donut, Tabs, Badge, fmt, pct1, compact, FIN_PALETTE } from "./ui";
import { useNetWorth } from "./summary";
import { monthSummary, lastMonths, buildAnalysisData, AI_TOPICS } from "./analysis";
import { askFinanceAI } from "./ai";
import { categoryChanges, incomeByCategory, rowsOfMonth, projectScenario, debtRemainingOf, addMonthsYM, labelYM, ymOf, todayISO, netWorthSeries, num, r2 } from "./calc";
import "./finance.css";


// Distribuição do mês por categoria (despesas ou receitas): rosca + lista com valor e porcentagem.
function CategoryBreakdown({ exp, inc, hide }) {
  const [kind, setKind] = useState("exp");
  const map = kind === "exp" ? exp : inc;
  const items = Object.entries(map).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).map(([cat, value], i) => ({ label: cat, value, color: FIN_PALETTE[i % FIN_PALETTE.length] }));
  const total = items.reduce((a, b) => a + b.value, 0);
  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div className="panelTitle"><h2>{kind === "exp" ? "Despesas" : "Receitas"} por categoria</h2><Tabs tabs={[{ key: "exp", label: "Despesas" }, { key: "inc", label: "Receitas" }]} value={kind} onChange={setKind} /></div>
      {items.length ? (<>
        <div style={{ display: "flex", justifyContent: "center" }}><Donut items={items} legend={false} center={fmt(total, hide).replace("R$ ", "")} /></div>
        <div className="finList" style={{ marginTop: 10 }}>
          {items.map((it) => <div key={it.label}><i style={{ width: 10, height: 10, borderRadius: "50%", background: it.color, flex: "0 0 auto" }} /><div className="finGrow"><b>{it.label}</b><small>{pct1((it.value / total) * 100)}</small></div><span className={"finAmt " + (kind === "exp" ? "negative" : "positive")}>{fmt(it.value, hide)}</span></div>)}
        </div>
      </>) : <p className="emptyHint">Sem {kind === "exp" ? "despesas" : "receitas"} neste mês.</p>}
    </div>
  );
}

export default function Analises({ tx, fin }) {
  const hide = fin.hideValues, today = todayISO();
  const [ym, setYm] = useState(fin.month || ymOf(today));
  const [ai, setAi] = useState({ topic: null, loading: false, text: "", error: "" });
  const nw = useNetWorth(fin);
  useEffect(() => { for (let i = 0; i < 6; i++) tx.loadMonth(addMonthsYM(ym, -i)); /* eslint-disable-next-line */ }, [ym]);

  const months = useMemo(() => lastMonths(tx.data, ym, 6, today), [tx.data, ym, today]);
  const cur = months[5], prev = months[4];
  const ch = useMemo(() => categoryChanges(cur.byCat, prev.byCat), [cur, prev]);
  const incByCat = useMemo(() => incomeByCategory(rowsOfMonth(tx.data, ym), today), [tx.data, ym, today]);
  const delta = (a, b) => (b ? ((a - b) / Math.abs(b)) * 100 : null);
  const debts = fin.debts.data.filter((d) => debtRemainingOf(d) > 0.005);
  const debtTotal = debts.reduce((a, d) => a + debtRemainingOf(d), 0), debtMonthly = debts.reduce((a, d) => a + num(d.installment_value), 0);
  const series = useMemo(() => netWorthSeries(fin.snapshots.data, nw, today), [fin.snapshots.data, nw, today]);
  const scenario = fin.scenarios.data[0];
  const proj = scenario ? projectScenario(scenario) : null;

  const ask = async (topic) => {
    if (!fin.aiAvailable) return alert("Para usar a IA, configure a sincronização (Supabase) primeiro — veja o README.");
    setAi({ topic, loading: true, text: "", error: "" });
    try {
      const scen = scenario ? { nome: scenario.name, patrimonio_inicial: num(scenario.initial_wealth), aporte_mensal: num(scenario.monthly_contribution), rendimento_hipotetico_pct_aa: num(scenario.annual_return), inflacao_pct_aa: num(scenario.inflation), objetivo: scenario.goal_amount != null ? num(scenario.goal_amount) : null, resultados: proj.table.map((r) => ({ anos: r.years, projetado: r.nominal, valores_de_hoje: r.real, aportado: r.contributed })) } : null;
      const data = buildAnalysisData(topic, { ym, cur, prev, months, debts: fin.debts.data, nw, snapshots: fin.snapshots.data, scenario: scen, cash: fin.cashTotal });
      const legacy = { balance: num(fin.cashTotal), income: cur.income, expense: cur.expense, fixedTotal: fin.fixed.data.reduce((a, f) => a + num(f.value), 0), debtRemaining: debtTotal, cardBill: 0, cardCategories: [], recentTransactions: cur.topExpenses.map((t) => ({ desc: t.desc, cat: t.cat, value: t.value, type: "out" })) };
      const text = await askFinanceAI({ topic, data, legacy });
      setAi({ topic, loading: false, text, error: "" });
    } catch (e) { setAi({ topic, loading: false, text: "", error: e.message || "Não foi possível consultar a IA agora." }); }
  };

  return (
    <div className="content">
      <div className="finRow" style={{ marginBottom: 14 }}><MonthNav value={ym} onChange={setYm} /><span className="finSpace" /><small className="finHint">Só entram receitas e despesas reais (sem transferências, pagamentos de fatura ou agendadas).</small></div>
      <div className="stats">
        <StatCard title="Receitas" value={fmt(cur.income, hide)} icon={<TrendingUp />} tone="pos" sub={delta(cur.income, prev.income) != null ? `${pct1(delta(cur.income, prev.income))} vs. mês anterior` : undefined} />
        <StatCard title="Despesas" value={fmt(cur.expense, hide)} icon={<TrendingDown />} tone="neg" sub={delta(cur.expense, prev.expense) != null ? `${pct1(delta(cur.expense, prev.expense))} vs. mês anterior` : undefined} />
        <StatCard title="Resultado do mês" value={fmt(cur.result, hide)} icon={<PiggyBank />} big tone={cur.result >= 0 ? "pos" : "neg"} />
        <StatCard title="Taxa de poupança" value={cur.savingsRate != null ? pct1(cur.savingsRate) : "—"} icon={<Percent />} sub="resultado ÷ receitas" />
      </div>
      <CategoryBreakdown exp={cur.byCat} inc={incByCat} hide={hide} />
      <div className="finGrid2">
        <div className="panel"><div className="panelTitle"><h2>Receitas × despesas</h2><span>6 meses</span></div>
          <BarChart labels={months.map((m) => labelYM(m.ym))} series={[{ name: "Receitas", color: "#4ade80", values: months.map((m) => m.income) }, { name: "Despesas", color: "#ff6b6b", values: months.map((m) => m.expense) }]} height={180} format={compact} /></div>
        <div className="panel"><div className="panelTitle"><h2>Mudanças vs. {labelYM(prev.ym)}</h2></div>
          <div className="finList">
            {ch.up.slice(0, 5).map((c) => <div key={"u" + c.cat}><div className="finGrow"><b>{c.cat}</b><small>{c.isNew ? "nova neste mês" : `${fmt(c.prev, hide)} → ${fmt(c.cur, hide)}`}</small></div><span className="finAmt negative">▲ {fmt(c.delta, hide)}</span></div>)}
            {ch.down.slice(0, 3).map((c) => <div key={"d" + c.cat}><div className="finGrow"><b>{c.cat}</b><small>{fmt(c.prev, hide)} → {fmt(c.cur, hide)}</small></div><span className="finAmt positive">▼ {fmt(-c.delta, hide)}</span></div>)}
            {!ch.up.length && !ch.down.length && <p className="emptyHint">Sem mudanças relevantes nas categorias.</p>}
          </div></div>
      </div>
      <div className="finGrid2">
        <div className="panel"><div className="panelTitle"><h2>Maiores despesas do mês</h2></div>
          <div className="finList">{cur.topExpenses.map((t, i) => <div key={i}><div className="finGrow"><b>{t.desc}</b><small>{t.cat}</small></div><span className="finAmt">{fmt(t.value, hide)}</span></div>)}{!cur.topExpenses.length && <p className="emptyHint">Sem despesas neste mês.</p>}</div></div>
        <div className="panel"><div className="panelTitle"><h2>Dívidas e patrimônio</h2></div>
          <div className="finKV"><div><em>Dívidas em aberto</em><b>{fmt(debtTotal, hide)}</b></div><div><em>Parcelas por mês</em><b>{fmt(debtMonthly, hide)}</b></div><div><em>Patrimônio líquido</em><b>{fmt(nw.net, hide)}</b></div></div>
          {series.length > 1 && <LineChart labels={series.map((s) => labelYM(s.month))} series={[{ name: "Patrimônio líquido", color: "#4ade80", values: series.map((s) => s.net) }]} height={130} format={compact} />}
          {proj && <p className="finNote">Cenário “{scenario.name}” (hipotético): {fmt(proj.table[2].nominal, hide)} em 10 anos · {fmt(proj.table[2].real, hide)} em valores de hoje.</p>}</div>
      </div>
      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panelTitle"><h2><Sparkles size={15} style={{ verticalAlign: "-2px" }} /> Análise com IA</h2><Badge>{labelYM(ym, true)}</Badge></div>
        <div className="finChips">{Object.entries(AI_TOPICS).map(([k, t]) => <button key={k} type="button" className="ghost" disabled={ai.loading} style={ai.topic === k ? { borderColor: "var(--accent)" } : undefined} onClick={() => ask(k)}>{t.label}</button>)}</div>
        {ai.loading && <p className="finNote">Analisando seus números…</p>}
        {ai.error && <p className="finAlert bad" style={{ marginTop: 12 }}>{ai.error}</p>}
        {ai.text && <div className="finAlert ok" style={{ marginTop: 12, whiteSpace: "pre-wrap" }}><b>{AI_TOPICS[ai.topic].label}</b><br />{ai.text}</div>}
        <p className="finNote">A IA recebe apenas um resumo dos seus números reais deste app (sem nomes de contas, dívidas ou instituições) e é instruída a não inventar valores. Use como apoio — confira sempre nos seus registros.</p>
      </div>
    </div>
  );
}
export { r2 };
