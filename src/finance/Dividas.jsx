import React, { useMemo, useState } from "react";
import { CircleDollarSign, CheckCircle2, Hourglass, TrendingUp, Plus, Trash2 } from "lucide-react";
import { ReminderCard } from "../components/shared";
import { daysUntil } from "../lib/calendar";
import { formatTxDate } from "../lib/format";
import { newId } from "../lib/offlineQueue";
import { Modal, Field, StatCard, LineChart, Badge, Collapsible, fmt, compact } from "./ui";
import { revertDebtPayment } from "./actions";
import {
  debtRemainingOf, monthlyRateOf, estimatePayoff, simulatePayoff, amortizationSchedule, debtBalanceSeries, nextDueISO, todayISO, diffDays, labelYM, ymOf, num, r2, addMonths, parseISO,
} from "./calc";
import "./finance.css";

const pctTxt = (v) => String(Number(v).toFixed(2)).replace(".", ",").replace(/,00$/, "").replace(/(,\d)0$/, "$1");
const ddmm = (iso) => { const p = parseISO(iso); return `${String(p.d).padStart(2, "0")}/${String(p.m).padStart(2, "0")}`; };

function DebtFormModal({ entity, debt, fin, onClose }) {
  const [name, setName] = useState(debt?.name || "");
  const [institution, setInstitution] = useState(debt?.institution || "");
  const [total, setTotal] = useState(debt ? String(debt.total) : "");
  const [initial, setInitial] = useState(debt?.initial_amount != null ? String(debt.initial_amount) : "");
  const [balance, setBalance] = useState(debt?.current_balance != null ? String(debt.current_balance) : "");
  const [rate, setRate] = useState(debt?.interest_rate != null ? String(debt.interest_rate) : "");
  const [period, setPeriod] = useState(debt?.rate_period || "month");
  const [cet, setCet] = useState(debt?.cet != null ? String(debt.cet) : "");
  const [nInst, setNInst] = useState(debt?.installments_total ? String(debt.installments_total) : "");
  const [instVal, setInstVal] = useState(debt?.installment_value != null ? String(debt.installment_value) : "");
  const [dueDay, setDueDay] = useState(debt?.due_day ? String(debt.due_day) : "");
  const [start, setStart] = useState(debt?.start_date || "");
  const [end, setEnd] = useState(debt?.end_date || "");
  const [amort, setAmort] = useState(debt?.amortization || "");
  const [accId, setAccId] = useState(debt?.account_id || "");
  const [notes, setNotes] = useState(debt?.notes || "");
  const [err, setErr] = useState("");
  const opt = (v) => (v === "" ? null : Number(v));
  const save = async () => {
    if (!name.trim()) return setErr("Dê um nome à dívida.");
    if (!(Number(total) > 0)) return setErr("Informe o valor total a pagar.");
    if (dueDay !== "" && !(Number(dueDay) >= 1 && Number(dueDay) <= 31)) return setErr("Dia de vencimento inválido (1 a 31).");
    const row = {
      name: name.trim(), institution: institution.trim() || null, total: Number(total), initial_amount: opt(initial), current_balance: opt(balance),
      interest_rate: opt(rate), rate_period: rate === "" ? null : period, cet: opt(cet), installments_total: nInst === "" ? null : Math.floor(Number(nInst)),
      installment_value: opt(instVal), due_day: dueDay === "" ? null : Math.floor(Number(dueDay)), start_date: start || null, end_date: end || null,
      amortization: amort || null, account_id: accId || null, notes: notes.trim() || null,
    };
    if (row.due_day) { const nx = nextDueISO({ due_day: row.due_day }, todayISO()); if (nx) row.next = ddmm(nx); }
    if (debt) { const res = await entity.update(debt.id, row); if (res === null) return; }
    else { const res = await entity.add({ ...row, paid: 0, next: row.next || "—" }); if (res === null) return; }
    onClose(true);
  };
  const accounts = fin.accounts.data.filter((a) => !a.archived && a.kind !== "credit_card");
  return (
    <Modal title={debt ? "Editar dívida" : "Nova dívida"} onClose={() => onClose(false)} wide onSubmit={save}>
      <div className="finForm">
        <div className="finForm2">
          <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Empréstimo pessoal" autoFocus /></Field>
          <Field label="Instituição"><input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field>
        </div>
        <div className="finForm2">
          <Field label="Valor total a pagar" hint="Soma de todas as parcelas (com juros)."><input type="number" step="0.01" min="0" value={total} onChange={(e) => setTotal(e.target.value)} /></Field>
          <Field label="Valor inicial contratado (opcional)"><input type="number" step="0.01" min="0" value={initial} onChange={(e) => setInitial(e.target.value)} /></Field>
        </div>
        <Field label="Saldo devedor atual (opcional)" hint="Deixe vazio para calcular: total − pago. Informe se o contrato mostra outro valor."><input type="number" step="0.01" min="0" value={balance} onChange={(e) => setBalance(e.target.value)} /></Field>
        <div className="finForm2">
          <Field label="Taxa de juros (%)"><input type="number" step="0.0001" min="0" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
          <Field label="Período da taxa"><select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="month">ao mês</option><option value="year">ao ano</option></select></Field>
          <Field label="CET (% a.a., se souber)"><input type="number" step="0.01" min="0" value={cet} onChange={(e) => setCet(e.target.value)} /></Field>
          <Field label="Sistema de amortização"><select value={amort} onChange={(e) => setAmort(e.target.value)}><option value="">Não sei</option><option value="price">Price (parcela fixa)</option><option value="sac">SAC (amortização fixa)</option><option value="outro">Outro</option></select></Field>
        </div>
        <div className="finForm2">
          <Field label="Quantidade de parcelas"><input type="number" min="1" value={nInst} onChange={(e) => setNInst(e.target.value)} /></Field>
          <Field label="Valor da parcela"><input type="number" step="0.01" min="0" value={instVal} onChange={(e) => setInstVal(e.target.value)} /></Field>
          <Field label="Dia do vencimento"><input type="number" min="1" max="31" value={dueDay} onChange={(e) => setDueDay(e.target.value)} /></Field>
          <Field label="Conta que paga"><select value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">—</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Início"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Fim previsto"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        <Field label="Observações"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

function PayModal({ debt, fin, tx, onClose }) {
  const rem = debtRemainingOf(debt);
  const [amount, setAmount] = useState(String(Math.min(rem, num(debt.installment_value) || rem) || ""));
  const [date, setDate] = useState(todayISO());
  const [accId, setAccId] = useState(debt.account_id || "");
  const [bal, setBal] = useState(null);
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState("");
  const accounts = fin.accounts.data.filter((a) => !a.archived && a.kind !== "credit_card");
  const suggested = Math.max(0, r2(rem - (Number(amount) || 0)));
  const save = async () => {
    const v = Number(amount);
    if (!(v > 0)) return setErr("Informe um valor maior que zero.");
    if (v > rem + 0.005) return setErr(`O pagamento passa do saldo devedor (${fmt(rem)}).`);
    const after = bal == null || bal === "" ? suggested : Math.max(0, Number(bal));
    const txId = newId();
    const added = await tx.add({ id: txId, desc: `Pagamento · ${debt.name}`, value: r2(v), type: "out", date, kind: "normal", status: "paid", cat: "Dívidas", account_id: accId || null, debt_id: debt.id, notes: notes.trim() || null });
    if (!added) return;
    await fin.debtPayments.add({ debt_id: debt.id, date, amount: r2(v), balance_after: r2(after), transaction_id: txId, notes: notes.trim() || null });
    const patch = { paid: Math.min(num(debt.total), r2(num(debt.paid) + v)) };
    const customBalance = debt.current_balance != null || Math.abs(after - suggested) > 0.01;
    if (customBalance) patch.current_balance = r2(after);
    if (debt.due_day) { const nx = nextDueISO(debt, date, true); if (nx) patch.next = ddmm(nx); }
    await fin.debts.update(debt.id, patch);
    onClose(true);
  };
  return (
    <Modal title={`Registrar pagamento · ${debt.name}`} onClose={() => onClose(false)} onSubmit={save}>
      <p className="authSub">Saldo devedor atual: <b>{fmt(rem)}</b></p>
      <Field label="Valor pago"><input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
      <div className="finForm2">
        <Field label="Data"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Pago com a conta"><select value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">Sem conta específica</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      </div>
      <Field label="Saldo devedor depois do pagamento" hint="Já preenchido (saldo − pagamento). Ajuste se o contrato mostrar outro valor (ex.: juros)."><input type="number" step="0.01" min="0" value={bal ?? suggested} onChange={(e) => setBal(e.target.value)} /></Field>
      <Field label="Observação"><input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <p className="finNote">Este pagamento também entra nas Movimentações (uma só vez) e sai do saldo da conta escolhida.</p>
      {err && <p className="finAlert bad">{err}</p>}
      <button className="primary" type="submit">Registrar</button>
    </Modal>
  );
}

function DebtDetail({ debt, fin, tx, onClose }) {
  const pays = fin.debtPayments.data.filter((p) => p.debt_id === debt.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const rem = debtRemainingOf(debt), i = monthlyRateOf(debt);
  const series = useMemo(() => debtBalanceSeries(debt, pays), [debt, pays]);
  const est = estimatePayoff(debt, pays.length);
  const [extra, setExtra] = useState("");
  const basePay = num(debt.installment_value);
  const sim = basePay > 0 && Number(extra) > 0 ? { base: simulatePayoff(rem, i, basePay), alt: simulatePayoff(rem, i, basePay + Number(extra)) } : null;
  const n = num(debt.installments_total), principal = num(debt.initial_amount) || 0;
  const sched = useMemo(() => (debt.amortization === "price" || debt.amortization === "sac") && n > 0 && principal > 0 ? amortizationSchedule({ principal, monthlyRate: i, n, system: debt.amortization }) : [], [debt, i, n, principal]);
  const removePay = async (p) => {
    if (!confirm("Excluir este pagamento? O valor volta ao saldo devedor e a movimentação é removida.")) return;
    await revertDebtPayment(debt, fin.debts, num(p.amount));
    await fin.debtPayments.remove(p.id);
    if (p.transaction_id) await tx.remove(p.transaction_id);
  };
  return (
    <Modal title={debt.name} onClose={onClose} wide>
      <div className="finKV">
        <div><em>Saldo devedor</em><b>{fmt(rem)}</b></div>
        {debt.institution && <div><em>Instituição</em><b>{debt.institution}</b></div>}
        {debt.interest_rate != null && <div><em>Juros</em><b>{pctTxt(debt.interest_rate)}% {debt.rate_period === "year" ? "a.a." : "a.m."}</b></div>}
        {debt.cet != null && <div><em>CET</em><b>{pctTxt(debt.cet)}% a.a.</b></div>}
        {debt.installment_value != null && <div><em>Parcela</em><b>{fmt(num(debt.installment_value))}</b></div>}
        {est.done ? <div><em>Situação</em><b>Quitada</b></div> : est.months != null ? <div><em>Quitação estimada</em><b>{ddmm(est.date)}/{est.date.slice(0, 4)} · {est.months} mês(es)</b></div> : est.never ? <div className="bad"><em>Atenção</em><b>Parcela não cobre os juros</b></div> : null}
      </div>
      {est.estimated && <p className="finNote">Previsão estimada a partir da parcela, dos juros e do saldo informados; o contrato do banco é a referência oficial.</p>}
      {series.length > 1 && <><h3 className="finSection">Evolução do saldo devedor</h3><LineChart series={[{ name: "Saldo devedor", color: "#ff6b6b", values: series.map((p) => p.balance) }]} labels={series.map((p) => formatTxDate(p.date).slice(0, 5))} area /></>}
      <h3 className="finSection">Histórico de pagamentos ({pays.length})</h3>
      <div className="finList">
        {pays.map((p) => <div key={p.id}><div className="finGrow"><b>{fmt(num(p.amount))}</b><small>{formatTxDate(p.date)}{p.balance_after != null ? ` · saldo depois ${fmt(num(p.balance_after))}` : ""}{p.notes ? ` · ${p.notes}` : ""}</small></div>
          <button type="button" className="finIconBtn" title="Excluir pagamento" onClick={() => removePay(p)}><Trash2 size={15} /></button></div>)}
        {!pays.length && <p className="emptyHint">Nenhum pagamento registrado ainda.</p>}
      </div>
      {basePay > 0 && !est.done && (
        <>
          <h3 className="finSection">E se eu pagasse a mais?</h3>
          <Field label="Valor extra por mês"><input type="number" step="0.01" min="0" value={extra} onChange={(e) => setExtra(e.target.value)} /></Field>
          {sim && (
            <div className="finKV">
              <div><em>Hoje</em><b>{sim.base.months ?? "nunca quita"} meses</b></div>
              <div><em>Com o extra</em><b>{sim.alt.months ?? "—"} meses</b></div>
              {sim.base.interest != null && sim.alt.interest != null && <div><em>Juros economizados (estim.)</em><b>{fmt(Math.max(0, sim.base.interest - sim.alt.interest))}</b></div>}
            </div>
          )}
        </>
      )}
      {sched.length > 0 && (
        <Collapsible title={`Tabela ${debt.amortization === "sac" ? "SAC" : "Price"} (simulada)`}>
          <div className="finScroll"><table className="finTable"><thead><tr><th>#</th><th>Parcela</th><th>Juros</th><th>Amortização</th><th>Saldo</th></tr></thead>
            <tbody>{sched.map((r) => <tr key={r.k}><td>{r.k}</td><td>{fmt(r.payment)}</td><td>{fmt(r.interest)}</td><td>{fmt(r.amortization)}</td><td>{fmt(r.balance)}</td></tr>)}</tbody></table></div>
          <p className="finNote">Cálculo teórico com o valor inicial, juros e parcelas informados; pode diferir do contrato real.</p>
        </Collapsible>
      )}
      {debt.notes && <p className="finNote">{debt.notes}</p>}
    </Modal>
  );
}

export default function FinDebts({ tx, fin }) {
  const debts = fin.debts.data;
  const loans = fin.bank.loans || [];
  const [form, setForm] = useState(null);
  const [pay, setPay] = useState(null);
  const [detail, setDetail] = useState(null);
  const [menu, setMenu] = useState(null);
  const sum = (f) => debts.reduce((a, d) => a + f(d), 0);
  const totalAll = sum((d) => num(d.total)), paidAll = sum((d) => num(d.paid)), remAll = sum(debtRemainingOf);
  const monthly = debts.filter((d) => debtRemainingOf(d) > 0.005).reduce((a, d) => a + num(d.installment_value), 0);
  const hide = fin.hideValues;
  const remove = async (d) => { if (confirm(`Excluir a dívida "${d.name}"? O histórico de pagamentos dela também será apagado (as movimentações já lançadas continuam no extrato).`)) await fin.debts.remove(d.id); };
  return (
    <div className="content">
      <div className="stats">
        <StatCard title="Total devido" value={fmt(totalAll, hide)} icon={<CircleDollarSign />} />
        <StatCard title="Já pago" value={fmt(paidAll, hide)} icon={<CheckCircle2 />} tone="pos" />
        <StatCard title="Total restante" value={fmt(remAll, hide)} icon={<Hourglass />} tone="neg" big sub={monthly > 0 ? `Parcelas somam ${fmt(monthly, hide)}/mês` : undefined} />
        <StatCard title="Quitado" value={(totalAll ? Math.round((paidAll / totalAll) * 100) : 0) + "%"} icon={<TrendingUp />} />
      </div>
      <div className="panel"><div className="panelTitle"><h2>Dívidas e empréstimos</h2><button type="button" onClick={() => setForm({})}><Plus size={12} /> Nova dívida</button></div>
        <p className="finNote" style={{ marginTop: 0 }}>Cada pagamento registrado aqui entra uma única vez nas Movimentações e atualiza o saldo devedor e o histórico.</p></div>
      <div className="reminderGrid">
        {debts.map((x) => {
          const rem = debtRemainingOf(x), pct = x.total ? Math.round(((num(x.total) - rem) / num(x.total)) * 100) : 0;
          const nx = nextDueISO(x), days = nx ? diffDays(todayISO(), nx) : daysUntil(x.next);
          const d = x.pluggy_id ? loans.find((y) => y.pluggy_id === x.pluggy_id) : null;
          const pays = fin.debtPayments.data.filter((p) => p.debt_id === x.id);
          const est = estimatePayoff(x, pays.length);
          const imported = x.source === "pluggy";
          return (
            <ReminderCard key={x.id} icon={<CircleDollarSign size={18} />} title={x.name}
              subtitle={`${x.institution ? x.institution + " · " : ""}Próximo pagamento: ${nx ? ddmm(nx) : x.next}${imported ? " · do banco" : ""}`}
              days={rem <= 0.005 ? null : days} menuOpen={menu === x.id} onToggleMenu={() => setMenu((id) => (id === x.id ? null : x.id))}
              menuContent={<>
                {!imported && <button onClick={() => { setMenu(null); setPay(x); }}>Registrar pagamento</button>}
                <button onClick={() => { setMenu(null); setDetail(x); }}>Detalhes e histórico</button>
                {!imported && <button onClick={() => { setMenu(null); setForm({ debt: x }); }}>Editar</button>}
                <button className="danger" onClick={() => { setMenu(null); remove(x); }}><Trash2 size={13} /> Excluir</button>
              </>}>
              <div className="progress" style={{ marginTop: 14 }}><i style={{ width: Math.max(0, Math.min(100, pct)) + "%" }} /></div>
              <div className="debtNumbers"><span>Pago <b>{fmt(num(x.total) - rem, hide)}</b></span><span>Restante <b>{fmt(rem, hide)}</b></span><span>{pct}%</span></div>
              {(x.interest_rate != null || x.installment_value != null || est.months != null || d) && (
                <div className="finChips" style={{ marginTop: 8 }}>
                  {x.interest_rate != null && <span className="finChip">Juros {pctTxt(x.interest_rate)}% {x.rate_period === "year" ? "a.a." : "a.m."}</span>}
                  {x.cet != null && <span className="finChip">CET {pctTxt(x.cet)}% a.a.</span>}
                  {x.installment_value != null && <span className="finChip">Parcela {fmt(num(x.installment_value), hide)}</span>}
                  {est.months != null && !est.done && <span className="finChip">Quita ~{labelYM(ymOf(est.date))} (estim.)</span>}
                  {est.never && <span className="finChip" style={{ color: "#ff6b6b" }}>Parcela não cobre os juros</span>}
                  {d && d.installments_total > 0 && <span className="finChip">{d.installments_paid || 0}/{d.installments_total} parcelas</span>}
                  {d && d.cet != null && <span className="finChip">CET {pctTxt(d.cet)}% a.a.</span>}
                </div>
              )}
            </ReminderCard>
          );
        })}
        {!debts.length && <p className="emptyHint">Nenhuma dívida cadastrada ainda.</p>}
      </div>
      {form && <DebtFormModal entity={fin.debts} debt={form.debt} fin={fin} onClose={() => setForm(null)} />}
      {pay && <PayModal debt={pay} fin={fin} tx={tx} onClose={() => setPay(null)} />}
      {detail && <DebtDetail debt={fin.debts.data.find((x) => x.id === detail.id) || detail} fin={fin} tx={tx} onClose={() => setDetail(null)} />}
    </div>
  );
}
export { compact, Badge, addMonths };
