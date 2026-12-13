import React, { useMemo, useState } from "react";
import { CreditCard, Plus, Pencil, Archive, ChevronDown, ChevronUp } from "lucide-react";
import { formatTxDate } from "../lib/format";
import { Modal, Field, Badge, Bar, BarChart, StatCard, fmt, toneOf, compact } from "./ui";
import { AccountFormModal } from "./Contas";
import { TxFormModal } from "./Movimentacoes";
import { useTxRows } from "./data";
import { cardInvoices, cardUsage, currentInvoice, unpaidClosedInvoices, invoiceProjection, unpaidPurchases, todayISO, addMonths, monthStart, ymOf, labelYM, num, r2, expenseByCategory, diffDays } from "./calc";
import "./finance.css";

const STATUS = { paid: ["Paga", "ok"], overdue: ["Vencida", "bad"], closed: ["Fechada · a pagar", "warn"], open: ["Aberta", "info"] };

function PayInvoiceModal({ card, invoices, preset, tx, fin, onClose }) {
  const payable = invoices.filter((i) => i.remaining > 0.005);
  const [key, setKey] = useState(preset || payable[0]?.key || "");
  const inv = payable.find((i) => i.key === key);
  const [value, setValue] = useState(inv ? String(inv.remaining) : "");
  const [date, setDate] = useState(todayISO());
  const [accId, setAccId] = useState(card.pay_account_id || fin.accounts.data.find((a) => a.kind !== "credit_card" && !a.archived)?.id || "");
  const [err, setErr] = useState("");
  const accounts = fin.accounts.data.filter((a) => a.kind !== "credit_card" && !a.archived);
  const pick = (k) => { setKey(k); const i = payable.find((x) => x.key === k); if (i) setValue(String(i.remaining)); };
  const save = async () => {
    const v = Number(value);
    if (!inv) return setErr("Não há fatura em aberto para pagar.");
    if (!(v > 0)) return setErr("Informe um valor maior que zero.");
    if (v > inv.remaining + 0.005) return setErr(`O valor passa do que falta na fatura (${fmt(inv.remaining)}).`);
    if (!accId) return setErr("Escolha a conta de onde sai o pagamento (cadastre uma em Contas).");
    const res = await tx.add({ desc: `Pagamento da fatura ${labelYM(inv.key)} · ${card.name}`, value: r2(v), type: "out", date, kind: "card_payment", status: "paid", account_id: accId, card_id: card.id, invoice_ref: inv.key, cat: null });
    if (res) onClose(true);
  };
  return (
    <Modal title={`Pagar fatura · ${card.name}`} onClose={() => onClose(false)} onSubmit={save}>
      <Field label="Fatura"><select value={key} onChange={(e) => pick(e.target.value)}>{payable.map((i) => <option key={i.key} value={i.key}>{labelYM(i.key, true)} · vence {formatTxDate(i.due).slice(0, 5)} · falta {fmt(i.remaining)}</option>)}</select></Field>
      <Field label="Valor pago" hint="Pode ser parcial; o restante continua em aberto."><input type="number" step="0.01" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <div className="finForm2">
        <Field label="Data"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Pago com a conta"><select value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">Escolher…</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      </div>
      <p className="finNote">As compras do cartão já foram contadas como despesa na data de cada compra. Este pagamento só tira o dinheiro da conta — não conta de novo como despesa.</p>
      {err && <p className="finAlert bad">{err}</p>}
      <button className="primary" type="submit">Registrar pagamento</button>
    </Modal>
  );
}

