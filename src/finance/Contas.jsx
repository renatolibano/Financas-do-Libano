import React, { useMemo, useState } from "react";
import { Landmark, Wallet, PiggyBank, Plus, Pencil, Archive, ArchiveRestore, Trash2, ChevronRight } from "lucide-react";
import { supabase, cloudConfigured } from "../lib/supabaseClient";
import { formatTxDate } from "../lib/format";
import { Modal, Field, StatCard, LineChart, Badge, fmt, compact } from "./ui";
import { useTxRows } from "./data";
import { accountDelta, balanceSeriesBackward, todayISO, addMonths, monthStart, ymOf, labelYM, num, sortTransactions, statusOf, txISO, bankSubtypeLabel } from "./calc";
import "./finance.css";

export const ACCOUNT_KINDS = {
  bank: "Conta bancária", cash: "Dinheiro em espécie", wallet: "Carteira digital", investment: "Conta de investimento", reserve: "Reserva financeira", other: "Outra",
};

export function AccountFormModal({ entity, account, cardMode, accounts = [], onClose }) {
  const [name, setName] = useState(account?.name || "");
  const [kind, setKind] = useState(cardMode ? "credit_card" : account?.kind || "bank");
  const [institution, setInstitution] = useState(account?.institution || "");
  const [initial, setInitial] = useState(account ? String(account.initial_balance ?? 0) : "0");
  const [limit, setLimit] = useState(account?.credit_limit != null ? String(account.credit_limit) : "");
  const [closing, setClosing] = useState(account?.closing_day ? String(account.closing_day) : "");
  const [due, setDue] = useState(account?.due_day ? String(account.due_day) : "");
  const [payAcc, setPayAcc] = useState(account?.pay_account_id || "");
  const [err, setErr] = useState("");
  const isCard = kind === "credit_card";
  const day = (v) => { const n = Math.floor(Number(v)); return n >= 1 && n <= 31 ? n : null; };
  const save = async () => {
    if (!name.trim()) return setErr("Dê um nome.");
    if (isCard && (!day(closing) || !day(due))) return setErr("Informe o dia de fechamento e o dia de vencimento da fatura (1 a 31).");
    if (isCard && limit !== "" && !(Number(limit) >= 0)) return setErr("Limite inválido.");
    const row = isCard
      ? { name: name.trim(), kind, institution: institution.trim() || null, credit_limit: limit === "" ? null : Number(limit), closing_day: day(closing), due_day: day(due), pay_account_id: payAcc || null, initial_balance: 0 }
      : { name: name.trim(), kind, institution: institution.trim() || null, initial_balance: Number(initial) || 0 };
    const res = account ? await entity.update(account.id, row) : await entity.add(row);
    if (res === null) return;
    onClose(true);
  };
  return (
    <Modal title={account ? (isCard ? "Editar cartão" : "Editar conta") : isCard ? "Novo cartão de crédito" : "Nova conta"} onClose={() => onClose(false)} onSubmit={save}>
      <div className="finForm">
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} placeholder={isCard ? "Ex.: Nubank" : "Ex.: Conta corrente"} autoFocus /></Field>
        {!cardMode && <Field label="Tipo"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(ACCOUNT_KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        <Field label="Instituição (opcional)"><input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field>
        {isCard ? (
          <>
            <Field label="Limite total (opcional)"><input type="number" step="0.01" min="0" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
            <div className="finForm2">
              <Field label="Dia de fechamento"><input type="number" min="1" max="31" value={closing} onChange={(e) => setClosing(e.target.value)} /></Field>
              <Field label="Dia de vencimento"><input type="number" min="1" max="31" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
            </div>
            <Field label="Conta que costuma pagar a fatura"><select value={payAcc} onChange={(e) => setPayAcc(e.target.value)}><option value="">—</option>{accounts.filter((a) => a.kind !== "credit_card" && !a.archived).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
            <small className="finHint">Compras feitas até o dia de fechamento entram na fatura do mês; depois, na seguinte.</small>
          </>
        ) : (
          <Field label="Saldo inicial" hint={account ? "Mudar o saldo inicial muda o saldo atual da conta na mesma quantia." : "Quanto já havia na conta quando você começou a usar o app."}><input type="number" step="0.01" value={initial} onChange={(e) => setInitial(e.target.value)} /></Field>
        )}
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

function AccountDetail({ account, balance, tx, onClose }) {
  const today = todayISO();
  const from = monthStart(ymOf(addMonths(today, -11)));
  const { rows, loading } = useTxRows(tx, {
    key: "acc:" + account.id,
    build: (q) => q.or(`account_id.eq.${account.id},account_to_id.eq.${account.id}`).gte("date", from).order("date", { ascending: false }),
    filter: (r) => r.account_id === account.id || r.account_to_id === account.id,
  });
  const recent = useMemo(() => rows.filter((r) => { const d = txISO(r); return !d || d >= from; }), [rows, from]);
  const series = useMemo(() => balanceSeriesBackward(balance, recent, account.id, 12, today), [balance, recent, account.id, today]);
  const list = useMemo(() => sortTransactions(recent).slice(0, 40), [recent]);
  return (
    <Modal title={account.name} onClose={onClose} wide>
      <div className="finRow"><StatCard title="Saldo atual" value={fmt(balance)} tone={balance >= 0 ? "pos" : "neg"} big /><small className="finHint">{ACCOUNT_KINDS[account.kind]}{account.institution ? ` · ${account.institution}` : ""}</small></div>
      <h3 className="finSection">Evolução do saldo (12 meses)</h3>
      <LineChart series={[{ name: "Saldo", color: "#60a5fa", values: series.map((s) => s.balance) }]} labels={series.map((s) => labelYM(s.ym))} area />
      <h3 className="finSection">Últimas movimentações {loading && <small>carregando…</small>}</h3>
      <div className="finList">
        {list.map((t) => { const d = accountDelta(t, account.id); const st = statusOf(t, today); return (
          <div key={t.id}><div className="finGrow"><b>{t.desc}{st !== "paid" && <Badge tone="warn">{st === "pending" ? "Pendente" : "Agendada"}</Badge>}</b><small>{formatTxDate(t.date)}{t.cat ? ` · ${t.cat}` : ""}</small></div>
            <span className={"finAmt " + (d > 0 ? "positive" : d < 0 ? "negative" : "")}>{st !== "paid" ? fmt(num(t.value)) : (d > 0 ? "+ " : d < 0 ? "- " : "") + fmt(Math.abs(d))}</span></div>); })}
        {!list.length && !loading && <p className="emptyHint">Nenhuma movimentação nesta conta ainda. Ao lançar uma movimentação, escolha esta conta.</p>}
      </div>
    </Modal>
  );
}

export default function Contas({ tx, fin }) {
  const accounts = fin.accounts.data.filter((a) => a.kind !== "credit_card");
  const active = accounts.filter((a) => !a.archived), archived = accounts.filter((a) => a.archived);
  const [form, setForm] = useState(null);
  const [detail, setDetail] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const bank = fin.bank.accounts.filter((a) => a.type === "BANK");
  const bankTotal = bank.reduce((x, a) => x + (Number(a.balance) || 0), 0);
  const balOf = (a) => fin.bal.byAccount[a.id] ?? num(a.initial_balance);
  const manualTotal = accounts.reduce((x, a) => x + balOf(a), 0);
  const hide = fin.hideValues;

  const remove = async (a) => {
    let used = 0;
    if (cloudConfigured && tx.userId) {
      const { count, error } = await supabase.from("transactions").select("id", { count: "exact", head: true }).or(`account_id.eq.${a.id},account_to_id.eq.${a.id},card_id.eq.${a.id}`);
      if (error) return alert("Não foi possível verificar as movimentações: " + error.message);
      used = count || 0;
    } else used = tx.data.filter((t) => t.account_id === a.id || t.account_to_id === a.id || t.card_id === a.id).length;
    if (used > 0) return alert(`Esta conta tem ${used} movimentação(ões). Para não bagunçar os saldos, arquive a conta em vez de excluir.`);
    if (confirm(`Excluir a conta "${a.name}"?`)) await fin.accounts.remove(a.id);
  };

  return (
    <div className="content">
      {!fin.bal.ok && cloudConfigured && <div className="finAlert">Os saldos por conta dependem da atualização do banco de dados (bloco "CENTRAL FINANCEIRA" do schema.sql). Rode o schema no Supabase para ativá-los.</div>}
      <div className="stats finStats3">
        <StatCard title="Saldo total" value={fmt(fin.effectiveBalance, hide)} icon={<Landmark />} big sub="Contas do banco + contas cadastradas" />
        <StatCard title="Contas cadastradas" value={fmt(manualTotal, hide)} icon={<Wallet />} sub={`${active.length} conta(s)`} />
        <StatCard title="Contas do banco (Open Finance)" value={fmt(bankTotal, hide)} icon={<PiggyBank />} sub={bank.length ? `${bank.length} conta(s) importada(s)` : "Nenhum banco conectado"} />
      </div>
      <div className="panel">
        <div className="panelTitle"><h2>Contas</h2><button type="button" onClick={() => setForm({})}>+ Nova conta</button></div>
        <div className="finList">
          {active.map((a) => (
            <div key={a.id}>
              <button type="button" className="finGrow" style={{ textAlign: "left" }} onClick={() => setDetail(a)}><b>{a.name}</b><small>{ACCOUNT_KINDS[a.kind]}{a.institution ? ` · ${a.institution}` : ""}</small></button>
              <span className={"finAmt " + (balOf(a) < 0 ? "negative" : "")}>{fmt(balOf(a), hide)}</span>
              <button type="button" className="finIconBtn" title="Detalhes" onClick={() => setDetail(a)}><ChevronRight size={16} /></button>
              <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ account: a })}><Pencil size={15} /></button>
              <button type="button" className="finIconBtn" title="Arquivar" onClick={() => fin.accounts.update(a.id, { archived: true })}><Archive size={15} /></button>
            </div>
          ))}
          {bank.map((a) => <div key={a.id}><div className="finGrow"><b>{a.name || "Conta"}</b><small>{a.institution_name}{bankSubtypeLabel(a.subtype) ? " · " + bankSubtypeLabel(a.subtype) : ""} · <Badge tone="info">Importada do banco</Badge></small></div><span className="finAmt">{fmt(Number(a.balance) || 0, hide)}</span></div>)}
          {!fin.bank.accounts.some((a) => a.type === "BANK") && fin.bal.ok && fin.bal.unassigned !== 0 && (
            <div><div className="finGrow"><b>Movimentações sem conta</b><small>Lançamentos antigos que não têm conta escolhida (entram no saldo total)</small></div><span className="finAmt">{fmt(fin.bal.unassigned, hide)}</span></div>
          )}
          {!active.length && !bank.length && <p className="emptyHint">Cadastre suas contas (banco, dinheiro, carteira digital, reserva…) para ver o saldo de cada uma.</p>}
        </div>
        {archived.length > 0 && <button type="button" className="ghost" style={{ marginTop: 12 }} onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Ocultar" : "Mostrar"} arquivadas ({archived.length})</button>}
        {showArchived && <div className="finList">{archived.map((a) => (
          <div key={a.id}><div className="finGrow"><b>{a.name}</b><small>{ACCOUNT_KINDS[a.kind]} · arquivada</small></div><span className="finAmt">{fmt(balOf(a), hide)}</span>
            <button type="button" className="finIconBtn" title="Desarquivar" onClick={() => fin.accounts.update(a.id, { archived: false })}><ArchiveRestore size={15} /></button>
            <button type="button" className="finIconBtn" title="Excluir" onClick={() => remove(a)}><Trash2 size={15} /></button></div>))}</div>}
      </div>
      <p className="finNote">As contas do banco (Open Finance) continuam sendo atualizadas pela conexão bancária. O saldo total usa o saldo do banco quando há banco conectado, somado às contas cadastradas aqui.</p>
      {form && <AccountFormModal entity={fin.accounts} account={form.account} accounts={fin.accounts.data} onClose={() => setForm(null)} />}
      {detail && <AccountDetail account={detail} balance={balOf(detail)} tx={tx} onClose={() => setDetail(null)} />}
    </div>
  );
}
export { compact };
