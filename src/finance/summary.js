import { useMemo } from "react";
import { computeNetWorth, importedInvestments, debtRemainingOf, cardUsage, num } from "./calc";

// Patrimônio de agora, juntando tudo uma única vez (usado em Patrimônio, Visão Geral, Planejamento e Análises).
export function useNetWorth(fin) {
  return useMemo(() => {
    const manualInv = fin.investments.data.filter((i) => i.active !== false).reduce((a, i) => a + num(i.current_value), 0);
    const importedInv = importedInvestments(fin.bank.accounts, fin.bank.details).reduce((a, i) => a + num(i.current_value), 0);
    const debts = fin.debts.data.reduce((a, d) => a + debtRemainingOf(d), 0);
    const manualCards = fin.accounts.data.filter((a) => a.kind === "credit_card").reduce((s, c) => s + cardUsage(c, fin.bal.cardTotals[c.id]).used, 0);
    const bankCards = fin.bank.accounts.filter((a) => a.type === "CREDIT").reduce((s, a) => s + Math.max(0, num(a.balance)), 0);
    return computeNetWorth({
      cash: num(fin.cashTotal), investments: manualInv + importedInv, assets: fin.assets.data, debts, cards: manualCards + bankCards, liabilities: fin.liabilities.data,
    });
  }, [fin.cashTotal, fin.investments.data, fin.bank.accounts, fin.bank.details, fin.debts.data, fin.accounts.data, fin.bal.cardTotals, fin.assets.data, fin.liabilities.data]);
}
