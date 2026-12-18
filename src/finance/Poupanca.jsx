import React, { useEffect, useMemo } from "react";
import { PiggyBank } from "lucide-react";
import { Field, StatCard, fmt, pct1 } from "./ui";
import { lastMonths } from "./analysis";
import { projectGrowth, monthsToGoal, savingsAccounts, addMonthsYM, ymOf, todayISO, num, r2 } from "./calc";
import { usePersistentState } from "../lib/storage";
import "./finance.css";

const span = (m) => (m == null ? "—" : m === 0 ? "já alcançada" : `${m >= 12 ? Math.floor(m / 12) + (Math.floor(m / 12) === 1 ? " ano" : " anos") : ""}${m >= 12 && m % 12 ? " e " : ""}${m % 12 || m < 12 ? (m % 12) + ((m % 12) === 1 ? " mês" : " meses") : ""}`);

// Poupança importada do banco: reserva (meses de despesa cobertos) e simulador com a taxa que VOCÊ informa.
export default function Poupanca({ fin, tx }) {
  const hide = fin.hideValues, today = todayISO(), ym = ymOf(today);
  const accs = savingsAccounts(fin.bank.accounts);
  const saved = accs.reduce((a, x) => a + num(x.balance), 0);
  const [rate, setRate] = usePersistentState("fin_savings_rate", "");
  const [monthly, setMonthly] = usePersistentState("fin_savings_monthly", "");
  const [goal, setGoal] = usePersistentState("fin_savings_goal", "");
  const [reserveMonths, setReserveMonths] = usePersistentState("fin_savings_reserve_months", "6");
  useEffect(() => { if (accs.length) [1, 2, 3].forEach((k) => tx.loadMonth(addMonthsYM(ym, -k))); /* eslint-disable-next-line */ }, [accs.length, ym]);

  // Média das despesas reais dos 3 meses anteriores (só meses que têm despesa).
  const avgExpense = useMemo(() => {
    const ms = lastMonths(tx.data, addMonthsYM(ym, -1), 3, today).filter((m) => m.expense > 0);
    return ms.length ? r2(ms.reduce((a, m) => a + m.expense, 0) / ms.length) : 0;
  }, [tx.data, ym, today]);

  const g = useMemo(() => projectGrowth({ initial: saved, monthly: num(monthly), annualReturn: num(rate), months: 120 }), [saved, monthly, rate]);
  if (!accs.length) return null;

  const covered = avgExpense > 0 ? saved / avgExpense : null;
  const target = avgExpense * num(reserveMonths), missing = Math.max(0, r2(target - saved));
  const monthGain = r2(saved * (Math.pow(1 + num(rate) / 100, 1 / 12) - 1));
  const toGoal = num(goal) > 0 && num(rate) >= 0 ? monthsToGoal({ initial_wealth: saved, monthly_contribution: num(monthly), annual_return: num(rate), inflation: 0 }, num(goal)) : undefined;

  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div className="panelTitle"><h2><PiggyBank size={15} style={{ verticalAlign: "-2px" }} /> Poupança</h2><span>{accs.length > 1 ? `${accs.length} contas` : accs[0].institution_name}</span></div>
      <div className="stats finStats3">
        <StatCard title="Saldo na poupança" value={fmt(saved, hide)} icon={<PiggyBank />} big />
        <StatCard title="Cobertura de despesas" value={covered != null ? `${covered.toFixed(1).replace(".", ",")} meses` : "—"} sub={avgExpense > 0 ? `média de ${fmt(avgExpense, hide)}/mês (últimos 3 meses)` : "sem despesas nos últimos 3 meses"} />
        <StatCard title={`Falta p/ ${num(reserveMonths) || 0} meses`} value={avgExpense > 0 ? fmt(missing, hide) : "—"} tone={missing > 0 ? undefined : "pos"} sub={avgExpense > 0 && missing === 0 ? "reserva atingida" : undefined} />
      </div>
      <div className="finForm2" style={{ marginTop: 14 }}>
        <Field label="Rendimento anual (%)" hint="A poupança segue a regra do governo (depende da Selic). Informe a taxa atual."><input type="number" step="0.01" min="0" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Ex.: 6.17" /></Field>
        <Field label="Aporte mensal (R$)"><input type="number" step="0.01" min="0" value={monthly} onChange={(e) => setMonthly(e.target.value)} /></Field>
      </div>
      <div className="finForm2">
        <Field label="Meta de saldo (R$, opcional)"><input type="number" step="0.01" min="0" value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>
        <Field label="Reserva desejada (meses de despesa)"><input type="number" step="1" min="1" value={reserveMonths} onChange={(e) => setReserveMonths(e.target.value)} /></Field>
      </div>
      {num(rate) > 0 || num(monthly) > 0 ? (
        <div className="finKV">
          <div><em>Rendimento estimado no mês</em><b>{fmt(monthGain, hide)}</b></div>
          <div><em>Em 1 ano</em><b>{fmt(g.nominal[12], hide)}</b></div>
          <div><em>Em 5 anos</em><b>{fmt(g.nominal[60], hide)}</b></div>
          <div><em>Em 10 anos</em><b>{fmt(g.nominal[120], hide)}</b></div>
          {toGoal !== undefined && <div><em>Para chegar na meta</em><b>{span(toGoal)}</b></div>}
        </div>
      ) : <p className="emptyHint">Informe a taxa anual e/ou um aporte mensal para ver a projeção.</p>}
      <p className="finNote">Projeção com a taxa que você informou (hipótese, não garantia), sem inflação. A poupança de pessoa física é isenta de Imposto de Renda. Cobertura = saldo ÷ média das despesas reais dos 3 meses anteriores.</p>
    </div>
  );
}
