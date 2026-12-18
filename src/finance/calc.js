// Central financeira — cálculos puros (sem React, sem rede), cobertos por tests/test-finance-calc.mjs.
// Regras de integridade (iguais às das funções SQL get_transactions_balance / get_account_balances / get_card_balances):
//  • Receita/despesa = só movimentações "normal" e PAGAS. Transferência e pagamento de fatura NUNCA são receita/despesa.
//  • Compra no cartão é despesa na data da compra, mas NÃO mexe no saldo da conta — só o pagamento da fatura mexe.
//  • Transferência entre contas próprias soma 0 no total; transferência para fora das contas (ex.: aporte) tira dinheiro das contas.

// ---------- datas (sempre "AAAA-MM-DD", sem fuso) ----------
export const pad2 = (n) => String(n).padStart(2, "0");
export const isoOf = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;
export const isISO = (s) => /^\d{4}-\d{2}-\d{2}/.test(String(s || ""));
export function parseISO(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  return { y, m, d };
}
export const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
export function todayISO() {
  const d = new Date();
  return isoOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
}
export function addDays(iso, n) {
  const { y, m, d } = parseISO(iso);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return isoOf(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
// Soma k meses mantendo o "dia âncora" (31 vira 28/29/30 em meses curtos, sem derrapar nos meses seguintes).
export function addMonths(iso, k, anchorDay) {
  const { y, m, d } = parseISO(iso);
  const day = anchorDay || d;
  const total = y * 12 + (m - 1) + k;
  const ny = Math.floor(total / 12), nm = (total % 12 + 12) % 12 + 1;
  return isoOf(ny, nm, Math.min(day, daysInMonth(ny, nm)));
}
export function diffDays(a, b) {
  const A = parseISO(a), B = parseISO(b);
  return Math.round((Date.UTC(B.y, B.m - 1, B.d) - Date.UTC(A.y, A.m - 1, A.d)) / 86400000);
}
export const ymOf = (iso) => String(iso).slice(0, 7);
export const monthStart = (ym) => `${ym}-01`;
export const monthEnd = (ym) => { const [y, m] = ym.split("-").map(Number); return isoOf(y, m, daysInMonth(y, m)); };
export function addMonthsYM(ym, k) { return ymOf(addMonths(monthStart(ym), k)); }
export const MONTHS_PT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
export const MONTHS_PT_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export function labelYM(ym, long) {
  const [y, m] = ym.split("-").map(Number);
  return long ? `${MONTHS_PT_LONG[m - 1]}/${y}` : `${MONTHS_PT[m - 1]}/${String(y).slice(2)}`;
}
export const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
export const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };

// Data de uma movimentação em ISO. Linhas antigas, "DD/MM" sem ano, devolvem null (só dá pra filtrar pelo mês).
export function txISO(t) { const d = String(t?.date || ""); return isISO(d) ? d.slice(0, 10) : null; }

// ---------- classificação ----------
export const kindOf = (t) => t?.kind || "normal";
export const isCardPurchase = (t) => kindOf(t) === "normal" && !!t.card_id;
// Compra no cartão agendada que já chegou a data vira "lançada" sozinha (não exige confirmação, pois não é saída de caixa).
export function statusOf(t, today = todayISO()) {
  const s = t?.status || "paid";
  if (s === "scheduled" && isCardPurchase(t)) { const d = txISO(t); if (d && d <= today) return "paid"; }
  return s;
}
const sign = (t) => (t.type === "in" ? 1 : -1);

// Conta como receita/despesa do período?
export const isOperating = (t, today) => kindOf(t) === "normal" && statusOf(t, today) === "paid";

export function splitsOf(t) {
  if (Array.isArray(t?.splits) && t.splits.length) {
    return t.splits.map((s) => ({ cat: String(s.cat || "").trim() || "Sem categoria", subcat: s.subcat || "", value: num(s.value) }));
  }
  return [{ cat: String(t?.cat || "").trim() || "Sem categoria", subcat: t?.subcat || "", value: num(t?.value) }];
}
// Valida a divisão de uma movimentação em categorias: soma tem de fechar com o valor (tolerância de 1 centavo).
export function validateSplits(splits, total) {
  if (!Array.isArray(splits) || splits.length < 2) return { ok: false, error: "Divida em pelo menos 2 categorias." };
  if (splits.some((s) => !(num(s.value) > 0))) return { ok: false, error: "Todos os valores da divisão precisam ser maiores que zero." };
  const sum = r2(splits.reduce((a, s) => a + num(s.value), 0));
  if (Math.abs(sum - r2(total)) > 0.01) return { ok: false, error: `A soma da divisão (${sum.toFixed(2)}) precisa ser igual ao valor (${r2(total).toFixed(2)}).` };
  return { ok: true };
}

export function incomeExpense(rows, today) {
  let income = 0, expense = 0;
  for (const t of rows) {
    if (!isOperating(t, today)) continue;
    const v = num(t.value);
    if (t.type === "in") income += v; else expense += v;
  }
  income = r2(income); expense = r2(expense);
  return { income, expense, result: r2(income - expense) };
}
// Gasto por categoria (respeita divisão em várias categorias). Estorno (entrada na mesma categoria) não é tratado aqui: só saídas.
export function expenseByCategory(rows, today) {
  const map = {};
  for (const t of rows) {
    if (!isOperating(t, today) || t.type !== "out") continue;
    for (const s of splitsOf(t)) map[s.cat] = r2((map[s.cat] || 0) + s.value);
  }
  return map;
}
export function incomeByCategory(rows, today) {
  const map = {};
  for (const t of rows) {
    if (!isOperating(t, today) || t.type !== "in") continue;
    for (const s of splitsOf(t)) map[s.cat] = r2((map[s.cat] || 0) + s.value);
  }
  return map;
}

// ---------- saldos (espelha as funções SQL; usado no modo local, sem nuvem) ----------
// Só entra o que está pago e que movimentou dinheiro: compra no cartão não entra; só o pagamento da fatura.
export const isCashRow = (t) => (t.status || "paid") === "paid" && !(kindOf(t) === "normal" && t.card_id);
export function balancesFromRows(accounts, rows) {
  const acc = {};
  const legacy = { v: 0 };
  const bump = (id, v) => { if (id == null) legacy.v += v; else acc[id] = (acc[id] || 0) + v; };
  for (const t of rows) {
    if (!isCashRow(t)) continue;
    bump(t.account_id ?? null, sign(t) * num(t.value));
    if (kindOf(t) === "transfer" && t.account_to_id) bump(t.account_to_id, num(t.value));
  }
  const out = {};
  for (const a of accounts) if (a.kind !== "credit_card") out[a.id] = r2(num(a.initial_balance) + (acc[a.id] || 0));
  return { byAccount: out, unassigned: r2(legacy.v) };
}
// Efeito total das movimentações no dinheiro (igual a get_transactions_balance).
export function cashEffect(rows) {
  let s = 0;
  for (const t of rows) {
    if (!isCashRow(t)) continue;
    if (kindOf(t) === "transfer" && t.account_to_id) continue;
    s += sign(t) * num(t.value);
  }
  return r2(s);
}
// Compras e pagamentos por cartão (igual a get_card_balances).
export function cardTotalsFromRows(rows) {
  const out = {};
  for (const t of rows) {
    if (!t.card_id) continue;
    const o = out[t.card_id] || (out[t.card_id] = { purchases: 0, payments: 0 });
    if (kindOf(t) === "normal") o.purchases += t.type === "out" ? num(t.value) : -num(t.value);
    else if (kindOf(t) === "card_payment" && (t.status || "paid") === "paid") o.payments += num(t.value);
  }
  for (const k in out) { out[k].purchases = r2(out[k].purchases); out[k].payments = r2(out[k].payments); }
  return out;
}

// ---------- parcelamento ----------
// Divide em n parcelas em centavos exatos: a última absorve a diferença (100 em 3 → 33,33 / 33,33 / 33,34).
export function splitAmount(total, n) {
  const cents = Math.round(num(total) * 100);
  const base = Math.floor(cents / n);
  const arr = Array.from({ length: n }, () => base);
  arr[n - 1] += cents - base * n;
  return arr.map((c) => c / 100);
}
// Gera as linhas de um parcelamento. 'first' = primeira parcela; as demais saem 1 mês depois uma da outra, no mesmo dia.
// Parcela com data futura fica "agendada"; a primeira respeita o status escolhido (ex.: paga hoje).
export function buildInstallmentRows({ base, total, n, firstDate, group, today = todayISO(), firstStatus = "paid" }) {
  const values = splitAmount(total, n);
  const anchor = parseISO(firstDate).d;
  return values.map((value, i) => {
    const date = addMonths(firstDate, i, anchor);
    const status = i === 0 ? firstStatus : date > today ? "scheduled" : firstStatus;
    return { ...base, desc: `${base.desc} (${i + 1}/${n})`, value, date, status, installment_group: group, installment_no: i + 1, installment_total: n };
  });
}

// ---------- cartão de crédito: faturas ----------
// Compra no dia <= fechamento entra na fatura que fecha neste mês; depois do fechamento, na do mês seguinte.
export function cycleOf(dateISO, closingDay) {
  const { y, m, d } = parseISO(dateISO);
  const close = Math.min(closingDay, daysInMonth(y, m));
  if (d <= close) return { y, m };
  const next = addMonths(isoOf(y, m, 1), 1);
  const p = parseISO(next);
  return { y: p.y, m: p.m };
}
export function invoiceDates(cycle, closingDay, dueDay) {
  const close = isoOf(cycle.y, cycle.m, Math.min(closingDay, daysInMonth(cycle.y, cycle.m)));
  // vencimento depois do fechamento no mesmo mês, senão no mês seguinte (ex.: fecha dia 25, vence dia 5 → mês seguinte)
  const dueBase = dueDay > closingDay ? isoOf(cycle.y, cycle.m, 1) : addMonths(isoOf(cycle.y, cycle.m, 1), 1);
  const p = parseISO(dueBase);
  const due = isoOf(p.y, p.m, Math.min(dueDay, daysInMonth(p.y, p.m)));
  return { close, due, key: ymOf(due) };
}
export function invoiceKeyOf(dateISO, closingDay, dueDay) {
  return invoiceDates(cycleOf(dateISO, closingDay), closingDay, dueDay).key;
}
// Faturas de um cartão a partir das compras (kind normal) e dos pagamentos (kind card_payment com invoice_ref).
// status: paid | overdue | closed | open. "open" inclui a fatura corrente e as futuras (projeção por parcelas).
export function cardInvoices(card, rows, today = todayISO()) {
  const closing = card.closing_day || 28, due = card.due_day || 10;
  const map = {};
  const get = (key, cycle) => map[key] || (map[key] = { key, ...invoiceDates(cycle, closing, due), total: 0, paid: 0, items: [], payments: [] });
  const loose = [];
  for (const t of rows) {
    if (t.card_id !== card.id) continue;
    if (kindOf(t) === "normal") {
      const d = txISO(t); if (!d) continue;
      const cy = cycleOf(d, closing);
      const inv = get(invoiceDates(cy, closing, due).key, cy);
      inv.total += t.type === "out" ? num(t.value) : -num(t.value);
      inv.items.push(t);
    } else if (kindOf(t) === "card_payment" && (t.status || "paid") === "paid") {
      if (t.invoice_ref) {
        const key = t.invoice_ref;
        if (!map[key]) { const [yy, mm] = key.split("-").map(Number); const dd = invoiceDates({ y: yy, m: mm }, closing, due); map[key] = { key, ...dd, total: 0, paid: 0, items: [], payments: [] }; }
        map[key].paid += num(t.value); map[key].payments.push(t);
      } else loose.push(t);
    }
  }
  const list = Object.values(map).sort((a, b) => a.due.localeCompare(b.due));
  for (const t of loose.sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    let left = num(t.value);
    for (const inv of list) { const room = Math.max(0, r2(inv.total) - inv.paid); const use = Math.min(room, left); inv.paid += use; left -= use; if (left <= 0.005) break; }
  }
  for (const inv of list) {
    inv.total = r2(inv.total); inv.paid = r2(inv.paid);
    inv.remaining = Math.max(0, r2(inv.total - inv.paid));
    inv.status = inv.total > 0 && inv.remaining <= 0.005 ? "paid" : inv.remaining > 0.005 && today > inv.due ? "overdue" : inv.remaining > 0.005 && today > inv.close ? "closed" : "open";
    inv.items.sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  return list;
}
export function cardUsage(card, totals) {
  const t = totals || { purchases: 0, payments: 0 };
  const used = Math.max(0, r2(t.purchases - t.payments));
  const limit = num(card.credit_limit);
  return { used, limit, available: limit > 0 ? r2(limit - used) : null };
}

// ---------- dívidas ----------
// Saldo devedor: o informado (ex.: do contrato) ou, se vazio, total - pago (comportamento antigo).
export function debtRemainingOf(d) {
  if (d && d.current_balance != null && d.current_balance !== "" && Number.isFinite(Number(d.current_balance))) return Math.max(0, Number(d.current_balance));
  return Math.max(0, num(d?.total) - num(d?.paid));
}

// ---------- filtros do extrato ----------
// f = { q, type: all|in|out|transfer|card, status: all|paid|pending|scheduled, cat, accountId, from, to, tag }
export function filterTransactions(rows, f = {}, today = todayISO()) {
  const term = String(f.q || "").trim().toLowerCase();
  return rows.filter((t) => {
    const k = kindOf(t);
    if (f.type && f.type !== "all") {
      if (f.type === "in" || f.type === "out") { if (k !== "normal" || t.type !== f.type) return false; }
      else if (f.type === "transfer") { if (k === "normal") return false; }
      else if (f.type === "card") { if (!t.card_id) return false; }
    }
    if (f.status && f.status !== "all" && statusOf(t, today) !== f.status) return false;
    if (f.cat && f.cat !== "all" && !splitsOf(t).some((s) => s.cat === f.cat)) return false;
    if (f.accountId && f.accountId !== "all" && t.account_id !== f.accountId && t.account_to_id !== f.accountId && t.card_id !== f.accountId) return false;
    const d = txISO(t);
    if (d) { if (f.from && d < f.from) return false; if (f.to && d > f.to) return false; }
    if (f.tag && !(Array.isArray(t.tags) ? t.tags : []).includes(f.tag)) return false;
    if (term) {
      const hay = [t.desc, t.cat, t.subcat, t.notes, t.payment_method, ...(Array.isArray(t.tags) ? t.tags : []), ...splitsOf(t).map((s) => s.cat)].join(" ").toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}
export function sortTransactions(rows) {
  return rows.slice().sort((a, b) => {
    const da = txISO(a) || "", db = txISO(b) || "";
    if (da !== db) return db.localeCompare(da);
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
}
// Prepara a linha para "duplicar": mesma descrição/valor/categoria, data de hoje, sem vínculos de parcela, recorrência ou comprovante.
export function duplicateRow(t, today = todayISO()) {
  const { id, created_at, user_id, recurrence_key, installment_group, installment_no, installment_total, attachment_path, pluggy_transaction_id, bank_connection_id, source, debt_id, invoice_ref, ...rest } = t;
  return { ...rest, date: today, status: "paid" };
}

// ---------- contas: evolução do saldo ----------
// Efeito de uma movimentação paga no saldo de UMA conta.
export function accountDelta(t, accountId) {
  if (!isCashRow(t)) return 0;
  let d = 0;
  if (t.account_id === accountId) d += sign(t) * num(t.value);
  if (kindOf(t) === "transfer" && t.account_to_id === accountId) d += num(t.value);
  return d;
}
// Saldo no fim de cada um dos últimos `months` meses, calculado "de trás pra frente" a partir do saldo atual:
// não precisa do histórico inteiro, só das movimentações do período mostrado.
export function balanceSeriesBackward(currentBalance, rows, accountId, months = 12, today = todayISO()) {
  const out = [];
  const curYM = ymOf(today);
  for (let i = months - 1; i >= 0; i--) {
    const ym = addMonthsYM(curYM, -i);
    const end = monthEnd(ym);
    let after = 0;
    for (const t of rows) { const d = txISO(t); if (d && d > end) after += accountDelta(t, accountId); }
    out.push({ ym, balance: r2(currentBalance - after) });
  }
  return out;
}

// ---------- cartão: visão geral ----------
// Fatura "aberta" agora = a primeira cujo fechamento ainda não passou.
export function currentInvoice(invoices, today = todayISO()) {
  return invoices.filter((i) => i.close >= today).sort((a, b) => a.close.localeCompare(b.close))[0] || null;
}
// Faturas já fechadas e ainda não pagas (inclui vencidas).
export function unpaidClosedInvoices(invoices, today = todayISO()) {
  return invoices.filter((i) => i.close < today && i.remaining > 0.005).sort((a, b) => a.due.localeCompare(b.due));
}
// Projeção das próximas faturas (mês de vencimento → total), incluindo parcelas futuras já lançadas.
export function invoiceProjection(invoices, today = todayISO(), count = 6) {
  const cur = currentInvoice(invoices, today);
  const startKey = cur ? cur.key : ymOf(today);
  const out = [];
  for (let i = 0; i < count; i++) {
    const key = addMonthsYM(startKey, i);
    const inv = invoices.find((x) => x.key === key);
    out.push({ key, total: inv ? inv.total : 0, remaining: inv ? inv.remaining : 0 });
  }
  return out;
}
// Compras que ainda não foram pagas: itens das faturas com saldo em aberto.
export function unpaidPurchases(invoices) {
  const list = [];
  for (const inv of invoices) {
    if (inv.remaining <= 0.005) continue;
    for (const t of inv.items) if (t.type === "out") list.push({ ...t, invoiceKey: inv.key, invoiceDue: inv.due });
  }
  return list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// ---------- pagamentos fixos e recorrentes ----------
export const FREQUENCIES = { weekly: "Semanal", biweekly: "Quinzenal", monthly: "Mensal", bimonthly: "Bimestral", quarterly: "Trimestral", semiannual: "Semestral", yearly: "Anual" };
const MONTH_STEP = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, yearly: 12 };
const DAY_STEP = { weekly: 7, biweekly: 14 };
export const scheduleKey = (source, id, dateISO) => `${source}:${id}:${dateISO}`;
export function parseScheduleKey(key) {
  const m = /^(fixed|recurring):(.+):(\d{4}-\d{2}-\d{2})$/.exec(String(key || ""));
  return m ? { source: m[1], id: m[2], date: m[3] } : null;
}
// Une os dois cadastros (pagamentos fixos antigos e recorrentes) numa forma única.
export function normalizeSchedule(item, source) {
  const isFixed = source === "fixed";
  const skipped = new Set(Array.isArray(item.skipped_keys) ? item.skipped_keys : []);
  return {
    source, id: item.id, name: item.name, value: num(item.value), cat: item.cat || (isFixed ? "Contas fixas" : "Assinaturas"), subcat: item.subcat || null,
    type: isFixed ? "out" : item.type === "in" ? "in" : "out", frequency: isFixed ? "monthly" : item.frequency || "monthly",
    day: Number(item.day) || null, start: item.start_date || null, end: item.end_date || null,
    accountId: item.account_id || null, cardId: item.card_id || null, method: item.payment_method || null,
    active: item.active !== false, skipped,
  };
}
// Datas (ISO) em que o item cai dentro de [from, to], respeitando início/término e o dia âncora (31 → último dia do mês curto).
export function occurrencesOf(s, from, to) {
  const out = [];
  if (!s.active || from > to) return out;
  const inRange = (d) => d >= from && d <= to && (!s.start || d >= s.start) && (!s.end || d <= s.end);
  if (DAY_STEP[s.frequency]) {
    const step = DAY_STEP[s.frequency], base = s.start || from;
    let d = base;
    if (d < from) d = addDays(d, Math.ceil(diffDays(d, from) / step) * step);
    for (; d <= to; d = addDays(d, step)) if (inRange(d)) out.push(d);
    return out;
  }
  const step = MONTH_STEP[s.frequency] || 1;
  const anchorDay = s.day || (s.start ? parseISO(s.start).d : parseISO(from).d);
  const baseYM = s.start ? ymOf(s.start) : ymOf(from);
  let k = 0;
  if (ymOf(from) > baseYM) { const a = parseISO(baseYM + "-01"), b = parseISO(from); k = Math.max(0, Math.floor(((b.y - a.y) * 12 + (b.m - a.m)) / step) - 1) * step; }
  for (let guard = 0; guard < 600; guard++, k += step) {
    const d = addMonths(baseYM + "-01", k, anchorDay);
    if (d > to) break;
    if (inRange(d)) out.push(d);
  }
  return out;
}
// Ocorrências que ainda não viraram movimentação e não foram dispensadas.
export function pendingOccurrences(schedules, from, to, existingKeys) {
  const out = [];
  for (const s of schedules) for (const date of occurrencesOf(s, from, to)) {
    const key = scheduleKey(s.source, s.id, date);
    if (existingKeys.has(key) || s.skipped.has(key)) continue;
    out.push({ key, date, sch: s });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
// Linha de movimentação "agendada" gerada por uma ocorrência (confirmar/alterar o valor acontece depois, na agenda).
export function occurrenceRow(o) {
  const s = o.sch;
  return {
    desc: s.name, value: s.value, type: s.type, date: o.date, kind: "normal", status: "scheduled", cat: s.cat, subcat: s.subcat,
    account_id: s.cardId ? null : s.accountId, card_id: s.cardId || null, payment_method: s.method || (s.cardId ? "Crédito" : null), recurrence_key: o.key,
  };
}
// Próximos vencimentos (para o painel): ocorrências futuras dos cadastros, geradas ou não.
export function upcomingOccurrences(schedules, today, days = 30) {
  const all = [];
  for (const s of schedules) for (const date of occurrencesOf(s, today, addDays(today, days))) {
    if (s.skipped.has(scheduleKey(s.source, s.id, date))) continue;
    all.push({ date, sch: s, key: scheduleKey(s.source, s.id, date) });
  }
  return all.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- dívidas: juros, quitação e amortização ----------
// Taxa mensal (decimal) a partir da taxa informada (% ao mês ou % ao ano, esta convertida por juros compostos).
export function monthlyRateOf(d) {
  const r = num(d?.interest_rate) / 100;
  if (!(r > 0)) return 0;
  return d?.rate_period === "year" ? Math.pow(1 + r, 1 / 12) - 1 : r;
}
// Quantos meses para quitar `balance` pagando `payment` por mês com juros `i` (decimal ao mês). null = nunca quita.
export function payoffMonths(balance, i, payment) {
  if (!(balance > 0)) return 0;
  if (!(payment > 0)) return null;
  if (!(i > 0)) return Math.ceil(balance / payment - 1e-9);
  if (payment <= balance * i + 1e-9) return null;
  return Math.ceil(-Math.log(1 - (balance * i) / payment) / Math.log(1 + i) - 1e-9);
}
// Simulação simples: quanto se paga no total e quanto disso é juros (última parcela ajustada).
export function simulatePayoff(balance, i, payment) {
  const n = payoffMonths(balance, i, payment);
  if (n == null) return { months: null, totalPaid: null, interest: null };
  let b = balance, paid = 0;
  for (let k = 0; k < n; k++) { b = b * (1 + i); const p = Math.min(payment, b); b -= p; paid += p; }
  return { months: n, totalPaid: r2(paid), interest: r2(paid - balance) };
}
// Tabela de amortização: Price (parcela fixa) ou SAC (amortização fixa).
export function amortizationSchedule({ principal, monthlyRate, n, system = "price" }) {
  const rows = []; let bal = principal;
  if (!(principal > 0) || !(n > 0)) return rows;
  const pmt = system === "sac" ? 0 : monthlyRate > 0 ? (principal * monthlyRate) / (1 - Math.pow(1 + monthlyRate, -n)) : principal / n;
  for (let k = 1; k <= n; k++) {
    const interest = bal * monthlyRate;
    const amort = system === "sac" ? principal / n : pmt - interest;
    const payment = interest + amort;
    bal = Math.max(0, bal - amort);
    rows.push({ k, payment: r2(payment), interest: r2(interest), amortization: r2(amort), balance: k === n ? 0 : r2(bal) });
  }
  return rows;
}
// Próximo vencimento: pelo dia do mês cadastrado (due_day) ou pelo texto antigo "dd/mm".
export function nextDueISO(d, today = todayISO(), afterPayment = false) {
  const t = parseISO(today);
  let day = Number(d?.due_day) || 0, month = null;
  if (!day) { const m = /^(\d{1,2})\/(\d{1,2})/.exec(String(d?.next || "")); if (!m) return null; day = Number(m[1]); month = Number(m[2]); }
  if (month) {
    let y = t.y, cand = isoOf(y, month, Math.min(day, daysInMonth(y, month)));
    if (cand < today) { y += 1; cand = isoOf(y, month, Math.min(day, daysInMonth(y, month))); }
    return cand;
  }
  let cand = isoOf(t.y, t.m, Math.min(day, daysInMonth(t.y, t.m)));
  if (cand < today || afterPayment) cand = addMonths(isoOf(t.y, t.m, 1), cand < today || afterPayment ? 1 : 0, day);
  return cand;
}
// Previsão de quitação (sempre uma ESTIMATIVA): usa parcela e juros se houver; senão, parcelas que faltam.
export function estimatePayoff(d, paymentsCount = 0, today = todayISO()) {
  const rem = debtRemainingOf(d);
  if (rem <= 0.005) return { done: true };
  const pay = num(d.installment_value), i = monthlyRateOf(d);
  let months = null;
  if (pay > 0) months = payoffMonths(rem, i, pay);
  else if (num(d.installments_total) > 0) months = Math.max(0, num(d.installments_total) - paymentsCount);
  if (months == null) return { never: pay > 0, months: null };
  const first = nextDueISO(d, today) || addMonths(today, 1);
  return { months, date: months > 0 ? addMonths(first, months - 1, parseISO(first).d) : first, estimated: true };
}
// Evolução do saldo devedor: ponto inicial + saldo depois de cada pagamento registrado.
export function debtBalanceSeries(d, payments) {
  const start = d.start_date || String(d.created_at || "").slice(0, 10) || todayISO();
  const initial = num(d.initial_amount) > 0 ? num(d.initial_amount) : num(d.total);
  const pts = [{ date: start, balance: r2(initial) }];
  payments.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach((p) => { if (p.balance_after != null) pts.push({ date: String(p.date).slice(0, 10), balance: r2(num(p.balance_after)) }); });
  return pts;
}

// ---------- investimentos ----------
export const ASSET_CLASSES = {
  tesouro: "Tesouro Direto", cdb: "CDB", lci_lca: "LCI / LCA", acoes: "Ações", fii: "Fundos imobiliários (FIIs)", etf: "ETFs",
  fundos: "Fundos de investimento", previdencia: "Previdência privada", cripto: "Criptomoedas", outro: "Outros",
};
// Rótulo do tipo de conta informado pelo banco (Pluggy): conta corrente ou poupança.
export function bankSubtypeLabel(subtype) {
  const k = String(subtype || "").toUpperCase();
  if (k === "SAVINGS_ACCOUNT") return "Poupança";
  if (k === "CHECKING_ACCOUNT") return "Conta corrente";
  return "";
}
// Contas importadas do banco que são poupança.
export const savingsAccounts = (bankAccounts) => (bankAccounts || []).filter((a) => a.type === "BANK" && String(a.subtype || "").toUpperCase() === "SAVINGS_ACCOUNT");
// Classe a partir do tipo/subtipo que o banco (Pluggy) informa — só classifica, nunca inventa valores.
export function assetClassOfPluggy(kind, subtype) {
  const k = `${kind || ""} ${subtype || ""}`.toUpperCase();
  if (/TREASUR|TESOURO/.test(k)) return "tesouro";
  if (/\bCDB\b/.test(k)) return "cdb";
  if (/\bLCI\b|\bLCA\b/.test(k)) return "lci_lca";
  if (/REAL_ESTATE|\bFII\b/.test(k)) return "fii";
  if (/\bETF\b/.test(k)) return "etf";
  if (/EQUITY|STOCK|ACAO|AÇÃO/.test(k)) return "acoes";
  if (/PENSION|PREVID/.test(k)) return "previdencia";
  if (/CRYPTO|CRIPTO/.test(k)) return "cripto";
  if (/FUND|FUNDO/.test(k)) return "fundos";
  return "outro";
}
// Investimentos que vêm do banco (somente leitura) no mesmo formato dos cadastrados à mão.
export function importedInvestments(bankAccounts, details) {
  return bankAccounts.filter((a) => a.type === "INVESTMENT").map((a) => {
    const d = details.find((x) => x.pluggy_account_id === a.pluggy_account_id) || {};
    const cur = a.balance != null ? num(a.balance) : 0;
    return {
      id: "bank:" + a.pluggy_account_id, imported: true, name: a.name || "Investimento", institution: a.institution_name || d.issuer || null,
      asset_class: assetClassOfPluggy(d.kind, a.subtype), invested: d.invested_amount != null ? num(d.invested_amount) : null, current_value: cur,
      profit: d.profit != null ? num(d.profit) : null, due_date: d.due_date || null, applied_on: d.issue_date || null, rate_label: d.rate_label || null,
      data_source: "imported", active: true,
    };
  });
}
// Resultado = valor atual + o que já saiu (retiradas + rendimentos recebidos) − o que entrou (aportes) − taxas.
export function investmentStats(inv, moves = []) {
  let invested = 0, withdrawn = 0, income = 0, fees = 0;
  for (const m of moves) {
    const v = num(m.amount);
    if (m.kind === "aporte") invested += v; else if (m.kind === "retirada") withdrawn += v; else if (m.kind === "rendimento") income += v; else if (m.kind === "taxa") fees += v;
  }
  const current = num(inv.current_value);
  const base = moves.length ? invested : num(inv.invested);
  const result = r2(current + withdrawn + income - base - fees);
  return { invested: r2(base), withdrawn: r2(withdrawn), income: r2(income), fees: r2(fees), current: r2(current), result, pct: base > 0 ? (result / base) * 100 : null };
}
// Efeito de um registro no ativo (valor atual, quantidade e preço médio).
export function applyInvestMove(inv, m) {
  const cur = num(inv.current_value), qty = inv.quantity != null ? num(inv.quantity) : null, avg = inv.avg_price != null ? num(inv.avg_price) : null;
  const out = { current_value: cur, invested: num(inv.invested), quantity: inv.quantity, avg_price: inv.avg_price };
  const v = num(m.amount);
  if (m.kind === "aporte") {
    out.current_value = r2(cur + v); out.invested = r2(num(inv.invested) + v);
    if (m.quantity > 0) {
      const nq = (qty || 0) + num(m.quantity);
      const price = m.price > 0 ? num(m.price) : v / num(m.quantity);
      out.avg_price = r2((((qty || 0) * (avg || 0)) + num(m.quantity) * price) / nq); out.quantity = nq;
    }
  } else if (m.kind === "retirada") {
    out.current_value = r2(Math.max(0, cur - v));
    if (m.quantity > 0 && qty != null) out.quantity = Math.max(0, qty - num(m.quantity));
  } else if (m.kind === "valor") out.current_value = r2(v);
  return out;
}
export function allocationByClass(invs) {
  const map = {};
  for (const i of invs) { if (i.active === false) continue; map[i.asset_class || "outro"] = r2((map[i.asset_class || "outro"] || 0) + num(i.current_value)); }
  return Object.entries(map).filter(([, v]) => v > 0).map(([k, v]) => ({ key: k, label: ASSET_CLASSES[k] || k, value: v })).sort((a, b) => b.value - a.value);
}
// Valor da carteira (só dos cadastrados à mão, que têm histórico) no fim de cada mês, usando o "valor depois" de cada registro.
export function portfolioSeries(invs, moves, months = 12, today = todayISO()) {
  const byInv = {};
  moves.forEach((m, idx) => { if (m.value_after != null) (byInv[m.investment_id] || (byInv[m.investment_id] = [])).push({ ...m, idx }); });
  for (const k in byInv) byInv[k].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.idx - b.idx);
  const out = [], cur = ymOf(today);
  for (let i = months - 1; i >= 0; i--) {
    const ym = addMonthsYM(cur, -i), end = monthEnd(ym);
    let total = 0;
    for (const inv of invs) {
      const list = byInv[inv.id] || []; let v = null;
      for (const m of list) { if (String(m.date).slice(0, 10) <= end) v = num(m.value_after); else break; }
      if (v == null && i === 0 && !list.length) v = num(inv.current_value);
      total += v || 0;
    }
    out.push({ ym, value: r2(total) });
  }
  return out;
}
export function incomeByMonth(moves, months = 12, today = todayISO()) {
  const cur = ymOf(today), map = {};
  moves.forEach((m) => { if (m.kind === "rendimento") { const ym = String(m.date).slice(0, 7); map[ym] = r2((map[ym] || 0) + num(m.amount)); } });
  return Array.from({ length: months }, (_, i) => { const ym = addMonthsYM(cur, -(months - 1 - i)); return { ym, value: map[ym] || 0 }; });
}

// ---------- patrimônio ----------
export const ASSET_KINDS = { imovel: "Imóvel", veiculo: "Veículo", reserva: "Reserva em dinheiro", investimento: "Investimento fora do app", outro: "Outro bem" };
export const LIABILITY_KINDS = { financiamento: "Financiamento", emprestimo: "Empréstimo", outro: "Outra obrigação" };
// Patrimônio líquido = ativos − passivos. Cada item entra UMA vez:
//  contas (saldo) + investimentos (cadastrados/importados) + bens cadastrados  |  dívidas + faturas de cartão em aberto + obrigações cadastradas.
export function computeNetWorth({ cash = 0, savings = 0, investments = 0, assets = [], debts = 0, cards = 0, liabilities = [] }) {
  const items = [];
  const push = (group, key, label, value) => { if (Math.abs(value) > 0.004) items.push({ group, key, label, value: r2(value) }); };
  push("assets", "contas", "Contas e dinheiro", cash);
  push("assets", "poupanca", "Poupança", savings);
  push("assets", "investimentos", "Investimentos", investments);
  const byKind = {};
  assets.forEach((a) => { byKind[a.kind || "outro"] = (byKind[a.kind || "outro"] || 0) + num(a.value); });
  for (const k in byKind) push("assets", "bem:" + k, ASSET_KINDS[k] || k, byKind[k]);
  push("liabilities", "dividas", "Dívidas e empréstimos", debts);
  push("liabilities", "cartoes", "Cartões de crédito (a pagar)", cards);
  const lk = {};
  liabilities.forEach((l) => { lk[l.kind || "outro"] = (lk[l.kind || "outro"] || 0) + num(l.value); });
  for (const k in lk) push("liabilities", "obr:" + k, LIABILITY_KINDS[k] || k, lk[k]);
  const sum = (g) => r2(items.filter((i) => i.group === g).reduce((a, i) => a + i.value, 0));
  const assetsTotal = sum("assets"), liabilitiesTotal = sum("liabilities");
  return { items, assets: assetsTotal, liabilities: liabilitiesTotal, net: r2(assetsTotal - liabilitiesTotal) };
}
// Regra para gravar a "fotografia" do mês: não existe ainda ou mudou mais que 50 centavos.
export function needsSnapshot(existing, nw) {
  if (!existing) return true;
  return Math.abs(num(existing.assets) - nw.assets) > 0.5 || Math.abs(num(existing.liabilities) - nw.liabilities) > 0.5;
}
// Série mensal para o gráfico: fotografias salvas + (se faltar) o mês atual calculado agora.
export function netWorthSeries(snapshots, nw, today = todayISO()) {
  const map = {};
  snapshots.forEach((s) => { map[s.month] = { month: s.month, assets: num(s.assets), liabilities: num(s.liabilities), net: num(s.net) }; });
  const cur = ymOf(today);
  map[cur] = { month: cur, assets: nw.assets, liabilities: nw.liabilities, net: nw.net };
  return Object.values(map).sort((a, b) => a.month.localeCompare(b.month));
}

// ---------- orçamento ----------
// Mesmos limites do app: verde até 75%, amarelo de 75% a 100%, vermelho acima de 100%.
export const budgetToneOf = (pct) => (pct > 100 ? "over" : pct >= 75 ? "warn" : "ok");
export function budgetRows(budgets, spentMap, prevMap = {}) {
  return budgets.map((b) => {
    const limit = num(b.limit_value), spent = num(spentMap[b.cat]), prev = num(prevMap[b.cat]);
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    return { id: b.id, cat: b.cat, limit, spent, prev, pct, remaining: r2(limit - spent), tone: budgetToneOf(pct), delta: r2(spent - prev), deltaPct: prev > 0 ? ((spent - prev) / prev) * 100 : null };
  });
}
// Categorias que subiram em relação ao período anterior (aumento de pelo menos `minDelta` reais e `minPct` %, ou categoria nova).
export function categoryChanges(cur, prev, { minDelta = 30, minPct = 15 } = {}) {
  const cats = new Set([...Object.keys(cur), ...Object.keys(prev)]);
  const out = [];
  for (const c of cats) {
    const a = num(cur[c]), b = num(prev[c]), delta = r2(a - b);
    out.push({ cat: c, cur: a, prev: b, delta, pct: b > 0 ? (delta / b) * 100 : null, isNew: b === 0 && a > 0 });
  }
  const up = out.filter((x) => x.delta >= minDelta && (x.isNew || x.pct >= minPct)).sort((a, b) => b.delta - a.delta);
  const down = out.filter((x) => x.delta <= -minDelta && x.pct != null && x.pct <= -minPct).sort((a, b) => a.delta - b.delta);
  return { up, down, all: out.sort((a, b) => b.cur - a.cur) };
}
// Linhas (movimentações carregadas) de um mês AAAA-MM.
export function rowsOfMonth(rows, ym) { return rows.filter((t) => String(t.date || "").slice(0, 7) === ym); }

// ---------- planejamento de longo prazo (PROJEÇÕES com taxas hipotéticas — não são garantia) ----------
export const HORIZONS = [1, 5, 10, 20, 30];
const monthlyFromAnnual = (pct) => Math.pow(1 + num(pct) / 100, 1 / 12) - 1;
// Evolução mês a mês: V(k) = V(k-1)·(1+i) + aporte (no fim do mês). "Real" desconta a inflação estimada.
export function projectGrowth({ initial = 0, monthly = 0, annualReturn = 0, inflation = 0, months = 12, indexContribution = false }) {
  const i = monthlyFromAnnual(annualReturn), infl = num(inflation) / 100;
  const nominal = [r2(initial)], real = [r2(initial)], contributed = [r2(initial)];
  let v = num(initial), c = num(initial);
  for (let k = 1; k <= months; k++) {
    const contrib = indexContribution ? num(monthly) * Math.pow(1 + infl, Math.floor((k - 1) / 12)) : num(monthly);
    v = v * (1 + i) + contrib; c += contrib;
    nominal.push(r2(v)); contributed.push(r2(c)); real.push(r2(v / Math.pow(1 + infl, k / 12)));
  }
  return { nominal, real, contributed };
}
export function projectScenario(s, horizons = HORIZONS) {
  const max = Math.max(...horizons) * 12;
  const g = projectGrowth({ initial: s.initial_wealth, monthly: s.monthly_contribution, annualReturn: s.annual_return, inflation: s.inflation, months: max, indexContribution: !!s.index_contribution });
  const table = horizons.map((y) => ({ years: y, nominal: g.nominal[y * 12], real: g.real[y * 12], contributed: g.contributed[y * 12], gain: r2(g.nominal[y * 12] - g.contributed[y * 12]) }));
  return { growth: g, table };
}
// Primeiro mês em que o patrimônio projetado alcança a meta (null = não alcança em `capYears`).
export function monthsToGoal(s, goal, { real = false, capYears = 100 } = {}) {
  if (!(goal > 0)) return null;
  const g = projectGrowth({ initial: s.initial_wealth, monthly: s.monthly_contribution, annualReturn: s.annual_return, inflation: s.inflation, months: capYears * 12, indexContribution: !!s.index_contribution });
  const arr = real ? g.real : g.nominal;
  for (let k = 0; k < arr.length; k++) if (arr[k] >= goal) return k;
  return null;
}
// Aporte mensal necessário para chegar a `goal` em `years` anos com a taxa informada.
export function requiredContribution({ goal, years, initial = 0, annualReturn = 0 }) {
  const n = Math.round(years * 12);
  if (!(n > 0) || !(goal > 0)) return null;
  const i = monthlyFromAnnual(annualReturn);
  const grown = num(initial) * Math.pow(1 + i, n);
  if (grown >= goal) return 0;
  const c = i > 0 ? ((goal - grown) * i) / (Math.pow(1 + i, n) - 1) : (goal - grown) / n;
  return Math.ceil(c * 100 - 1e-9) / 100; // arredonda para cima: o aporte arredondado nunca fica abaixo do necessário
}
// Quanto sobra por mês depois das despesas e do aporte planejado (negativo = o plano não fecha).
export const scenarioSurplus = (s) => r2(num(s.monthly_income) - num(s.monthly_expense) - num(s.monthly_contribution));
// Série anual para o gráfico (ano 0 a N).
export function yearlyPoints(growth, years) { return Array.from({ length: years + 1 }, (_, y) => ({ year: y, nominal: growth.nominal[y * 12], real: growth.real[y * 12], contributed: growth.contributed[y * 12] })); }

// ---------- fluxo de caixa e previsões ----------
// Junta tudo que ainda vai entrar/sair do dinheiro nos próximos dias. Cada compromisso entra UMA vez:
//  • agendadas/pendentes (inclui as geradas por recorrência) • recorrências ainda não geradas (virtuais, sem repetir as existentes)
//  • faturas de cartão em aberto (no vencimento — compras no cartão não saem da conta antes disso)
//  • parcelas de dívidas (se já não houver pagamento/agendamento no mês) • faturas e parcelas vindas do banco (estimadas).
export function collectCashEvents({ today = todayISO(), days = 90, rows = [], existingKeys = new Set(), schedules = [], cardInvoiceLists = [], bankBills = [], debts = [], debtPayments = [], loans = [] }) {
  const end = addDays(today, days), ev = [];
  const put = (date, amount, label, source, extra = {}) => {
    if (!date || !amount) return;
    const overdue = date < today;
    const d = overdue ? today : date;
    if (d > end) return;
    ev.push({ date: d, originalDate: date, amount: r2(amount), label, source, overdue, ...extra });
  };
  for (const t of rows) {
    const st = t.status || "paid";
    if (st === "paid") continue;
    const k = kindOf(t), d = txISO(t);
    if (!d) continue;
    if (k === "normal" && !t.card_id) put(d, sign(t) * num(t.value), t.desc, t.recurrence_key ? "recorrente" : "agendada");
    else if (k === "transfer" && !t.account_to_id) put(d, sign(t) * num(t.value), t.desc, "agendada");
  }
  for (const o of pendingOccurrences(schedules.map((s) => ({ ...s, start: s.start || today })), today, end, existingKeys)) {
    if (o.sch.cardId) continue;
    put(o.date, (o.sch.type === "in" ? 1 : -1) * o.sch.value, o.sch.name, "recorrente", { projected: true });
  }
  for (const { card, invoices } of cardInvoiceLists) for (const inv of invoices) if (inv.remaining > 0.005) put(inv.due, -inv.remaining, `Fatura ${card.name}`, "fatura", { projected: inv.status === "open" });
  for (const b of bankBills) { const d = String(b.due_date || "").slice(0, 10); if (d && d >= today && num(b.total_amount) > 0) put(d, -num(b.total_amount), "Fatura do cartão (banco)", "fatura"); }
  const coveredDebt = new Set();
  for (const t of rows) if (t.debt_id && (t.status || "paid") !== "paid") coveredDebt.add(t.debt_id + ":" + String(t.date).slice(0, 7));
  for (const p of debtPayments) coveredDebt.add(p.debt_id + ":" + String(p.date).slice(0, 7));
  for (const d of debts) {
    if (d.source === "pluggy") continue;
    let left = debtRemainingOf(d); const inst = num(d.installment_value);
    if (!(left > 0.005) || !(inst > 0)) continue;
    let nx = nextDueISO(d, today), guard = 0;
    while (nx && nx <= end && left > 0.005 && guard++ < 120) {
      const amt = Math.min(inst, left);
      if (!coveredDebt.has(d.id + ":" + ymOf(nx))) put(nx, -amt, `Parcela · ${d.name}`, "divida", { projected: true });
      left -= amt; nx = addMonths(nx, 1, parseISO(nx).d);
    }
  }
  for (const l of loans) {
    const nx = String(l.next_due_date || "").slice(0, 10), rem = num(l.installments_remaining);
    if (!nx || nx < today || !(rem > 0) || !(num(l.outstanding_balance) > 0)) continue;
    put(nx, -(num(l.outstanding_balance) / rem), "Parcela de empréstimo (banco)", "divida", { projected: true, estimated: true });
  }
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.amount - b.amount);
}
export function buildForecast({ today = todayISO(), days = 90, startBalance = 0, events = [] }) {
  const byDay = {};
  events.forEach((e) => { const o = byDay[e.date] || (byDay[e.date] = { in: 0, out: 0 }); if (e.amount >= 0) o.in += e.amount; else o.out += -e.amount; });
  const series = []; let bal = num(startBalance), firstNegative = null;
  for (let i = 0; i <= days; i++) {
    const date = addDays(today, i), o = byDay[date] || { in: 0, out: 0 };
    bal = r2(bal + o.in - o.out);
    series.push({ date, balance: bal, in: r2(o.in), out: r2(o.out) });
    if (bal < 0 && !firstNegative) firstNegative = date;
  }
  const windows = [30, 60, 90].filter((w) => w <= days).map((w) => {
    const part = series.slice(0, w + 1);
    const inn = r2(part.reduce((a, s) => a + s.in, 0)), out = r2(part.reduce((a, s) => a + s.out, 0));
    const min = part.reduce((m, s) => (s.balance < m.balance ? s : m), part[0]);
    return { days: w, in: inn, out, net: r2(inn - out), end: part[part.length - 1].balance, min: min.balance, minDate: min.date, deficit: out > inn + 0.005 };
  });
  return { series, windows, firstNegative };
}
