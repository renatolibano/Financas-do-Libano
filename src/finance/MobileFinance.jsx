import React from "react";
import { Scale, CircleDollarSign, ArrowDownCircle, ArrowUpCircle, ChevronRight } from "lucide-react";
import { fmt } from "./ui";
import { useNetWorth } from "./summary";
import { useCashForecast } from "./useCashForecast";
import { debtRemainingOf } from "./calc";

// Resumo financeiro compacto para o celular (no estilo do painel da Visão Geral): patrimônio, dívidas e próximos 30 dias.
export default function MobileFinance({ tx, fin }) {
  const hide = fin.hideValues;
  const nw = useNetWorth(fin);
  const hasAny = fin.accounts.data.length + fin.fixed.data.length + fin.recurring.data.length + fin.debts.data.length + fin.investments.data.length > 0;
  const { events } = useCashForecast(tx, fin, 30, hasAny);
  const debtTotal = fin.debts.data.reduce((a, d) => a + debtRemainingOf(d), 0);
  const outs = events.filter((e) => e.amount < 0), ins = events.filter((e) => e.amount > 0);
  const sum = (l) => l.reduce((a, e) => a + Math.abs(e.amount), 0);
  const go = (p) => () => fin.setPage(p);
  const row = (icon, tone, label, right, page) => (
    <div className="mobileListRow" onClick={go(page)}>
      <div className={"mobileListIcon " + tone}>{icon}</div><b>{label}</b>
      <span className="mobileListRight">{right}</span><ChevronRight size={16} />
    </div>
  );
  return (
    <div className="mobileListCard">
      {row(<Scale size={16} />, "blue", "Patrimônio líquido", fmt(nw.net, hide), "Patrimônio")}
      {row(<CircleDollarSign size={16} />, "red", "Dívidas", fmt(debtTotal, hide), "Dívidas")}
      {row(<ArrowDownCircle size={16} />, "orange", "A pagar em 30 dias", outs.length ? `${outs.length} · ${fmt(sum(outs), hide)}` : "nenhum", "Fluxo de Caixa")}
      {row(<ArrowUpCircle size={16} />, "green", "A receber em 30 dias", ins.length ? `${ins.length} · ${fmt(sum(ins), hide)}` : "nenhum", "Fluxo de Caixa")}
    </div>
  );
}
