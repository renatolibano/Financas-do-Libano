import React, { useMemo, useState } from "react";
import { ArrowUp, ArrowDown, ArrowLeftRight, CreditCard, Check, Pencil, Copy, Trash2, Paperclip, Plus, X, Search } from "lucide-react";
import { money, formatTxDate } from "../lib/format";
import { newId, isOffline } from "../lib/offlineQueue";
import { cloudConfigured } from "../lib/supabaseClient";
import { uploadTxAttachment, openTxAttachment, deleteTxAttachment } from "../lib/finAttachments";
import { Modal, Field, Tabs, Badge } from "./ui";
import { deleteTransactionCascade, deleteInstallmentGroup, generateScheduled } from "./actions";
import {
  todayISO, addDays, incomeExpense, filterTransactions, sortTransactions, duplicateRow, kindOf, statusOf, splitsOf,
  validateSplits, buildInstallmentRows, splitAmount, num, r2, isISO, ymOf, addMonthsYM, txISO, FREQUENCIES, scheduleKey, parseISO,
} from "./calc";
import "./finance.css";

const METHODS = ["Pix", "Débito", "Crédito", "Dinheiro", "Boleto", "Transferência", "Outro"];
const DEFAULT_CATS = ["Alimentação", "Moradia", "Transporte", "Saúde", "Educação", "Grêmio", "Lazer", "Compras", "Assinaturas", "Contas", "Dívidas", "Salário", "Outros"];
const PAY_LABEL = { PIX: "Pix", TED: "TED", DOC: "DOC", BOLETO: "Boleto", TRANSFER: "Transferência", TRANSFERENCIA: "Transferência", CARD: "Cartão", DEBIT: "Débito", CREDIT: "Crédito", DEBIT_CARD: "Débito", CREDIT_CARD: "Crédito", WITHDRAWAL: "Saque", DEPOSIT: "Depósito", FEE: "Tarifa", TARIFA: "Tarifa" };
const payLabel = (m) => { const k = String(m || "").toUpperCase().replace(/\s+/g, "_"); const t = String(m || "").replace(/_/g, " ").toLowerCase(); return PAY_LABEL[k] || t.charAt(0).toUpperCase() + t.slice(1); };

