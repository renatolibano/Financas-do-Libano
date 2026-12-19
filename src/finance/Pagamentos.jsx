import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, CheckCircle2, Hourglass, Plus, Pencil, Trash2, Pause, Play, RefreshCw, Check, X } from "lucide-react";
import { formatTxDate } from "../lib/format";
import { newId } from "../lib/offlineQueue";
import { Modal, Field, StatCard, Badge, Tabs, fmt } from "./ui";
import { useTxRows } from "./data";
import { generateScheduled, deleteTransactionCascade } from "./actions";
import { ConfirmModal } from "./Movimentacoes";
import { normalizeSchedule, occurrencesOf, scheduleKey, FREQUENCIES, todayISO, addDays, addMonths, monthStart, monthEnd, ymOf, num, diffDays, kindOf, statusOf, upcomingOccurrences } from "./calc";
import "./finance.css";

const DEFAULT_CATS = ["Assinaturas", "Moradia", "Contas fixas", "Educação", "Grêmio", "Saúde", "Transporte", "Salário", "Outros"];

// ---------- cadastro (fixo ou recorrente) ----------
export function ScheduleFormModal({ source, entity, item, fin, tx, onClose }) {
  const isFixed = source === "fixed";
  const today = todayISO();
  const [name, setName] = useState(item?.name || "");
  const [value, setValue] = useState(item ? String(item.value) : "");
  const [type, setType] = useState(item?.type === "in" ? "in" : "out");
  const [cat, setCat] = useState(item?.cat || "");
  const [freq, setFreq] = useState(item?.frequency || "monthly");
  const [start, setStart] = useState(item?.start_date || today);
  const [end, setEnd] = useState(item?.end_date || "");
  const [day, setDay] = useState(item?.day ? String(item.day) : String(Number(today.slice(8))));
  const [accId, setAccId] = useState(item?.account_id || "");
  const [cardId, setCardId] = useState(item?.card_id || "");
  const [err, setErr] = useState("");
  const accounts = fin.accounts.data.filter((a) => !a.archived && a.kind !== "credit_card");
  const cards = fin.accounts.data.filter((a) => !a.archived && a.kind === "credit_card");
  const monthly = !["weekly", "biweekly"].includes(freq);
  const save = async () => {
    const v = Number(value), d = Math.floor(Number(day));
    if (!name.trim()) return setErr("Dê um nome.");
    if (!(v > 0)) return setErr("Informe um valor maior que zero.");
    if (monthly && !(d >= 1 && d <= 31)) return setErr("Informe o dia do mês (1 a 31).");
    if (end && start && end < start) return setErr("O término não pode ser antes do início.");
    const startDay = Number((start || today).slice(8));
    const row = { name: name.trim(), value: v, cat: cat.trim() || null, day: monthly ? d : startDay, start_date: start || null, end_date: end || null, account_id: accId || null, card_id: cardId || null };
    if (!isFixed) Object.assign(row, { type, frequency: freq });
    if (!cat.trim() && !isFixed) row.cat = "Assinaturas";
    const id = item?.id || newId();
    const full = { ...(item || {}), id, ...row, active: item ? item.active !== false : true };
    const res = item ? await entity.update(item.id, row) : await entity.add(full);
    if (res === null) return;
    // passa o cadastro recém-salvo explicitamente (o estado da tela só atualiza depois) — sem duplicar, a chave é a mesma
    await generateScheduled({ tx, fixed: fin.fixed, recurring: fin.recurring, extra: [{ item: full, source }] });
    onClose(true);
  };
  return (
    <Modal title={item ? "Editar pagamento" : isFixed ? "Novo pagamento fixo" : "Novo pagamento recorrente"} onClose={() => onClose(false)} onSubmit={save}>
      <div className="finForm">
        {!isFixed && <Tabs value={type} onChange={setType} tabs={[{ key: "out", label: "Despesa" }, { key: "in", label: "Receita" }]} />}
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Internet" autoFocus /></Field>
        <div className="finForm2">
          <Field label="Valor"><input type="number" step="0.01" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <Field label="Categoria"><input list="finRecCats" value={cat} onChange={(e) => setCat(e.target.value)} /><datalist id="finRecCats">{DEFAULT_CATS.map((c) => <option key={c} value={c} />)}</datalist></Field>
        </div>
        {!isFixed && <Field label="Frequência"><select value={freq} onChange={(e) => setFreq(e.target.value)}>{Object.entries(FREQUENCIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
        <div className="finForm2">
          {monthly && <Field label="Dia do mês" hint="Dia 31 cai no último dia dos meses mais curtos."><input type="number" min="1" max="31" value={day} onChange={(e) => setDay(e.target.value)} /></Field>}
          <Field label={monthly ? "Início" : "Primeira data"}><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Término (opcional)"><input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        <div className="finForm2">
          <Field label="Conta"><select value={accId} onChange={(e) => setAccId(e.target.value)} disabled={!!cardId}><option value="">Sem conta específica</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          {type === "out" && cards.length > 0 && <Field label="Ou cartão de crédito"><select value={cardId} onChange={(e) => setCardId(e.target.value)}><option value="">—</option>{cards.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>}
        </div>
        <p className="finNote">As próximas ocorrências são criadas como “agendadas”; você confirma (e pode ajustar o valor) antes de efetivar.</p>
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

// ---------- agenda: o que está pendente/agendado ----------
export function PaymentsAgenda({ tx, fin, session }) {
  const today = todayISO();
  const to = addDays(today, 60);
  const { rows } = useTxRows(tx, {
    key: "agenda", build: (q) => q.in("status", ["pending", "scheduled"]).eq("kind", "normal").is("card_id", null).lte("date", to).order("date", { ascending: true }),
    filter: (r) => ["pending", "scheduled"].includes(r.status) && kindOf(r) === "normal" && !r.card_id,
  });
  const list = useMemo(() => rows.filter((r) => { const d = r.date; return /^\d{4}/.test(String(d)) && d <= to; }).sort((a, b) => String(a.date).localeCompare(String(b.date))), [rows, to]);
  const [confirm_, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const ran = useRef(false);
  const gen = async (manual) => {
    setBusy(true);
    const n = await generateScheduled({ tx, fixed: fin.fixed, recurring: fin.recurring });
    setBusy(false);
    if (manual) alert(n ? `${n} pagamento(s) agendado(s) gerado(s).` : "Tudo em dia: nenhuma ocorrência nova para gerar.");
  };
  // Gera sozinho uma vez ao abrir a tela, quando os cadastros já carregaram (idempotente: não duplica).
  useEffect(() => {
    if (ran.current || fin.fixed.loading || fin.recurring.loading) return;
    ran.current = true; gen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fin.fixed.loading, fin.recurring.loading]);
  const sum = (arr, type) => arr.filter((r) => r.type === type).reduce((a, r) => a + num(r.value), 0);
  const overdue = list.filter((r) => r.date < today), next30 = list.filter((r) => r.date >= today && r.date <= addDays(today, 30));
  const remove = async (r) => {
    if (!confirm(r.recurrence_key ? `Pular "${r.desc}" desta vez? As próximas ocorrências continuam.` : `Excluir "${r.desc}"?`)) return;
    await deleteTransactionCascade({ tx: r, entity: tx, debts: fin.debts, debtPayments: fin.debtPayments, fixed: fin.fixed, recurring: fin.recurring });
  };
  return (
    <div className="panel">
      <div className="panelTitle"><h2>Agenda · a confirmar</h2><button type="button" disabled={busy} onClick={() => gen(true)}><RefreshCw size={12} /> Gerar agendadas</button></div>
      <div className="stats finStats3" style={{ marginBottom: 14 }}>
        <StatCard title="Em atraso" value={fmt(sum(overdue, "out") - sum(overdue, "in"), fin.hideValues)} tone={overdue.length ? "neg" : undefined} sub={`${overdue.length} item(ns)`} />
        <StatCard title="A pagar (30 dias)" value={fmt(sum(next30, "out"), fin.hideValues)} sub={`${next30.filter((r) => r.type === "out").length} item(ns)`} />
        <StatCard title="A receber (30 dias)" value={fmt(sum(next30, "in"), fin.hideValues)} tone="pos" sub={`${next30.filter((r) => r.type === "in").length} item(ns)`} />
      </div>
      <div className="finList">
        {list.map((r) => {
          const late = r.date < today, st = statusOf(r, today);
          return (
            <div key={r.id}>
              <div className="finGrow"><b>{r.desc}{r.recurrence_key && <Badge>recorrente</Badge>}{late && <Badge tone="bad">atrasado</Badge>}{st === "pending" && <Badge tone="warn">pendente</Badge>}</b>
                <small>{formatTxDate(r.date)}{r.date === today ? " · hoje" : r.date > today ? ` · em ${diffDays(today, r.date)} dias` : ` · ${diffDays(r.date, today)} dia(s) atrás`}{r.cat ? ` · ${r.cat}` : ""}</small></div>
              <span className={"finAmt " + (r.type === "in" ? "positive" : "")}>{r.type === "in" ? "+ " : ""}{fmt(num(r.value), fin.hideValues)}</span>
              <button type="button" className="finIconBtn" title={r.type === "in" ? "Confirmar recebimento" : "Confirmar pagamento"} onClick={() => setConfirm(r)}><Check size={16} /></button>
              <button type="button" className="finIconBtn" title={r.recurrence_key ? "Pular desta vez" : "Excluir"} onClick={() => remove(r)}><X size={16} /></button>
            </div>
          );
        })}
        {!list.length && <p className="emptyHint">Nada a confirmar nos próximos 60 dias. Cadastre pagamentos fixos/recorrentes abaixo para eles aparecerem aqui.</p>}
      </div>
      {confirm_ && <ConfirmModal row={confirm_} entity={tx} fin={fin} onClose={() => setConfirm(null)} />}
    </div>
  );
}

// ---------- listas de cadastros ----------
function ScheduleManager({ source, entity, fin, tx, title, emptyText }) {
  const today = todayISO();
  const [form, setForm] = useState(null);
  const isFixed = source === "fixed";
  const from = monthStart(ymOf(today));
  const { rows } = useTxRows(tx, {
    key: "sched:" + source, build: (q) => q.not("recurrence_key", "is", null).gte("date", from).lte("date", addDays(today, 60)),
    filter: (r) => !!r.recurrence_key,
  });
  const byKey = useMemo(() => { const m = {}; rows.forEach((r) => { m[r.recurrence_key] = r; }); return m; }, [rows]);
  const items = entity.data.map((x) => ({ raw: x, s: normalizeSchedule(x, source) })).sort((a, b) => (a.s.day || 0) - (b.s.day || 0) || a.s.name.localeCompare(b.s.name));
  const monthTotal = items.filter((i) => i.s.active && i.s.type === "out" && i.s.frequency === "monthly").reduce((a, i) => a + i.s.value, 0);
  const statusOf_ = (s) => {
    if (!s.active) return ["Pausado", ""];
    const cur = occurrencesOf({ ...s, start: s.start }, from, monthEnd(ymOf(today)));
    const k = cur.length ? scheduleKey(source, s.id, cur[cur.length - 1]) : null;
    const r = k && byKey[k];
    if (r && statusOf(r, today) === "paid") return [s.type === "in" ? "Recebido no mês" : "Pago no mês", "ok"];
    if (r && r.date < today) return ["Em atraso", "bad"];
    if (r) return ["Agendado", "info"];
    const nxt = occurrencesOf({ ...s, start: s.start || today }, today, addDays(today, 400))[0];
    return [nxt ? `Próximo ${formatTxDate(nxt).slice(0, 5)}` : "Encerrado", nxt ? "" : "warn"];
  };
  const remove = async (x) => { if (confirm(`Excluir "${x.name}"? As movimentações já geradas continuam no extrato.`)) await entity.remove(x.id); };
  return (
    <div className="panel">
      <div className="panelTitle"><h2>{title}</h2><button type="button" onClick={() => setForm({})}><Plus size={12} /> Novo</button></div>
      {isFixed && <div className="stats finStats3" style={{ marginBottom: 12 }}>
        <StatCard title="Total fixo mensal" value={fmt(monthTotal, fin.hideValues)} icon={<CalendarClock />} big />
        <StatCard title="Cadastrados" value={String(items.length)} icon={<CheckCircle2 />} />
        <StatCard title="Pausados" value={String(items.filter((i) => !i.s.active).length)} icon={<Hourglass />} />
      </div>}
      <div className="finList">
        {items.map(({ raw, s }) => {
          const [label, tone] = statusOf_(s);
          return (
            <div key={raw.id}>
              <div className="finGrow"><b>{s.name}{s.type === "in" && <Badge tone="ok">receita</Badge>}<Badge tone={tone}>{label}</Badge></b>
                <small>{s.cat} · {FREQUENCIES[s.frequency].toLowerCase()}{["weekly", "biweekly"].includes(s.frequency) ? "" : ` · dia ${s.day}`}{s.start ? ` · desde ${formatTxDate(s.start).slice(0, 10)}` : ""}{s.end ? ` · até ${formatTxDate(s.end)}` : ""}</small></div>
              <span className={"finAmt " + (s.type === "in" ? "positive" : "")}>{fmt(s.value, fin.hideValues)}</span>
              <button type="button" className="finIconBtn" title={s.active ? "Pausar" : "Retomar"} onClick={() => entity.update(raw.id, { active: !s.active })}>{s.active ? <Pause size={15} /> : <Play size={15} />}</button>
              <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ item: raw })}><Pencil size={15} /></button>
              <button type="button" className="finIconBtn" title="Excluir" onClick={() => remove(raw)}><Trash2 size={15} /></button>
            </div>
          );
        })}
        {!items.length && <p className="emptyHint">{emptyText}</p>}
      </div>
      {form && <ScheduleFormModal source={source} entity={entity} item={form.item} fin={fin} tx={tx} onClose={() => setForm(null)} />}
    </div>
  );
}

export function FinFixed({ tx, fin, session }) {
  return <div className="content"><PaymentsAgenda tx={tx} fin={fin} session={session} /><ScheduleManager source="fixed" entity={fin.fixed} fin={fin} tx={tx} title="Pagamentos fixos mensais" emptyText="Nenhum pagamento fixo cadastrado ainda (aluguel, internet, luz…)." /></div>;
}
export function FinRecurring({ tx, fin, session }) {
  return <div className="content"><PaymentsAgenda tx={tx} fin={fin} session={session} /><ScheduleManager source="recurring" entity={fin.recurring} fin={fin} tx={tx} title="Pagamentos e receitas recorrentes" emptyText="Cadastre assinaturas, salário, mensalidades e outras repetições (semanal, mensal, anual…)." /></div>;
}
export { upcomingOccurrences, addMonths };
