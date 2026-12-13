import React, { useMemo, useState } from "react";
import { Wallet, ArrowDownCircle, ArrowUpCircle, Flag, AlertTriangle } from "lucide-react";
import { formatTxDate } from "../lib/format";
import { StatCard, Tabs, LineChart, BarChart, Badge, fmt, compact } from "./ui";
import { useCashForecast } from "./useCashForecast";
import { todayISO, addDays, diffDays, parseISO, num, r2 } from "./calc";
import "./finance.css";

const SRC = { agendada: ["Agendada", ""], recorrente: ["Recorrente", "info"], fatura: ["Fatura", "warn"], divida: ["Dívida", "bad"] };
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export default function FluxoCaixa({ tx, fin }) {
  const hide = fin.hideValues, today = todayISO(), end = addDays(today, 90);
  const [win, setWin] = useState("30");
  const data = useCashForecast(tx, fin, 90);

  const days = Number(win);
  const w = data.fc.windows.find((x) => x.days === days);
  const part = data.fc.series.slice(0, days + 1);
  const evs = data.events.filter((e) => e.date <= addDays(today, days));
  const neg = data.fc.firstNegative && data.fc.firstNegative <= addDays(today, days) ? data.fc.firstNegative : null;
  // saldo corrente ao lado de cada evento
  const listed = useMemo(() => { let bal = num(fin.cashTotal); const byDate = {}; part.forEach((s) => { byDate[s.date] = s.balance; }); return evs.map((e) => ({ ...e, after: byDate[e.date] })); }, [evs, part, fin.cashTotal]);
  const weeks = useMemo(() => {
    const n = Math.ceil(days / 7), out = [];
    for (let i = 0; i < n; i++) { const s = part.slice(i * 7, i * 7 + 7); out.push({ label: dm(s[0].date), in: r2(s.reduce((a, x) => a + x.in, 0)), out: r2(s.reduce((a, x) => a + x.out, 0)) }); }
    return out;
  }, [part, days]);

  return (
    <div className="content">
      <div className="finRow" style={{ marginBottom: 14 }}><h2 style={{ margin: 0, fontSize: 17 }}>Previsão de caixa</h2><span className="finSpace" /><Tabs value={win} onChange={setWin} tabs={[{ key: "30", label: "30 dias" }, { key: "60", label: "60 dias" }, { key: "90", label: "90 dias" }]} /></div>
      {neg && <div className="finAlert bad"><AlertTriangle size={14} style={{ verticalAlign: "-2px" }} /> Seu saldo previsto fica <b>negativo a partir de {formatTxDate(neg).slice(0, 5)}</b> (em {diffDays(today, neg)} dias). Reveja pagamentos ou antecipe receitas.</div>}
      {!neg && w?.deficit && <div className="finAlert"><AlertTriangle size={14} style={{ verticalAlign: "-2px" }} /> Nos próximos {days} dias as despesas previstas ({fmt(w.out, hide)}) superam as receitas previstas ({fmt(w.in, hide)}). O saldo cobre a diferença, mas vai diminuindo.</div>}
      {w && !neg && !w.deficit && <div className="finAlert ok">Nos próximos {days} dias as receitas previstas cobrem as despesas previstas.</div>}
      <div className="stats finStats5">
        <StatCard title="Disponível hoje" value={fmt(fin.cashTotal, hide)} icon={<Wallet />} big />
        <StatCard title="Entradas previstas" value={fmt(w?.in || 0, hide)} icon={<ArrowUpCircle />} tone="pos" />
        <StatCard title="Saídas previstas" value={fmt(w?.out || 0, hide)} icon={<ArrowDownCircle />} tone="neg" />
        <StatCard title={`Saldo em ${days} dias`} value={fmt(w?.end || 0, hide)} icon={<Flag />} tone={(w?.end || 0) >= 0 ? "pos" : "neg"} />
        <StatCard title="Menor saldo no período" value={fmt(w?.min || 0, hide)} tone={(w?.min || 0) >= 0 ? undefined : "neg"} sub={w ? `em ${dm(w.minDate)}` : undefined} />
      </div>
      <div className="panel"><div className="panelTitle"><h2>Saldo projetado dia a dia</h2></div>
        <LineChart labels={part.map((s) => dm(s.date))} series={[{ name: "Saldo", color: "#60a5fa", values: part.map((s) => s.balance) }]} area format={compact} /></div>
      <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>Entradas e saídas por semana</h2></div>
        <BarChart labels={weeks.map((x) => x.label)} series={[{ name: "Entradas", color: "#4ade80", values: weeks.map((x) => x.in) }, { name: "Saídas", color: "#ff6b6b", values: weeks.map((x) => x.out) }]} height={170} format={compact} /></div>
      <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>O que está previsto</h2><span>{listed.length} item(ns)</span></div>
        <div className="finList">
          {listed.map((e, i) => { const [l, tone] = SRC[e.source] || ["", ""]; return (
            <div key={i}><div className="finGrow"><b>{e.label}{e.overdue && <Badge tone="bad">atrasado</Badge>}<Badge tone={tone}>{l}</Badge>{e.estimated && <Badge tone="warn">estimado</Badge>}{e.projected && !e.estimated && <Badge>previsto</Badge>}</b>
              <small>{e.overdue ? `venceu em ${dm(e.originalDate)} · conta no 1º dia` : `${dm(e.date)} · em ${diffDays(today, e.date)} dia(s)`} · saldo depois: {fmt(e.after, hide)}</small></div>
              <span className={"finAmt " + (e.amount >= 0 ? "positive" : "negative")}>{e.amount >= 0 ? "+ " : "- "}{fmt(Math.abs(e.amount), hide)}</span></div>); })}
          {!listed.length && <p className="emptyHint">Nada previsto neste período. Cadastre pagamentos fixos, recorrentes, cartões e dívidas para a previsão ficar completa.</p>}
        </div>
        <p className="finNote">A previsão só inclui o que está cadastrado: movimentações agendadas, pagamentos fixos e recorrentes, faturas de cartão, parcelas de dívidas e, do banco, faturas e parcelas de empréstimo (estimadas). Compras no cartão ainda sem fatura e receitas não cadastradas não aparecem.</p>
      </div>
    </div>
  );
}
export { parseISO };
