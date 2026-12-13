import React, { useMemo, useState } from "react";
import { TrendingUp, Wallet, PiggyBank, Coins, Plus, Pencil, Trash2, RefreshCw } from "lucide-react";
import { formatTxDate } from "../lib/format";
import { newId } from "../lib/offlineQueue";
import { Modal, Field, StatCard, Donut, LineChart, BarChart, Badge, SourceTag, Tabs, fmt, pct1, FIN_PALETTE, compact } from "./ui";
import {
  ASSET_CLASSES, importedInvestments, investmentStats, applyInvestMove, allocationByClass, portfolioSeries, incomeByMonth,
  todayISO, labelYM, num, r2,
} from "./calc";
import "./finance.css";

const MOVE_LABEL = { aporte: "Aporte", retirada: "Retirada", rendimento: "Rendimento recebido", taxa: "Taxa / custo", valor: "Atualização do valor atual" };
const QTY_CLASSES = ["acoes", "fii", "etf", "cripto", "fundos"];

function InvestFormModal({ fin, inv, onClose }) {
  const today = todayISO();
  const [name, setName] = useState(inv?.name || "");
  const [institution, setInstitution] = useState(inv?.institution || "");
  const [cls, setCls] = useState(inv?.asset_class || "cdb");
  const [qty, setQty] = useState(inv?.quantity != null ? String(inv.quantity) : "");
  const [avg, setAvg] = useState(inv?.avg_price != null ? String(inv.avg_price) : "");
  const [invested, setInvested] = useState(inv ? String(inv.invested) : "");
  const [current, setCurrent] = useState(inv ? String(inv.current_value) : "");
  const [applied, setApplied] = useState(inv?.applied_on || today);
  const [due, setDue] = useState(inv?.due_date || "");
  const [rate, setRate] = useState(inv?.rate_label || "");
  const [source, setSource] = useState(inv?.data_source || "manual");
  const [notes, setNotes] = useState(inv?.notes || "");
  const [err, setErr] = useState("");
  const hasMoves = inv && fin.moves.data.some((m) => m.investment_id === inv.id);
  const save = async () => {
    if (!name.trim()) return setErr("Dê um nome ao investimento.");
    const cur = current === "" ? null : Number(current), inv0 = invested === "" ? 0 : Number(invested);
    if (cur == null || !(cur >= 0)) return setErr("Informe o valor atual.");
    if (!(inv0 >= 0)) return setErr("Valor investido inválido.");
    const row = {
      name: name.trim(), institution: institution.trim() || null, asset_class: cls, quantity: qty === "" ? null : Number(qty), avg_price: avg === "" ? null : Number(avg),
      applied_on: applied || null, due_date: due || null, rate_label: rate.trim() || null, data_source: source, notes: notes.trim() || null, updated_at: new Date().toISOString(),
    };
    if (inv) {
      const patch = { ...row };
      if (!hasMoves) patch.invested = inv0;
      if (Math.abs(cur - num(inv.current_value)) > 0.004) {
        patch.current_value = r2(cur); patch.value_updated_on = today;
        await fin.moves.add({ investment_id: inv.id, date: today, kind: "valor", amount: r2(cur), value_after: r2(cur), notes: "Valor atualizado na edição" });
      }
      const res = await fin.investments.update(inv.id, patch); if (res === null) return;
    } else {
      const id = newId();
      const res = await fin.investments.add({ id, ...row, invested: r2(inv0), current_value: r2(cur), value_updated_on: today, active: true });
      if (res === null) return;
      if (inv0 > 0) await fin.moves.add({ investment_id: id, date: applied || today, kind: "aporte", amount: r2(inv0), quantity: row.quantity, price: row.avg_price, value_after: r2(cur), notes: "Saldo inicial cadastrado" });
      else if (cur > 0) await fin.moves.add({ investment_id: id, date: applied || today, kind: "valor", amount: r2(cur), value_after: r2(cur), notes: "Valor inicial cadastrado" });
    }
    onClose(true);
  };
  return (
    <Modal title={inv ? "Editar investimento" : "Novo investimento"} onClose={() => onClose(false)} wide onSubmit={save}>
      <div className="finForm">
        <div className="finForm2">
          <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Tesouro Selic 2029" autoFocus /></Field>
          <Field label="Instituição / corretora"><input value={institution} onChange={(e) => setInstitution(e.target.value)} /></Field>
          <Field label="Tipo de ativo"><select value={cls} onChange={(e) => setCls(e.target.value)}>{Object.entries(ASSET_CLASSES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Rentabilidade contratada (texto)"><input value={rate} onChange={(e) => setRate(e.target.value)} placeholder="Ex.: 110% do CDI" /></Field>
          {QTY_CLASSES.includes(cls) && <><Field label="Quantidade"><input type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></Field><Field label="Preço médio"><input type="number" step="any" min="0" value={avg} onChange={(e) => setAvg(e.target.value)} /></Field></>}
          <Field label={inv && hasMoves ? "Valor investido (soma dos aportes)" : "Valor investido"} hint={inv && hasMoves ? "Muda registrando aportes/retiradas." : undefined}><input type="number" step="0.01" min="0" value={invested} disabled={!!hasMoves} onChange={(e) => setInvested(e.target.value)} /></Field>
          <Field label="Valor atual" hint="Informado por você; o app não busca cotações."><input type="number" step="0.01" min="0" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="Data da aplicação"><input type="date" value={applied} onChange={(e) => setApplied(e.target.value)} /></Field>
          <Field label="Vencimento (se houver)"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
        </div>
        <Field label="Origem do valor atual"><select value={source} onChange={(e) => setSource(e.target.value)}><option value="manual">Informado por mim (valor real)</option><option value="estimated">Estimado por mim (aproximação)</option></select></Field>
        <Field label="Observações"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

function MoveModal({ inv, fin, tx, preset, onClose }) {
  const [kind, setKind] = useState(preset || "aporte");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState("");
  const [accId, setAccId] = useState("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState("");
  const accounts = fin.accounts.data.filter((a) => !a.archived && a.kind !== "credit_card");
  const label = kind === "valor" ? "Novo valor atual" : "Valor";
  const save = async () => {
    const v = Number(amount);
    if (!(v >= 0) || (kind !== "valor" && !(v > 0))) return setErr("Informe um valor válido.");
    if (kind === "retirada" && v > num(inv.current_value) + 0.005) return setErr(`A retirada passa do valor atual (${fmt(num(inv.current_value))}).`);
    const m = { kind, amount: r2(v), quantity: qty === "" ? null : Number(qty), price: price === "" ? null : Number(price) };
    const next = applyInvestMove(inv, m);
    // lançamento na conta (opcional): aporte/retirada = transferência (não é despesa nem receita); rendimento = receita
    if (accId && ["aporte", "retirada", "rendimento"].includes(kind)) {
      const base = { value: r2(v), date, status: "paid", account_id: accId, invest_id: inv.id, notes: notes.trim() || null };
      const row = kind === "aporte" ? { ...base, desc: `Aporte · ${inv.name}`, type: "out", kind: "transfer", account_to_id: null, cat: null }
        : kind === "retirada" ? { ...base, desc: `Resgate · ${inv.name}`, type: "in", kind: "transfer", account_to_id: null, cat: null }
        : { ...base, desc: `Rendimento · ${inv.name}`, type: "in", kind: "normal", cat: "Rendimentos" };
      const ok = await tx.add(row); if (!ok) return;
    }
    await fin.moves.add({ investment_id: inv.id, date, kind, amount: m.amount, quantity: m.quantity, price: m.price, value_after: next.current_value, notes: notes.trim() || null });
    await fin.investments.update(inv.id, { current_value: next.current_value, invested: next.invested, quantity: next.quantity ?? null, avg_price: next.avg_price ?? null, updated_at: new Date().toISOString(), ...(kind === "valor" || kind === "aporte" || kind === "retirada" ? { value_updated_on: date } : {}) });
    onClose(true);
  };
  return (
    <Modal title={`${inv.name} · registrar`} onClose={() => onClose(false)} onSubmit={save}>
      <Field label="O que aconteceu?"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(MOVE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <div className="finForm2">
        <Field label={label}><input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
        <Field label="Data"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {QTY_CLASSES.includes(inv.asset_class) && ["aporte", "retirada"].includes(kind) && (
        <div className="finForm2"><Field label="Quantidade"><input type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></Field><Field label="Preço unitário"><input type="number" step="any" min="0" value={price} onChange={(e) => setPrice(e.target.value)} /></Field></div>
      )}
      {["aporte", "retirada", "rendimento"].includes(kind) && (
        <Field label={kind === "aporte" ? "Sai de qual conta? (opcional)" : kind === "retirada" ? "Cai em qual conta? (opcional)" : "Caiu em qual conta? (opcional)"}
          hint={kind === "rendimento" ? "Entra como receita (categoria Rendimentos)." : "Entra como transferência: não conta como receita nem despesa."}>
          <select value={accId} onChange={(e) => setAccId(e.target.value)}><option value="">Não lançar nas contas</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </Field>
      )}
      <Field label="Observação"><input value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      {kind === "valor" && <p className="finNote">Use para registrar o valor atual que aparece na sua corretora/banco. O app não busca cotações.</p>}
      {err && <p className="finAlert bad">{err}</p>}
      <button className="primary" type="submit">Registrar</button>
    </Modal>
  );
}

function InvestDetail({ inv, fin, onClose }) {
  const moves = fin.moves.data.filter((m) => m.investment_id === inv.id).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const st = investmentStats(inv, moves);
  const removeMove = async (m) => {
    if (!confirm("Excluir este registro? O valor investido e o valor atual serão recalculados a partir dos registros restantes.")) return;
    await fin.moves.remove(m.id);
    const rest = moves.filter((x) => x.id !== m.id);
    const withVal = rest.filter((x) => x.value_after != null);
    const patch = { invested: r2(rest.filter((x) => x.kind === "aporte").reduce((a, x) => a + num(x.amount), 0)), updated_at: new Date().toISOString() };
    if (withVal.length) patch.current_value = num(withVal[0].value_after);
    await fin.investments.update(inv.id, patch);
  };
  return (
    <Modal title={inv.name} onClose={onClose} wide>
      <div className="finKV">
        <div><em>Valor investido</em><b>{fmt(st.invested)}</b></div><div><em>Valor atual</em><b>{fmt(st.current)}</b></div>
        <div><em>Resultado</em><b className={st.result >= 0 ? "positive" : "negative"}>{fmt(st.result)}{st.pct != null ? ` (${pct1(st.pct)})` : ""}</b></div>
        <div><em>Rendimentos recebidos</em><b>{fmt(st.income)}</b></div><div><em>Retiradas</em><b>{fmt(st.withdrawn)}</b></div><div><em>Taxas e custos</em><b>{fmt(st.fees)}</b></div>
        {inv.quantity != null && <div><em>Quantidade</em><b>{String(inv.quantity).replace(".", ",")}</b></div>}
        {inv.avg_price != null && <div><em>Preço médio</em><b>{fmt(num(inv.avg_price))}</b></div>}
        {inv.rate_label && <div><em>Rentabilidade</em><b>{inv.rate_label}</b></div>}
        {inv.due_date && <div><em>Vencimento</em><b>{formatTxDate(inv.due_date)}</b></div>}
      </div>
      <p className="finNote">Rentabilidade simples = resultado ÷ total aportado (não considera o tempo de cada aporte).</p>
      <h3 className="finSection">Histórico de alterações</h3>
      <div className="finList">
        {moves.map((m) => <div key={m.id}><div className="finGrow"><b>{MOVE_LABEL[m.kind] || m.kind}</b><small>{formatTxDate(m.date)}{m.quantity ? ` · ${m.quantity} un.` : ""}{m.notes ? ` · ${m.notes}` : ""}</small></div>
          <span className={"finAmt " + (m.kind === "retirada" || m.kind === "taxa" ? "negative" : m.kind === "valor" ? "" : "positive")}>{fmt(num(m.amount))}</span>
          <button type="button" className="finIconBtn" title="Excluir registro" onClick={() => removeMove(m)}><Trash2 size={14} /></button></div>)}
        {!moves.length && <p className="emptyHint">Nenhum registro ainda.</p>}
      </div>
    </Modal>
  );
}

export default function Investimentos({ tx, fin }) {
  const hide = fin.hideValues, today = todayISO();
  const manual = fin.investments.data.filter((i) => i.active !== false);
  const imported = useMemo(() => importedInvestments(fin.bank.accounts, fin.bank.details), [fin.bank.accounts, fin.bank.details]);
  const movesBy = useMemo(() => { const m = {}; fin.moves.data.forEach((x) => { (m[x.investment_id] || (m[x.investment_id] = [])).push(x); }); return m; }, [fin.moves.data]);
  const [filter, setFilter] = useState("all");
  const [form, setForm] = useState(null);
  const [move, setMove] = useState(null);
  const [detail, setDetail] = useState(null);

  const rows = useMemo(() => [
    ...manual.map((i) => ({ ...i, stats: investmentStats(i, movesBy[i.id] || []) })),
    ...imported.map((i) => ({ ...i, stats: { invested: i.invested, current: i.current_value, result: i.profit, pct: i.invested > 0 && i.profit != null ? (i.profit / i.invested) * 100 : null, income: 0 } })),
  ], [manual, imported, movesBy]);
  const shown = rows.filter((r) => filter === "all" || r.asset_class === filter).sort((a, b) => num(b.current_value) - num(a.current_value));
  const totalCur = rows.reduce((a, r) => a + num(r.current_value), 0);
  const withInv = rows.filter((r) => r.stats.invested != null);
  const totalInv = withInv.reduce((a, r) => a + num(r.stats.invested), 0);
  const totalRes = rows.reduce((a, r) => a + (r.stats.result != null ? num(r.stats.result) : 0), 0);
  const knownBase = withInv.filter((r) => r.stats.result != null).reduce((a, r) => a + num(r.stats.invested), 0);
  const income = manual.reduce((a, i) => a + (movesBy[i.id] || []).filter((m) => m.kind === "rendimento").reduce((x, m) => x + num(m.amount), 0), 0);
  const alloc = allocationByClass(rows).map((a, i) => ({ ...a, color: FIN_PALETTE[i % FIN_PALETTE.length] }));
  const series = useMemo(() => portfolioSeries(manual, fin.moves.data, 12, today), [manual, fin.moves.data, today]);
  const inc = useMemo(() => incomeByMonth(fin.moves.data, 12, today), [fin.moves.data, today]);
  const usedClasses = Array.from(new Set(rows.map((r) => r.asset_class)));
  const remove = async (i) => { if (confirm(`Excluir "${i.name}" e todo o histórico dele? (As transferências já lançadas nas contas continuam.)`)) await fin.investments.remove(i.id); };

  return (
    <div className="content">
      <div className="stats finStats5">
        <StatCard title="Valor investido" value={fmt(totalInv, hide)} icon={<Wallet />} />
        <StatCard title="Valor atual da carteira" value={fmt(totalCur, hide)} icon={<PiggyBank />} big />
        <StatCard title="Resultado acumulado" value={fmt(totalRes, hide)} icon={<TrendingUp />} tone={totalRes >= 0 ? "pos" : "neg"} sub={knownBase > 0 ? pct1((totalRes / knownBase) * 100) : undefined} />
        <StatCard title="Rendimentos recebidos" value={fmt(income, hide)} icon={<Coins />} sub="dividendos, juros etc." />
        <StatCard title="Ativos" value={String(rows.length)} sub={`${imported.length} importado(s) do banco`} />
      </div>
      <p className="finNote" style={{ marginTop: -4, marginBottom: 14 }}>Todos os valores atuais são os que você informa (ou os importados do banco). O app não busca cotações nem estima rendimentos. <SourceTag source="manual" /> <SourceTag source="estimated" /> <SourceTag source="imported" /></p>
      <div className="finGrid2">
        <div className="panel"><div className="panelTitle"><h2>Distribuição por classe</h2></div>{alloc.length ? <Donut items={alloc} center={compact(totalCur)} /> : <p className="emptyHint">Cadastre investimentos para ver a distribuição.</p>}</div>
        <div className="panel"><div className="panelTitle"><h2>Evolução da carteira</h2><span>12 meses · cadastrados à mão</span></div>
          <LineChart series={[{ name: "Carteira", color: "#4ade80", values: series.map((s) => s.value) }]} labels={series.map((s) => labelYM(s.ym))} area /></div>
      </div>
      <div className="panel"><div className="panelTitle"><h2>Rendimentos recebidos</h2><span>por mês</span></div>
        {inc.some((x) => x.value > 0) ? <BarChart series={[{ name: "Rendimentos", color: "#f0b429", values: inc.map((x) => x.value) }]} labels={inc.map((x) => labelYM(x.ym))} height={160} /> : <p className="emptyHint">Registre “Rendimento recebido” nos investimentos para acompanhar aqui.</p>}</div>
      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panelTitle"><h2>Meus investimentos</h2><button type="button" onClick={() => setForm({})}><Plus size={12} /> Novo</button></div>
        {usedClasses.length > 1 && <Tabs value={filter} onChange={setFilter} tabs={[{ key: "all", label: "Todos" }, ...usedClasses.map((k) => ({ key: k, label: ASSET_CLASSES[k] }))]} />}
        <div className="finList">
          {shown.map((r) => {
            const st = r.stats, res = st.result;
            return (
              <div key={r.id} style={{ alignItems: "flex-start" }}>
                <div className="finGrow">
                  <b>{r.name} <Badge>{ASSET_CLASSES[r.asset_class]}</Badge> <SourceTag source={r.imported ? "imported" : r.data_source} /></b>
                  <small>{r.institution || "—"}{r.rate_label ? ` · ${r.rate_label}` : ""}{r.due_date ? ` · vence ${formatTxDate(r.due_date)}` : ""}{r.quantity != null ? ` · ${r.quantity} un.` : ""}{r.avg_price != null ? ` · PM ${fmt(num(r.avg_price))}` : ""}</small>
                  <small>Investido {st.invested != null ? fmt(num(st.invested), hide) : "—"} · {res != null ? <span className={res >= 0 ? "positive" : "negative"}>{res >= 0 ? "+" : ""}{fmt(num(res), hide)}{st.pct != null ? ` (${pct1(st.pct)})` : ""}</span> : "resultado não informado"}{!r.imported && r.value_updated_on ? ` · valor de ${formatTxDate(r.value_updated_on)}` : ""}</small>
                </div>
                <span className="finAmt">{fmt(num(r.current_value), hide)}</span>
                {!r.imported && <>
                  <button type="button" className="finIconBtn" title="Atualizar valor atual" onClick={() => setMove({ inv: r, preset: "valor" })}><RefreshCw size={15} /></button>
                  <button type="button" className="finIconBtn" title="Registrar aporte, retirada, rendimento ou taxa" onClick={() => setMove({ inv: r })}><Plus size={15} /></button>
                  <button type="button" className="finIconBtn" title="Detalhes e histórico" onClick={() => setDetail(r)}><TrendingUp size={15} /></button>
                  <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ inv: r })}><Pencil size={15} /></button>
                  <button type="button" className="finIconBtn" title="Excluir" onClick={() => remove(r)}><Trash2 size={15} /></button>
                </>}
              </div>
            );
          })}
          {!shown.length && <p className="emptyHint">Nenhum investimento ainda. Cadastre à mão ou conecte o banco em Movimentações para importar.</p>}
        </div>
      </div>
      {form && <InvestFormModal fin={fin} inv={form.inv} onClose={() => setForm(null)} />}
      {move && <MoveModal inv={move.inv} preset={move.preset} fin={fin} tx={tx} onClose={() => setMove(null)} />}
      {detail && <InvestDetail inv={fin.investments.data.find((x) => x.id === detail.id) || detail} fin={fin} onClose={() => setDetail(null)} />}
    </div>
  );
}