export const parseTags = (s) => Array.from(new Set(String(s || "").split(",").map((x) => x.trim().replace(/^#/, "")).filter(Boolean)));

// ---------------------------------------------------------------------------------------------
// Formulário completo (nova, editar, duplicar, transferência)
// ---------------------------------------------------------------------------------------------
export function TxFormModal({ entity, fin, session, initial, editId, startMode = "out", categories = [], title: titleProp, onClose }) {
  const accounts = fin.accounts.data.filter((a) => !a.archived);
  const bankLike = accounts.filter((a) => a.kind !== "credit_card");
  const cards = accounts.filter((a) => a.kind === "credit_card");
  const today = todayISO();
  const init = initial || {};
  const initKind = init.kind || "normal";
  const [mode, setMode] = useState(initKind === "transfer" ? "transfer" : init.type || startMode);
  const [desc, setDesc] = useState(init.desc || "");
  const [value, setValue] = useState(init.value != null ? String(init.value) : "");
  const [cat, setCat] = useState(init.cat || "");
  const [subcat, setSubcat] = useState(init.subcat || "");
  const [date, setDate] = useState(txISO(init) || today);
  const [accountId, setAccountId] = useState(init.account_id || (init.card_id ? "" : bankLike[0]?.id || ""));
  const [dir, setDir] = useState(initKind === "transfer" ? (init.type === "in" ? "in" : init.account_to_id ? "between" : "out") : "between");
  const [toId, setToId] = useState(init.account_to_id || "");
  const [method, setMethod] = useState(init.card_id ? "Crédito" : init.payment_method || "");
  const [cardId, setCardId] = useState(init.card_id || cards[0]?.id || "");
  const [status, setStatus] = useState(init.status || "paid");
  const [tags, setTags] = useState(Array.isArray(init.tags) ? init.tags.join(", ") : "");
  const [notes, setNotes] = useState(init.notes || "");
  const [n, setN] = useState(1);
  const [repeat, setRepeat] = useState("");
  const [splitsOn, setSplitsOn] = useState(Array.isArray(init.splits) && init.splits.length > 1);
  const [splits, setSplits] = useState(Array.isArray(init.splits) && init.splits.length > 1 ? init.splits.map((s) => ({ cat: s.cat, subcat: s.subcat || "", value: String(s.value) })) : [{ cat: "", subcat: "", value: "" }, { cat: "", subcat: "", value: "" }]);
  const [file, setFile] = useState(null);
  const [removeAttach, setRemoveAttach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const editing = !!editId;
  const isTransfer = mode === "transfer";
  const isCardPurchase = !isTransfer && mode === "out" && method === "Crédito";
  const total = Number(String(value).replace(",", "."));
  const canInstall = !editing && !isTransfer && mode === "out";
  const canRepeat = !editing && !isTransfer;
  const catList = useMemo(() => Array.from(new Set([...categories, ...DEFAULT_CATS])).sort((a, b) => a.localeCompare(b, "pt-BR")), [categories]);
  const nInst = canInstall ? Math.max(1, Math.min(60, Math.floor(Number(n) || 1))) : 1;
  const hasAttachSupport = cloudConfigured && !!session;
  const splitSum = r2(splits.reduce((a, s) => a + num(s.value), 0));

  const submit = async () => {
    setErr("");
    if (!(total > 0)) return setErr("Informe um valor maior que zero.");
    if (!isISO(date)) return setErr("Informe uma data válida.");
    if (!isTransfer && !desc.trim()) return setErr("Informe uma descrição.");
    if (isTransfer) {
      if (!accountId) return setErr(dir === "in" ? "Escolha a conta que recebe." : "Escolha a conta de origem.");
      if (dir === "between" && (!toId || toId === accountId)) return setErr("Escolha duas contas diferentes.");
    }
    if (isCardPurchase && !cardId) return setErr("Escolha o cartão (cadastre em Cartões se ainda não tiver).");
    if (splitsOn && !isTransfer) {
      if (nInst > 1) return setErr("Divisão em categorias não pode ser combinada com parcelamento.");
      const v = validateSplits(splits.map((s) => ({ ...s, cat: s.cat.trim() || "Sem categoria" })), total);
      if (!v.ok) return setErr(v.error);
    }
    if (repeat && nInst > 1) return setErr("Escolha parcelamento OU repetição, não os dois.");
    if (repeat && splitsOn) return setErr("Divisão em categorias não pode ser combinada com repetição.");
    if (file && (!hasAttachSupport || isOffline())) return setErr("Para anexar comprovante é preciso estar online com a sincronização ativa.");
    setBusy(true);
    try {
      const tagList = parseTags(tags);
      let row;
      if (isTransfer) {
        row = {
          desc: desc.trim() || (dir === "between" ? "Transferência entre contas" : dir === "out" ? "Transferência para fora das contas" : "Entrada de fora das contas"),
          value: r2(total), type: dir === "in" ? "in" : "out", date, status, kind: "transfer",
          account_id: accountId, account_to_id: dir === "between" ? toId : null, cat: null, subcat: null,
          card_id: null, payment_method: null, tags: tagList, notes: notes.trim() || null, splits: null,
        };
      } else {
        let splitRows = null, mainCat = cat.trim();
        if (splitsOn) {
          splitRows = splits.map((s) => ({ cat: s.cat.trim() || "Sem categoria", subcat: s.subcat.trim() || null, value: r2(num(s.value)) }));
          mainCat = splitRows.slice().sort((a, b) => b.value - a.value)[0].cat;
        }
        const cardDate = date > today ? "scheduled" : "paid";
        row = {
          desc: desc.trim(), value: r2(total), type: mode, date, kind: "normal",
          cat: mainCat || null, subcat: splitsOn ? null : subcat.trim() || null, splits: splitRows,
          status: isCardPurchase ? cardDate : status,
          account_id: isCardPurchase ? null : accountId || null, card_id: isCardPurchase ? cardId : null,
          account_to_id: null, payment_method: method || null, tags: tagList, notes: notes.trim() || null,
        };
      }
      let repeatItem = null;
      if (repeat && !isTransfer) {
        // A movimentação desta data entra normalmente; o cadastro recorrente gera as próximas (e não repete esta, pela chave).
        repeatItem = { id: newId(), name: row.desc, value: row.value, cat: row.cat, subcat: row.subcat, day: parseISO(date).d, type: row.type, frequency: repeat, start_date: date, account_id: row.account_id, card_id: row.card_id, payment_method: row.payment_method, active: true };
        const saved = await fin.recurring.add(repeatItem);
        if (saved === null) { setBusy(false); return; }
        row.recurrence_key = scheduleKey("recurring", repeatItem.id, date);
      }
      if (editing) {
        const patch = { ...row };
        if (file) { patch.attachment_path = await uploadTxAttachment(session.user.id, editId, file); if (init.attachment_path) deleteTxAttachment(init.attachment_path); }
        else if (removeAttach && init.attachment_path) { patch.attachment_path = null; deleteTxAttachment(init.attachment_path); }
        const ok = await entity.update(editId, patch);
        if (ok === false) { setBusy(false); return; }
      } else if (nInst > 1) {
        const group = newId();
        const list = buildInstallmentRows({ base: row, total: row.value, n: nInst, firstDate: date, group, today, firstStatus: row.status });
        if (file) { list[0].id = newId(); list[0].attachment_path = await uploadTxAttachment(session.user.id, list[0].id, file); }
        const res = await entity.addMany(list);
        if (!res) { setBusy(false); return; }
      } else {
        if (file) { row.id = newId(); row.attachment_path = await uploadTxAttachment(session.user.id, row.id, file); }
        const res = await entity.add(row);
        if (!res) { setBusy(false); return; }
      }
      if (repeatItem) await generateScheduled({ tx: entity, fixed: fin.fixed, recurring: fin.recurring, extra: [{ item: repeatItem, source: "recurring" }] });
      onClose(true);
    } catch (e) {
      setErr(e.message || String(e)); setBusy(false);
    }
  };

  const subOptions = useMemo(() => Array.from(new Set((entity.data || []).filter((x) => x.cat === cat && x.subcat).map((x) => x.subcat))), [entity.data, cat]);
  const title = titleProp || (editing ? "Editar movimentação" : initial ? "Duplicar movimentação" : isTransfer ? "Nova transferência" : "Nova movimentação");

  return (
    <Modal title={title} onClose={() => onClose(false)} wide onSubmit={submit}>
      {!editing && <Tabs value={mode} onChange={setMode} tabs={[{ key: "out", label: "Despesa" }, { key: "in", label: "Receita" }, { key: "transfer", label: "Transferência" }]} />}
      <div className="finForm">
        {isTransfer && (
          <Field label="Tipo de transferência">
            <select value={dir} onChange={(e) => setDir(e.target.value)} disabled={editing}>
              <option value="between">Entre minhas contas</option>
              <option value="out">Para fora das contas (ex.: aporte em investimento)</option>
              <option value="in">De fora para uma conta (ex.: resgate)</option>
            </select>
          </Field>
        )}
        <Field label={isTransfer ? "Descrição (opcional)" : "Descrição"}><input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder={isTransfer ? "Transferência" : "Ex.: Mercado"} autoFocus /></Field>
        <div className="finForm2">
          <Field label={nInst > 1 ? "Valor total" : "Valor"} hint={nInst > 1 && total > 0 ? `${nInst}× de ${money(splitAmount(total, nInst)[0])}${splitAmount(total, nInst)[0] !== splitAmount(total, nInst)[nInst - 1] ? " (última ajustada)" : ""}` : undefined}>
            <input type="number" inputMode="decimal" step="0.01" min="0" value={value} onChange={(e) => setValue(e.target.value)} />
          </Field>
          <Field label={nInst > 1 ? "Data da 1ª parcela" : "Data"}><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>

        {isTransfer ? (
          <div className="finForm2">
            <Field label={dir === "in" ? "Conta que recebe" : "Conta de origem"}>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Escolher…</option>{bankLike.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
            </Field>
            {dir === "between" && <Field label="Conta de destino"><select value={toId} onChange={(e) => setToId(e.target.value)}><option value="">Escolher…</option>{bankLike.filter((a) => a.id !== accountId).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
            <Field label="Situação"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="paid">Realizada</option><option value="scheduled">Agendada</option></select></Field>
          </div>
        ) : (
          <>
            {!splitsOn && (
              <div className="finForm2">
                <Field label="Categoria"><input list="finCatList" value={cat} onChange={(e) => setCat(e.target.value)} placeholder="Categoria" /><datalist id="finCatList">{catList.map((c) => <option key={c} value={c} />)}</datalist></Field>
                <Field label="Subcategoria (opcional)"><input list="finSubList" value={subcat} onChange={(e) => setSubcat(e.target.value)} /><datalist id="finSubList">{subOptions.map((c) => <option key={c} value={c} />)}</datalist></Field>
              </div>
            )}
            <div className="finForm2">
              <Field label="Forma de pagamento"><select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">—</option>{METHODS.filter((m) => mode === "out" || m !== "Crédito").map((m) => <option key={m} value={m}>{m}</option>)}</select></Field>
              {isCardPurchase
                ? <Field label="Cartão" hint={cards.length ? "A compra entra na fatura e só sai da conta quando você pagar a fatura." : "Nenhum cartão cadastrado — crie em Cartões."}><select value={cardId} onChange={(e) => setCardId(e.target.value)}><option value="">Escolher…</option>{cards.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
                : <Field label="Conta"><select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Sem conta específica</option>{bankLike.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
            </div>
            {!isCardPurchase && (
              <Field label="Situação"><select value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="paid">{mode === "in" ? "Recebida" : "Paga"}</option><option value="pending">Pendente (a {mode === "in" ? "receber" : "pagar"})</option><option value="scheduled">Agendada</option>
              </select></Field>
            )}
            {canInstall && (
              <Field label="Parcelas" hint={isCardPurchase ? "Cada parcela cai numa fatura (mês) diferente." : "As parcelas futuras ficam agendadas até você confirmá-las."}>
                <input type="number" min="1" max="60" value={n} onChange={(e) => setN(e.target.value)} />
              </Field>
            )}
            {canRepeat && (
              <Field label="Repetir" hint={repeat ? "Cria um pagamento recorrente: as próximas ocorrências ficam agendadas para você confirmar." : undefined}>
                <select value={repeat} onChange={(e) => setRepeat(e.target.value)} disabled={nInst > 1}>
                  <option value="">Não repetir</option>{Object.entries(FREQUENCIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
            )}
            <label className="notifToggleRow"><span>Dividir em várias categorias</span><input type="checkbox" checked={splitsOn} disabled={nInst > 1} onChange={(e) => setSplitsOn(e.target.checked)} /></label>
            {splitsOn && (
              <div className="finForm">
                {splits.map((s, i) => (
                  <div className="finSplitRow" key={i}>
                    <input list="finCatList" placeholder="Categoria" value={s.cat} onChange={(e) => setSplits((l) => l.map((x, j) => (j === i ? { ...x, cat: e.target.value } : x)))} />
                    <input placeholder="Subcat." value={s.subcat} onChange={(e) => setSplits((l) => l.map((x, j) => (j === i ? { ...x, subcat: e.target.value } : x)))} />
                    <input type="number" step="0.01" min="0" placeholder="Valor" value={s.value} onChange={(e) => setSplits((l) => l.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                    <button type="button" className="finIconBtn" disabled={splits.length <= 2} onClick={() => setSplits((l) => l.filter((_, j) => j !== i))} aria-label="Remover"><X size={15} /></button>
                  </div>
                ))}
                <div className="finRow">
                  <button type="button" className="ghost" onClick={() => setSplits((l) => [...l, { cat: "", subcat: "", value: "" }])}><Plus size={13} /> Categoria</button>
                  <small className={Math.abs(splitSum - r2(total)) > 0.01 ? "negative" : "positive"}>Soma {money(splitSum)} de {money(r2(total) || 0)}</small>
                </div>
              </div>
            )}
          </>
        )}
        <Field label="Tags (separe por vírgula)"><input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="viagem, urgente" /></Field>
        <Field label="Observações"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        <div className="finAttach">
          <Paperclip size={14} />
          {init.attachment_path && !removeAttach && !file && <><button type="button" className="ghost" onClick={() => openTxAttachment(init.attachment_path).catch((e) => alert(e.message))}>Ver comprovante</button><button type="button" className="ghost danger" onClick={() => setRemoveAttach(true)}>Remover</button></>}
          {hasAttachSupport
            ? <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
            : <small className="finHint">Comprovantes exigem a sincronização ativa.</small>}
        </div>
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? "Salvando…" : editing ? "Salvar alterações" : nInst > 1 ? `Criar ${nInst} parcelas` : "Salvar"}</button>
      </div>
    </Modal>
  );
}

// Confirmar uma movimentação pendente/agendada (valor e data podem ser ajustados antes de efetivar).
export function ConfirmModal({ row, entity, fin, onClose }) {
  const [value, setValue] = useState(String(row.value));
  const [date, setDate] = useState(txISO(row) && txISO(row) <= todayISO() ? txISO(row) : todayISO());
  const [accountId, setAccountId] = useState(row.account_id || "");
  const accounts = fin.accounts.data.filter((a) => !a.archived && a.kind !== "credit_card");
  const save = async () => {
    const v = Number(value);
    if (!(v > 0)) return alert("Informe um valor maior que zero.");
    const ok = await entity.update(row.id, { status: "paid", value: r2(v), date, account_id: accountId || null });
    if (ok !== false) onClose(true);
  };
  return (
    <Modal title={row.type === "in" ? "Confirmar recebimento" : "Confirmar pagamento"} onClose={() => onClose(false)} onSubmit={save}>
      <p className="authSub">{row.desc}</p>
      <Field label="Valor efetivo"><input type="number" step="0.01" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
      <Field label="Data"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      <Field label="Conta"><select value={accountId} onChange={(e) => setAccountId(e.target.value)}><option value="">Sem conta específica</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <button className="primary" type="submit">Confirmar</button>
    </Modal>
  );
}

// ---------------------------------------------------------------------------------------------
// Extrato com filtros, busca, ações e histórico
// ---------------------------------------------------------------------------------------------
export default function TxExplorer({ entity, fin, session, details = [] }) {
  const { data, loadMonth, loadedMonths, loadingAny, cloud } = entity;
  const today = todayISO(), yest = addDays(today, -1);
  const accounts = fin.accounts.data;
  const accName = useMemo(() => { const m = {}; accounts.forEach((a) => { m[a.id] = a.name; }); return m; }, [accounts]);
  const dmap = useMemo(() => { const m = {}; details.forEach((d) => { m[d.pluggy_transaction_id] = d; }); return m; }, [details]);
  const [f, setF] = useState({ q: "", type: "all", status: "all", cat: "all", accountId: "all", from: "", to: "", tag: "" });
  const [showFilters, setShowFilters] = useState(false);
  const [form, setForm] = useState(null);       // { initial, editId, startMode }
  const [confirmRow, setConfirmRow] = useState(null);
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));

  const cats = useMemo(() => Array.from(new Set(data.flatMap((x) => splitsOf(x).map((s) => s.cat)).filter((c) => c && c !== "Sem categoria"))).sort((a, b) => a.localeCompare(b, "pt-BR")), [data]);
  const allTags = useMemo(() => Array.from(new Set(data.flatMap((x) => (Array.isArray(x.tags) ? x.tags : [])))).sort(), [data]);
  const shown = useMemo(() => sortTransactions(filterTransactions(data, f, today)), [data, f, today]);
  const ie = useMemo(() => incomeExpense(shown, today), [shown, today]);
  const forecast = useMemo(() => {
    let toPay = 0, toReceive = 0;
    shown.forEach((t) => { if (kindOf(t) !== "normal" || t.card_id) return; if (statusOf(t, today) === "paid") return; if (t.type === "in") toReceive += num(t.value); else toPay += num(t.value); });
    return { toPay: r2(toPay), toReceive: r2(toReceive) };
  }, [shown, today]);
  const filtersActive = f.type !== "all" || f.status !== "all" || f.cat !== "all" || f.accountId !== "all" || f.from || f.to || f.tag;

  const earliest = loadedMonths && loadedMonths.size > 0 ? Array.from(loadedMonths).sort()[0] : ymOf(today);
  const prevYM = addMonthsYM(earliest, -1);
  const prevLabel = new Date(prevYM + "-02").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const dayLabel = (d) => { const k = String(d || "").slice(0, 10); return k === today ? "Hoje" : k === yest ? "Ontem" : formatTxDate(d) || "Sem data"; };

  const remove = async (t) => {
    if (t.installment_group) {
      if (confirm(`Excluir TODAS as ${t.installment_total || ""} parcelas desta compra?\n\nOK = excluir todas · Cancelar = escolher só esta`)) {
        await deleteInstallmentGroup({ group: t.installment_group, entity }); return;
      }
    }
    if (!confirm(`Excluir "${t.desc}"?` + (t.debt_id ? "\n\nO pagamento também será removido do histórico da dívida." : ""))) return;
    await deleteTransactionCascade({ tx: t, entity, debts: fin.debts, debtPayments: fin.debtPayments, fixed: fin.fixed, recurring: fin.recurring });
  };

  const kindIcon = (t) => kindOf(t) === "transfer" ? <ArrowLeftRight size={15} /> : kindOf(t) === "card_payment" ? <CreditCard size={15} /> : t.type === "in" ? <ArrowUp size={15} /> : <ArrowDown size={15} />;
  const dotClass = (t) => kindOf(t) === "normal" ? (t.type === "in" ? "in" : "out") : "";

  return (
    <div className="panel">
      <div className="panelTitle"><h2>Extrato</h2><span>{shown.length}{shown.length !== data.length ? ` de ${data.length}` : ""} movimentações</span></div>
      <div className="finRow" style={{ marginBottom: 12 }}>
        <button type="button" className="primary" style={{ margin: 0, padding: "9px 14px" }} onClick={() => setForm({ startMode: "out" })}><Plus size={15} /> Nova movimentação</button>
        <button type="button" className="ghost" onClick={() => setForm({ startMode: "transfer" })}><ArrowLeftRight size={13} /> Transferência</button>
        <span className="finSpace" />
        <button type="button" className={"ghost" + (filtersActive ? " danger" : "")} onClick={() => setShowFilters((v) => !v)}>Filtros{filtersActive ? " •" : ""}</button>
      </div>
      <div className="txTools">
        <input value={f.q} onChange={(e) => set("q", e.target.value)} placeholder="Buscar por descrição, categoria, tag, observação…" />
        <div className="modeToggle">
          {[["all", "Todas"], ["in", "Receitas"], ["out", "Despesas"], ["transfer", "Transf."]].map(([k, l]) => <button key={k} type="button" className={f.type === k ? "active" : ""} onClick={() => set("type", k)}>{l}</button>)}
        </div>
      </div>
      {showFilters && (
        <div className="finForm2" style={{ margin: "12px 0" }}>
          <label>Status<select value={f.status} onChange={(e) => set("status", e.target.value)}><option value="all">Todos</option><option value="paid">Pagas / recebidas</option><option value="pending">Pendentes</option><option value="scheduled">Agendadas</option></select></label>
          <label>Categoria<select value={f.cat} onChange={(e) => set("cat", e.target.value)}><option value="all">Todas</option>{cats.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
          <label>Conta ou cartão<select value={f.accountId} onChange={(e) => set("accountId", e.target.value)}><option value="all">Todas</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
          <label>Tag<select value={f.tag} onChange={(e) => set("tag", e.target.value)}><option value="">Todas</option>{allTags.map((c) => <option key={c} value={c}>#{c}</option>)}</select></label>
          <label>De<input type="date" value={f.from} onChange={(e) => set("from", e.target.value)} /></label>
          <label>Até<input type="date" value={f.to} onChange={(e) => set("to", e.target.value)} /></label>
          <button type="button" className="ghost" onClick={() => setF({ q: f.q, type: "all", status: "all", cat: "all", accountId: "all", from: "", to: "", tag: "" })}>Limpar filtros</button>
        </div>
      )}
      <div className="txSummary">
        <div><small>Receitas</small><b className="positive">{money(ie.income)}</b></div>
        <div><small>Despesas</small><b className="negative">{money(ie.expense)}</b></div>
        <div><small>Resultado</small><b className={ie.result >= 0 ? "positive" : "negative"}>{money(ie.result)}</b></div>
      </div>
      {(forecast.toPay > 0 || forecast.toReceive > 0) && <p className="finNote">Previsto na lista: a pagar {money(forecast.toPay)} · a receber {money(forecast.toReceive)} (pendentes/agendadas, ainda fora dos totais acima). Transferências e pagamentos de fatura não entram em receitas/despesas.</p>}

      {(() => {
        let prev = null;
        return shown.map((x) => {
          const k = String(x.date || "").slice(0, 10);
          const head = k !== prev ? <div className="txDayHead" key={"h" + x.id}>{dayLabel(x.date)}</div> : null;
          prev = k;
          const d = x.pluggy_transaction_id ? dmap[x.pluggy_transaction_id] : null;
          const st = statusOf(x, today), kind = kindOf(x);
          const due = st !== "paid" && (!txISO(x) || txISO(x) <= today);
          const needsConfirm = st !== "paid" && kind === "normal" && !x.card_id;
          const sp = Array.isArray(x.splits) && x.splits.length > 1;
          const where = kind === "transfer" ? `${accName[x.account_id] || "Sem conta"} ${x.type === "in" ? "←" : "→"} ${x.type === "in" ? "fora das contas" : x.account_to_id ? accName[x.account_to_id] || "?" : "fora das contas"}` : kind === "card_payment" ? `Fatura ${x.invoice_ref || ""} · ${accName[x.card_id] || "cartão"}` : x.card_id ? accName[x.card_id] : accName[x.account_id];
          return [head, (
            <div className="transaction" key={x.id}>
              <div className="txMain">
                <span className={"txDot " + dotClass(x)}>{kindIcon(x)}</span>
                <div>
                  <b>{x.desc}
                    {d && d.status === "PENDING" && <em className="txPending">Pendente</em>}
                    {st === "pending" && <Badge tone="warn">{due ? "A confirmar" : "Pendente"}</Badge>}
                    {st === "scheduled" && !x.card_id && <Badge tone={due ? "warn" : "info"}>{due ? "A confirmar" : "Agendada"}</Badge>}
                    {x.installment_total > 1 && <Badge>{x.installment_no}/{x.installment_total}</Badge>}
                    {sp && <Badge>Dividida</Badge>}
                    {x.attachment_path && <Paperclip size={12} style={{ marginLeft: 6, verticalAlign: "middle" }} />}
                  </b>
                  <small>
                    {kind === "normal" ? `${x.cat || "Sem categoria"}${x.subcat ? " › " + x.subcat : ""} · ` : ""}{formatTxDate(x.date)}
                    {where ? ` · ${where}` : ""}{x.payment_method ? ` · ${x.payment_method}` : ""}{x.source === "pluggy" ? " · importado do banco" : ""}
                  </small>
                  {sp && <small>{x.splits.map((s) => `${s.cat} ${money(num(s.value))}`).join(" · ")}</small>}
                  {Array.isArray(x.tags) && x.tags.length > 0 && <div className="finChips" style={{ marginTop: 5 }}>{x.tags.map((tg) => <span className="finChip" key={tg}>#{tg}</span>)}</div>}
                  {x.notes && <small>“{x.notes}”</small>}
                  {d && (d.payment_method || d.counterparty_name || (d.merchant_name && d.merchant_name !== x.desc) || d.reason) && (
                    <div className="txDetail">
                      {d.payment_method && <span className="txChip">{payLabel(d.payment_method)}</span>}
                      {d.counterparty_name && <span className="txWho">{x.type === "in" ? "de " : "para "}{d.counterparty_name}</span>}
                      {d.merchant_name && d.merchant_name !== x.desc && <span className="txWho">{d.merchant_name}</span>}
                      {d.reason && <span className="txReason">“{d.reason}”</span>}
                    </div>
                  )}
                </div>
              </div>
              <strong className={kind === "normal" ? (x.type === "in" ? "positive" : "negative") : ""}>{kind === "normal" ? (x.type === "in" ? "+" : "-") : ""} {money(num(x.value))}</strong>
              {needsConfirm && <button type="button" className="finIconBtn" title="Confirmar" onClick={() => setConfirmRow(x)}><Check size={16} /></button>}
              {kind !== "card_payment" && x.source !== "pluggy" && <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ initial: x, editId: x.id })}><Pencil size={15} /></button>}
              {kind !== "card_payment" && <button type="button" className="finIconBtn" title="Duplicar" onClick={() => setForm({ initial: duplicateRow(x) })}><Copy size={15} /></button>}
              <button type="button" className="finIconBtn" title="Excluir" onClick={() => remove(x)}><Trash2 size={15} /></button>
            </div>
          )];
        });
      })()}
      {shown.length === 0 && <p className="emptyHint">{data.length === 0 ? "Nenhuma movimentação por aqui ainda." : "Nada encontrado com esse filtro."}</p>}
      {cloud && <button className="ghost" style={{ marginTop: 10 }} disabled={loadingAny} onClick={() => loadMonth(prevYM)}>{loadingAny ? "Carregando..." : `Carregar ${prevLabel}`}</button>}

      {form && <TxFormModal entity={entity} fin={fin} session={session} initial={form.initial} editId={form.editId} startMode={form.startMode} categories={cats} onClose={() => setForm(null)} />}
      {confirmRow && <ConfirmModal row={confirmRow} entity={entity} fin={fin} onClose={() => setConfirmRow(null)} />}
    </div>
  );
}
