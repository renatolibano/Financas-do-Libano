import { useMemo } from "react";
import { useTxRows } from "./data";
import { collectCashEvents, buildForecast, normalizeSchedule, cardInvoices, todayISO, addDays, addMonths, monthStart, ymOf, num } from "./calc";

// Previsão de caixa compartilhada (Fluxo de Caixa e Visão Geral): agendadas/pendentes, chaves de recorrência, compras de cartão.
export function useCashForecast(tx, fin, days = 90, enabled = true) {
  const today = todayISO(), end = addDays(today, days);
  const cards = fin.accounts.data.filter((a) => a.kind === "credit_card" && !a.archived);
  const ids = cards.map((c) => c.id);
  const { rows: pend } = useTxRows(tx, { key: "cf-pend:" + days, enabled, build: (q) => q.in("status", ["pending", "scheduled"]).lte("date", end), filter: (r) => ["pending", "scheduled"].includes(r.status || "paid") });
  const { rows: keyed } = useTxRows(tx, { key: "cf-keys:" + days, enabled, build: (q) => q.not("recurrence_key", "is", null).gte("date", monthStart(ymOf(today))).lte("date", end), filter: (r) => !!r.recurrence_key });
  const { rows: cardRows } = useTxRows(tx, { key: "cf-cards:" + ids.join(","), enabled: enabled && ids.length > 0, build: (q) => q.in("card_id", ids).gte("date", monthStart(ymOf(addMonths(today, -18)))), filter: (r) => ids.includes(r.card_id) });
  return useMemo(() => {
    const schedules = [...fin.fixed.data.map((x) => normalizeSchedule(x, "fixed")), ...fin.recurring.data.map((x) => normalizeSchedule(x, "recurring"))];
    const events = collectCashEvents({
      today, days, rows: pend, existingKeys: new Set(keyed.map((r) => r.recurrence_key)), schedules,
      cardInvoiceLists: cards.map((c) => ({ card: c, invoices: cardInvoices(c, cardRows, today) })),
      bankBills: fin.bank.bills || [], debts: fin.debts.data, debtPayments: fin.debtPayments.data, loans: fin.bank.loans || [],
    });
    return { events, fc: buildForecast({ today, days, startBalance: num(fin.cashTotal), events }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pend, keyed, cardRows, fin.fixed.data, fin.recurring.data, fin.accounts.data, fin.bank.bills, fin.bank.loans, fin.debts.data, fin.debtPayments.data, fin.cashTotal, today, days]);
}
