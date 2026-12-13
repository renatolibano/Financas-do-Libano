import React, { useEffect, useMemo, useState } from "react";
import { PiggyBank, TrendingDown, WalletCards, Plus, Trash2, Pencil, AlertTriangle } from "lucide-react";
import { Modal, Field, StatCard, Tabs, MonthNav, BarChart, Bar, fmt, pct1, compact } from "./ui";
import { expenseByCategory, budgetRows, categoryChanges, rowsOfMonth, addMonthsYM, labelYM, ymOf, todayISO, num, r2 } from "./calc";
import "./finance.css";

const TONE = { ok: "#3ecf6a", warn: "#f0b429", over: "#ff5c5c" };

export default function FinBudget({ tx, fin }) {
  const hide = fin.hideValues;
  const [ym, setYm] = useState(fin.month || ymOf(todayISO()));
  const [tab, setTab] = useState("mes");
  const [cat, setCat] = useState(""); const [limit, setLimit] = useState("");
  const [edit, setEdit] = useState(null);
  const months = useMemo(() => Array.from({ length: 6 }, (_, i) => addMonthsYM(ym, -(5 - i))), [ym]);
  // Carrega só o necessário: o mês + o anterior; na aba de comparação, os 6 meses.
  useEffect(() => {
    const need = tab === "comparar" ? months : [ym, addMonthsYM(ym, -1)];
    need.forEach((m) => tx.loadMonth(m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ym, tab]);

  const spentOf = (m) => expenseByCategory(rowsOfMonth(tx.data, m));
  const cur = useMemo(() => spentOf(ym), [tx.data, ym]);
  const prev = useMemo(() => spentOf(addMonthsYM(ym, -1)), [tx.data, ym]);
  const rows = useMemo(() => budgetRows(fin.budgets.data, cur, prev), [fin.budgets.data, cur, prev]);
  const totalLimit = rows.reduce((a, r) => a + r.limit, 0), totalSpent = rows.reduce((a, r) => a + r.spent, 0);
  const outside = Object.entries(cur).filter(([c]) => !fin.budgets.data.some((b) => b.cat === c)).sort((a, b) => b[1] - a[1]);
  const alerts = rows.filter((r) => r.tone !== "ok");
  const changes = useMemo(() => categoryChanges(cur, prev), [cur, prev]);
  const matrix = useMemo(() => months.map((m) => ({ m, map: spentOf(m) })), [tx.data, months]);
  const allCats = useMemo(() => Array.from(new Set(matrix.flatMap((x) => Object.keys(x.map)))).sort((a, b) => (matrix[5].map[b] || 0) - (matrix[5].map[a] || 0)), [matrix]);

  const addLimit = async () => {
    if (!cat.trim() || !(Number(limit) > 0)) return;
    if (fin.budgets.data.some((b) => b.cat.toLowerCase() === cat.trim().toLowerCase())) return alert("Já existe limite para essa categoria. Edite o existente.");
    await fin.budgets.add({ cat: cat.trim(), limit_value: Number(limit) }); setCat(""); setLimit("");
  };
  const saveEdit = async () => {
    if (!(Number(edit.value) > 0)) return alert("Informe um limite maior que zero.");
    await fin.budgets.update(edit.id, { limit_value: Number(edit.value) }); setEdit(null);
  };
  const catSuggestions = Object.keys(cur).filter((c) => !fin.budgets.data.some((b) => b.cat === c));

  return (
    <div className="content">
      <div className="finRow" style={{ marginBottom: 14 }}>
        <MonthNav value={ym} onChange={setYm} /><span className="finSpace" />
        <Tabs value={tab} onChange={setTab} tabs={[{ key: "mes", label: "Planejado × real" }, { key: "comparar", label: "Comparar meses" }]} />
      </div>
      {tab === "mes" && (<>
        {fin.budgets.data.length > 0 && <div className="stats">
          <StatCard title="Limite total" value={fmt(totalLimit, hide)} icon={<PiggyBank />} />
          <StatCard title="Gasto nas categorias" value={fmt(totalSpent, hide)} icon={<TrendingDown />} tone="neg" />
          <StatCard title={totalLimit - totalSpent >= 0 ? "Ainda disponível" : "Estourado"} value={fmt(Math.abs(totalLimit - totalSpent), hide)} icon={<WalletCards />} big tone={totalLimit - totalSpent >= 0 ? "pos" : "neg"} />
        </div>}
        {alerts.length > 0 && (
          <div className={"finAlert" + (alerts.some((a) => a.tone === "over") ? " bad" : "")}><AlertTriangle size={14} style={{ verticalAlign: "-2px" }} />{" "}
            {alerts.filter((a) => a.tone === "over").map((a) => `${a.cat} estourou ${fmt(-a.remaining)}`).concat(alerts.filter((a) => a.tone === "warn").map((a) => `${a.cat} está em ${Math.round(a.pct)}% do limite`)).join(" · ")}
          </div>
        )}
        <div className="panel"><div className="panelTitle"><h2>Limites mensais</h2><span>{labelYM(ym, true)}</span></div>
          <div className="inlineAdd">
            <input value={cat} onChange={(e) => setCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addLimit()} list="budgetCatList2" placeholder="Categoria (ex.: Alimentação)" />
            <datalist id="budgetCatList2">{catSuggestions.map((c) => <option key={c} value={c} />)}</datalist>
            <input value={limit} onChange={(e) => setLimit(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addLimit()} type="number" step="0.01" min="0" placeholder="Limite mensal" />
            <button type="button" onClick={addLimit} aria-label="Adicionar limite"><Plus /></button>
          </div>
          <p className="finNote">O limite vale para todos os meses; ao trocar o mês acima você vê quanto gastou naquele mês contra o limite atual.</p>
        </div>
        <div className="budgetGrid">
          {rows.map((r) => (
            <div className="budgetCard" key={r.id}>
              <div className="panelTitle"><h3>{r.cat}</h3><span>
                <button type="button" onClick={() => setEdit({ id: r.id, cat: r.cat, value: String(r.limit) })} aria-label="Editar limite"><Pencil size={14} /></button>
                <button type="button" onClick={() => confirm(`Remover o limite de "${r.cat}"?`) && fin.budgets.remove(r.id)} aria-label="Remover limite"><Trash2 size={14} /></button></span></div>
              <b>{fmt(r.spent, hide)} <small>/ {fmt(r.limit, hide)}</small></b>
              <Bar pct={r.pct} color={TONE[r.tone]} />
              <p><span style={{ color: TONE[r.tone], fontWeight: 700 }}>{Math.round(r.pct)}%</span> · {r.pct > 100 ? `Você ultrapassou ${fmt(-r.remaining, hide)}.` : `Restam ${fmt(Math.max(0, r.remaining), hide)}.`}
                {r.prev > 0 || r.spent > 0 ? <small style={{ display: "block", color: "var(--text-3)" }}>Mês anterior {fmt(r.prev, hide)}{r.deltaPct != null ? ` (${r.delta >= 0 ? "+" : ""}${pct1(r.deltaPct)})` : ""}</small> : null}</p>
            </div>
          ))}
          {!rows.length && <p className="emptyHint">Cadastre limites por categoria para acompanhar seus gastos.</p>}
        </div>
        {outside.length > 0 && (
          <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>Gastos sem limite definido</h2></div>
            <div className="finList">{outside.slice(0, 8).map(([c, v]) => <div key={c}><div className="finGrow"><b>{c}</b></div><span className="finAmt">{fmt(v, hide)}</span><button type="button" className="ghost" onClick={() => { setCat(c); setLimit(String(Math.ceil(v))); window.scrollTo?.({ top: 0, behavior: "smooth" }); }}>Definir limite</button></div>)}</div></div>
        )}
      </>)}
      {tab === "comparar" && (<>
        <div className="panel"><div className="panelTitle"><h2>Gasto total por mês</h2><span>{labelYM(months[0])} a {labelYM(months[5])}</span></div>
          <BarChart labels={months.map((m) => labelYM(m))} series={[{ name: "Despesas", color: "#ff6b6b", values: matrix.map((x) => r2(Object.values(x.map).reduce((a, b) => a + b, 0))) }]} height={170} format={compact} /></div>
        {(changes.up.length > 0 || changes.down.length > 0) && (
          <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>O que mudou vs. {labelYM(addMonthsYM(ym, -1))}</h2></div>
            <div className="finList">
              {changes.up.slice(0, 6).map((c) => <div key={"u" + c.cat}><div className="finGrow"><b>{c.cat}</b><small>{c.isNew ? "categoria nova neste mês" : `${fmt(c.prev, hide)} → ${fmt(c.cur, hide)}`}</small></div><span className="finAmt negative">▲ {fmt(c.delta, hide)}{c.pct != null ? ` (${pct1(c.pct)})` : ""}</span></div>)}
              {changes.down.slice(0, 4).map((c) => <div key={"d" + c.cat}><div className="finGrow"><b>{c.cat}</b><small>{fmt(c.prev, hide)} → {fmt(c.cur, hide)}</small></div><span className="finAmt positive">▼ {fmt(-c.delta, hide)} ({pct1(c.pct)})</span></div>)}
            </div></div>
        )}
        <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>Categorias mês a mês</h2></div>
          <div className="finScroll"><table className="finTable"><thead><tr><th>Categoria</th>{months.map((m) => <th key={m}>{labelYM(m)}</th>)}</tr></thead>
            <tbody>{allCats.map((c) => <tr key={c}><td>{c}</td>{matrix.map((x) => <td key={x.m}>{x.map[c] ? fmt(x.map[c], hide) : "—"}</td>)}</tr>)}</tbody></table></div>
          {!allCats.length && <p className="emptyHint">Sem despesas nesses meses.</p>}</div>
      </>)}
      {edit && (
        <Modal title={`Limite de ${edit.cat}`} onClose={() => setEdit(null)} onSubmit={saveEdit}>
          <Field label="Limite mensal"><input type="number" step="0.01" min="0" value={edit.value} onChange={(e) => setEdit({ ...edit, value: e.target.value })} autoFocus /></Field>
          <button className="primary" type="submit">Salvar</button>
        </Modal>
      )}
    </div>
  );
}
export { num };
