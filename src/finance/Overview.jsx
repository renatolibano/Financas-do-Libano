import React from "react";
import { Wallet, TrendingUp, TrendingDown, PiggyBank, CircleDollarSign, Scale, LineChart as LineIcon, CalendarClock, ArrowDownCircle, ArrowUpCircle } from "lucide-react";
import { StatCard, LineChart, Badge, fmt, compact } from "./ui";
import { useNetWorth } from "./summary";
import { useCashForecast } from "./useCashForecast";
import { debtRemainingOf, netWorthSeries, labelYM, todayISO, diffDays, num } from "./calc";
import "./finance.css";

// Painel central da aba Finanças: principais indicadores (clicáveis → abrem a seção) + próximos pagamentos/receitas + evolução.
export default function FinanceOverview({ tx, fin, income, expense }) {
  const hide = fin.hideValues, today = todayISO();
  const nw = useNetWorth(fin);
  const hasAny = fin.accounts.data.length + fin.fixed.data.length + fin.recurring.data.length + fin.debts.data.length + fin.investments.data.length > 0;
  const { events } = useCashForecast(tx, fin, 30, hasAny);
  const debtTotal = fin.debts.data.reduce((a, d) => a + debtRemainingOf(d), 0);
  const invested = nw.items.find((i) => i.key === "investimentos")?.value || 0;
  const result = income - expense;
  const outs = events.filter((e) => e.amount < 0).slice(0, 5), ins = events.filter((e) => e.amount > 0).slice(0, 5);
  const series = netWorthSeries(fin.snapshots.data, nw, today);
  const go = (p) => () => fin.setPage(p);
  const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const row = (e, i) => (
    <div key={i}><div className="finGrow"><b>{e.label}{e.overdue && <Badge tone="bad">atrasado</Badge>}</b><small>{e.overdue ? `venceu ${dm(e.originalDate)}` : `${dm(e.date)} · em ${diffDays(today, e.date)} dia(s)`}</small></div>
      <span className={"finAmt " + (e.amount >= 0 ? "positive" : "negative")}>{fmt(Math.abs(e.amount), hide)}</span></div>
  );
  return (
    <div className="finOverview">
      <div className="panelTitle" style={{ marginTop: 6 }}><h2>Central financeira</h2><button type="button" onClick={go("Fluxo de Caixa")}>Ver previsão</button></div>
      <div className="stats finStats5">
        <StatCard title="Saldo total das contas" value={fmt(fin.cashTotal, hide)} icon={<Wallet />} big onClick={go("Contas")} />
        <StatCard title="Receitas do mês" value={fmt(income, hide)} icon={<TrendingUp />} tone="pos" onClick={go("Movimentações")} />
        <StatCard title="Despesas do mês" value={fmt(expense, hide)} icon={<TrendingDown />} tone="neg" onClick={go("Movimentações")} />
        <StatCard title="Resultado mensal" value={fmt(result, hide)} icon={<PiggyBank />} tone={result >= 0 ? "pos" : "neg"} onClick={go("Análises")} />
        <StatCard title="Total de dívidas" value={fmt(debtTotal, hide)} icon={<CircleDollarSign />} tone={debtTotal > 0 ? "neg" : undefined} onClick={go("Dívidas")} />
        <StatCard title="Total investido" value={fmt(invested, hide)} icon={<LineIcon />} onClick={go("Investimentos")} />
        <StatCard title="Patrimônio líquido" value={fmt(nw.net, hide)} icon={<Scale />} tone={nw.net >= 0 ? "pos" : "neg"} big onClick={go("Patrimônio")} />
      </div>
      <div className="finGrid2">
        <div className="panel"><div className="panelTitle"><h2><ArrowDownCircle size={15} style={{ verticalAlign: "-2px" }} /> Próximos pagamentos</h2><span>30 dias</span></div>
          <div className="finList">{outs.map(row)}{!outs.length && <p className="emptyHint">Nenhum pagamento previsto.</p>}</div></div>
        <div className="panel"><div className="panelTitle"><h2><ArrowUpCircle size={15} style={{ verticalAlign: "-2px" }} /> Próximas receitas</h2><span>30 dias</span></div>
          <div className="finList">{ins.map(row)}{!ins.length && <p className="emptyHint">Nenhuma receita prevista. Cadastre salário e outras entradas em Recorrentes.</p>}</div></div>
      </div>
      {series.length > 1 && (
        <div className="panel"><div className="panelTitle"><h2><CalendarClock size={15} style={{ verticalAlign: "-2px" }} /> Evolução do patrimônio</h2><button type="button" onClick={go("Patrimônio")}>Detalhes</button></div>
          <LineChart labels={series.map((s) => labelYM(s.month))} series={[{ name: "Patrimônio líquido", color: "#4ade80", values: series.map((s) => s.net) }]} height={150} format={compact} area /></div>
      )}
    </div>
  );
}
export { num };