function ManualCard({ card, rows, totals, tx, fin, session, onEdit }) {
  const today = todayISO();
  const hide = fin.hideValues;
  const invoices = useMemo(() => cardInvoices(card, rows, today), [card, rows, today]);
  const usage = cardUsage(card, totals);
  const cur = currentInvoice(invoices, today);
  const late = unpaidClosedInvoices(invoices, today);
  const proj = invoiceProjection(invoices, today, 6);
  const unpaid = useMemo(() => unpaidPurchases(invoices), [invoices]);
  const [open, setOpen] = useState(null);
  const [pay, setPay] = useState(null);
  const [buy, setBuy] = useState(false);
  const history = invoices.slice().sort((a, b) => b.due.localeCompare(a.due));
  const pct = usage.limit > 0 ? (usage.used / usage.limit) * 100 : 0;
  const daysToDue = cur ? diffDays(today, cur.due) : null;
  const totalDue = late.reduce((a, i) => a + i.remaining, 0);

  return (
    <div className="panel finCardPanel">
      <div className="finCardVisual">
        <div className="finRow"><b>{card.name}</b><span className="finSpace" /><small>{card.institution || "Cartão de crédito"}</small></div>
        <div><small>{cur ? `Fatura aberta · ${labelYM(cur.key, true)}` : "Sem fatura aberta"}</small><strong>{fmt(cur ? cur.total : 0, hide)}</strong></div>
        <div className="finChips">
          {cur && <span className="finBadge">Fecha {formatTxDate(cur.close).slice(0, 5)}</span>}
          {cur && <span className="finBadge">Vence {formatTxDate(cur.due).slice(0, 5)}{daysToDue != null && daysToDue >= 0 ? ` · em ${daysToDue}d` : ""}</span>}
          {late.length > 0 && <span className="finBadge bad">A pagar: {fmt(totalDue, hide)}</span>}
        </div>
      </div>
      {usage.limit > 0 && (
        <div style={{ margin: "14px 0" }}>
          <div className="finRow"><small>Limite usado {fmt(usage.used, hide)} de {fmt(usage.limit, hide)}</small><span className="finSpace" /><small>Disponível <b>{fmt(Math.max(0, usage.available), hide)}</b></small></div>
          <Bar pct={pct} color={toneOf(pct)} />
        </div>
      )}
      {usage.limit <= 0 && <p className="finNote">Em uso (compras − faturas pagas): {fmt(usage.used, hide)}. Informe o limite do cartão para ver o disponível.</p>}
      <div className="finRow" style={{ margin: "10px 0 14px" }}>
        <button type="button" className="primary" style={{ margin: 0, padding: "9px 14px" }} onClick={() => setBuy(true)}><Plus size={14} /> Nova compra</button>
        <button type="button" className="ghost" disabled={!invoices.some((i) => i.remaining > 0.005)} onClick={() => setPay({})}>Pagar fatura</button>
        <span className="finSpace" />
        <button type="button" className="finIconBtn" title="Editar cartão" onClick={onEdit}><Pencil size={15} /></button>
        <button type="button" className="finIconBtn" title="Arquivar cartão" onClick={() => confirm(`Arquivar o cartão "${card.name}"? Ele some das listas, mas as faturas continuam valendo.`) && fin.accounts.update(card.id, { archived: true })}><Archive size={15} /></button>
      </div>

      <h3 className="finSection">Próximas faturas (projeção)</h3>
      <BarChart labels={proj.map((p) => labelYM(p.key))} series={[{ name: "Fatura", color: "#a06bff", values: proj.map((p) => p.total) }]} height={150} format={compact} />
      <p className="finNote">Inclui compras já lançadas e parcelas futuras de compras parceladas.</p>

      {unpaid.length > 0 && (
        <>
          <h3 className="finSection">Compras ainda não pagas ({unpaid.length})</h3>
          <div className="finList">{unpaid.slice(0, 8).map((t) => <div key={t.id}><div className="finGrow"><b>{t.desc}</b><small>{formatTxDate(t.date)}{t.cat ? ` · ${t.cat}` : ""} · fatura {labelYM(t.invoiceKey)}</small></div><span className="finAmt">{fmt(num(t.value), hide)}</span></div>)}</div>
          {unpaid.length > 8 && <small className="finHint">e mais {unpaid.length - 8}… abra as faturas abaixo.</small>}
        </>
      )}

      <h3 className="finSection">Faturas</h3>
      <div className="finList">
        {history.map((inv) => {
          const [label, tone] = STATUS[inv.status];
          const cats = expenseByCategory(inv.items.map((t) => ({ ...t, status: "paid" })));
          return (
            <div key={inv.key} style={{ display: "block" }}>
              <button type="button" className="finRow" style={{ width: "100%", textAlign: "left" }} onClick={() => setOpen(open === inv.key ? null : inv.key)}>
                <span className="finGrow"><b>{labelYM(inv.key, true)} <Badge tone={tone}>{label}</Badge></b><small>fecha {formatTxDate(inv.close).slice(0, 5)} · vence {formatTxDate(inv.due).slice(0, 5)}{inv.paid > 0 ? ` · pago ${fmt(inv.paid, hide)}` : ""}</small></span>
                <span className="finAmt">{fmt(inv.total, hide)}</span>{open === inv.key ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>
              {open === inv.key && (
                <div style={{ margin: "10px 0 0 6px" }}>
                  {Object.keys(cats).length > 1 && <div className="finChips" style={{ marginBottom: 8 }}>{Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, v]) => <span key={c} className="finChip">{c} {fmt(v, hide)}</span>)}</div>}
                  <div className="finList">{inv.items.map((t) => <div key={t.id}><div className="finGrow"><b>{t.desc}{t.installment_total > 1 && <Badge>{t.installment_no}/{t.installment_total}</Badge>}</b><small>{formatTxDate(t.date)}{t.cat ? ` · ${t.cat}` : ""}</small></div><span className={"finAmt " + (t.type === "in" ? "positive" : "")}>{t.type === "in" ? "- " : ""}{fmt(num(t.value), hide)}</span></div>)}
                    {inv.payments.map((p) => <div key={p.id}><div className="finGrow"><b>Pagamento</b><small>{formatTxDate(p.date)}</small></div><span className="finAmt positive">- {fmt(num(p.value), hide)}</span></div>)}</div>
                  {inv.remaining > 0.005 && <button type="button" className="ghost" style={{ marginTop: 8 }} onClick={() => setPay({ key: inv.key })}>Pagar esta fatura</button>}
                </div>
              )}
            </div>
          );
        })}
        {!history.length && <p className="emptyHint">Nenhuma compra neste cartão ainda. Use “Nova compra”.</p>}
      </div>
      {pay && <PayInvoiceModal card={card} invoices={invoices} preset={pay.key} tx={tx} fin={fin} onClose={() => setPay(null)} />}
      {buy && <TxFormModal entity={tx} fin={fin} session={session} title={`Nova compra · ${card.name}`} initial={{ type: "out", card_id: card.id, payment_method: "Crédito", kind: "normal", status: "paid" }} categories={[]} onClose={() => setBuy(false)} />}
    </div>
  );
}

export default function FinCards({ tx, fin, session }) {
  const cards = fin.accounts.data.filter((a) => a.kind === "credit_card" && !a.archived);
  const [form, setForm] = useState(null);
  const ids = cards.map((c) => c.id);
  const from = monthStart(ymOf(addMonths(todayISO(), -18)));
  const { rows } = useTxRows(tx, {
    key: "cards:" + ids.join(","), enabled: ids.length > 0,
    build: (q) => q.in("card_id", ids).gte("date", from).order("date", { ascending: false }),
    filter: (r) => ids.includes(r.card_id),
  });
  const totalUsed = cards.reduce((a, c) => a + cardUsage(c, fin.bal.cardTotals[c.id]).used, 0);
  const totalLimit = cards.reduce((a, c) => a + num(c.credit_limit), 0);
  return (
    <div className="content">
      <div className="panel">
        <div className="panelTitle"><h2>Meus cartões de crédito</h2><button type="button" onClick={() => setForm({})}>+ Novo cartão</button></div>
        {cards.length > 0 && <div className="stats finStats3" style={{ marginBottom: 0 }}>
          <StatCard title="Em uso nos cartões" value={fmt(totalUsed, fin.hideValues)} icon={<CreditCard />} tone="neg" />
          <StatCard title="Limite total" value={fmt(totalLimit, fin.hideValues)} />
          <StatCard title="Disponível" value={fmt(Math.max(0, totalLimit - totalUsed), fin.hideValues)} tone="pos" />
        </div>}
        {!cards.length && <p className="emptyHint">Cadastre seus cartões para acompanhar limite, faturas e parcelas. As compras entram como despesa na data da compra e só saem da conta quando você paga a fatura.</p>}
      </div>
      {cards.map((c) => <ManualCard key={c.id} card={c} rows={rows} totals={fin.bal.cardTotals[c.id]} tx={tx} fin={fin} session={session} onEdit={() => setForm({ account: c })} />)}
      {form && <AccountFormModal entity={fin.accounts} account={form.account} cardMode accounts={fin.accounts.data} onClose={() => setForm(null)} />}
    </div>
  );
}
