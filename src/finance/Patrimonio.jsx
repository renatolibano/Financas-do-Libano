import React, { useEffect, useMemo, useRef, useState } from "react";
import { Scale, TrendingUp, TrendingDown, Plus, Pencil, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { Modal, Field, StatCard, Donut, LineChart, Badge, fmt, pct1, FIN_PALETTE } from "./ui";
import { useNetWorth } from "./summary";
import Poupanca from "./Poupanca";
import { ASSET_KINDS, LIABILITY_KINDS, needsSnapshot, netWorthSeries, todayISO, ymOf, labelYM, num, r2, monthEnd } from "./calc";
import "./finance.css";

function ItemModal({ group, entity, item, onClose }) {
  const isAsset = group === "assets";
  const kinds = isAsset ? ASSET_KINDS : LIABILITY_KINDS;
  const [name, setName] = useState(item?.name || "");
  const [kind, setKind] = useState(item?.kind || (isAsset ? "imovel" : "financiamento"));
  const [value, setValue] = useState(item ? String(item.value) : "");
  const [notes, setNotes] = useState(item?.notes || "");
  const [err, setErr] = useState("");
  const save = async () => {
    if (!name.trim()) return setErr("Dê um nome.");
    if (!(Number(value) >= 0) || value === "") return setErr("Informe o valor.");
    const row = { name: name.trim(), kind, value: Number(value), notes: notes.trim() || null, updated_at: new Date().toISOString() };
    const res = item ? await entity.update(item.id, row) : await entity.add(row);
    if (res === null) return;
    onClose(true);
  };
  return (
    <Modal title={item ? "Editar" : isAsset ? "Novo bem ou ativo" : "Nova obrigação"} onClose={() => onClose(false)} onSubmit={save}>
      <div className="finForm">
        <Field label="Nome"><input value={name} onChange={(e) => setName(e.target.value)} placeholder={isAsset ? "Ex.: Apartamento" : "Ex.: Financiamento do carro"} autoFocus /></Field>
        <Field label="Tipo"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(kinds).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label={isAsset ? "Valor atual estimado" : "Valor devido"}><input type="number" step="0.01" min="0" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
        <Field label="Observações"><textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
        {isAsset && kind === "investimento" && <p className="finNote">Use só para investimentos que NÃO estão cadastrados em Investimentos (esses já entram sozinhos).</p>}
        {!isAsset && <p className="finNote">Dívidas cadastradas em Dívidas e faturas dos cartões já entram sozinhas — não repita aqui.</p>}
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

function BackfillModal({ onSave, onClose }) {
  const [month, setMonth] = useState("");
  const [assets, setAssets] = useState("");
  const [liab, setLiab] = useState("");
  const save = async () => {
    if (!/^\d{4}-\d{2}$/.test(month)) return alert("Escolha o mês.");
    if (assets === "" || liab === "") return alert("Informe ativos e passivos daquele mês.");
    await onSave({ month, assets: r2(Number(assets)), liabilities: r2(Number(liab)), net: r2(Number(assets) - Number(liab)), breakdown: { manual: true } });
    onClose();
  };
  return (
    <Modal title="Registrar um mês anterior" onClose={onClose} onSubmit={save}>
      <Field label="Mês"><input type="month" value={month} max={ymOf(todayISO())} onChange={(e) => setMonth(e.target.value)} /></Field>
      <Field label="Total de ativos naquele mês"><input type="number" step="0.01" value={assets} onChange={(e) => setAssets(e.target.value)} /></Field>
      <Field label="Total de passivos naquele mês"><input type="number" step="0.01" value={liab} onChange={(e) => setLiab(e.target.value)} /></Field>
      <p className="finNote">Para completar o histórico com valores que você já conhece. O mês atual é calculado automaticamente.</p>
      <button className="primary" type="submit">Salvar</button>
    </Modal>
  );
}

export default function Patrimonio({ session, fin, tx }) {
  const hide = fin.hideValues, today = todayISO(), curMonth = ymOf(today);
  const nw = useNetWorth(fin);
  const snaps = fin.snapshots;
  const [form, setForm] = useState(null);
  const [backfill, setBackfill] = useState(false);

  // Grava (ou atualiza) a fotografia do mês atual — uma única escrita por valor diferente, sem alerta de erro.
  const lastSaved = useRef("");
  const saveSnapshot = async (row) => {
    if (snaps.cloud && session?.user?.id) {
      const { error } = await supabase.from("net_worth_snapshots").upsert({ ...row, user_id: session.user.id }, { onConflict: "user_id,month" });
      if (error) { console.error("snapshot:", error); return false; }
      await snaps.refresh();
      return true;
    }
    const ex = snaps.data.find((s) => s.month === row.month);
    if (ex) await snaps.update(ex.id, row); else await snaps.add(row);
    return true;
  };
  useEffect(() => {
    if (snaps.loading) return;
    const ex = snaps.data.find((s) => s.month === curMonth);
    const sig = `${curMonth}:${nw.assets}:${nw.liabilities}`;
    if (!needsSnapshot(ex, nw) || lastSaved.current === sig) return;
    lastSaved.current = sig;
    saveSnapshot({ month: curMonth, assets: nw.assets, liabilities: nw.liabilities, net: nw.net, breakdown: { items: nw.items } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snaps.loading, snaps.data, nw.assets, nw.liabilities]);

  const series = useMemo(() => netWorthSeries(snaps.data, nw, today), [snaps.data, nw, today]);
  const prev = series.length > 1 ? series[series.length - 2] : null;
  const delta = prev ? r2(nw.net - prev.net) : null;
  const assetsItems = nw.items.filter((i) => i.group === "assets"), liabItems = nw.items.filter((i) => i.group === "liabilities");
  const removeItem = async (entity, x) => { if (confirm(`Excluir "${x.name}"?`)) await entity.remove(x.id); };

  return (
    <div className="content">
      <div className="stats finStats3">
        <StatCard title="Ativos" value={fmt(nw.assets, hide)} icon={<TrendingUp />} tone="pos" />
        <StatCard title="Passivos" value={fmt(nw.liabilities, hide)} icon={<TrendingDown />} tone="neg" />
        <StatCard title="Patrimônio líquido" value={fmt(nw.net, hide)} icon={<Scale />} big tone={nw.net >= 0 ? "pos" : "neg"} sub={delta != null ? `${delta >= 0 ? "▲" : "▼"} ${fmt(Math.abs(delta), hide)} vs. ${labelYM(prev.month)}` : "Patrimônio líquido = ativos − passivos"} />
      </div>
      <Poupanca fin={fin} tx={tx} />
      <div className="panel">
        <div className="panelTitle"><h2>Evolução do patrimônio</h2><button type="button" onClick={() => setBackfill(true)}>+ Mês anterior</button></div>
        {series.length > 1
          ? <LineChart labels={series.map((s) => labelYM(s.month))} series={[{ name: "Patrimônio líquido", color: "#4ade80", values: series.map((s) => s.net) }, { name: "Ativos", color: "#60a5fa", values: series.map((s) => s.assets), dashed: true }, { name: "Passivos", color: "#ff6b6b", values: series.map((s) => s.liabilities), dashed: true }]} />
          : <p className="emptyHint">O histórico começa agora: o app guarda uma fotografia do patrimônio por mês. Volte nos próximos meses para ver a evolução (ou use “+ Mês anterior” para completar o passado).</p>}
        <p className="finNote">Cada mês guarda o valor mais recente calculado neste mês — a linha do mês atual muda conforme seus dados.</p>
      </div>
      <div className="finGrid2" style={{ marginTop: 16 }}>
        <div className="panel"><div className="panelTitle"><h2>Ativos</h2><button type="button" onClick={() => setForm({ group: "assets" })}><Plus size={12} /> Bem / ativo</button></div>
          {assetsItems.length > 0 && <Donut items={assetsItems.filter((i) => i.value > 0).map((i, k) => ({ label: i.label, value: i.value, color: FIN_PALETTE[k % FIN_PALETTE.length] }))} center={fmt(nw.assets, hide).replace("R$ ", "")} />}
          <div className="finList" style={{ marginTop: 10 }}>
            {assetsItems.map((i) => <div key={i.key}><div className="finGrow"><b>{i.label}</b>{(i.key === "contas" || i.key === "poupanca" || i.key === "investimentos") && <small>calculado automaticamente</small>}</div><span className="finAmt">{fmt(i.value, hide)}</span></div>)}
          </div>
          <h3 className="finSection">Bens cadastrados</h3>
          <div className="finList">
            {fin.assets.data.map((a) => <div key={a.id}><div className="finGrow"><b>{a.name}</b><small>{ASSET_KINDS[a.kind]}{a.notes ? ` · ${a.notes}` : ""}</small></div><span className="finAmt">{fmt(num(a.value), hide)}</span>
              <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ group: "assets", item: a })}><Pencil size={14} /></button>
              <button type="button" className="finIconBtn" title="Excluir" onClick={() => removeItem(fin.assets, a)}><Trash2 size={14} /></button></div>)}
            {!fin.assets.data.length && <p className="emptyHint">Imóveis, veículos, reservas e outros bens que não estão numa conta.</p>}
          </div>
        </div>
        <div className="panel"><div className="panelTitle"><h2>Passivos</h2><button type="button" onClick={() => setForm({ group: "liabilities" })}><Plus size={12} /> Obrigação</button></div>
          <div className="finList">
            {liabItems.map((i) => <div key={i.key}><div className="finGrow"><b>{i.label}</b>{(i.key === "dividas" || i.key === "cartoes") && <small>calculado automaticamente</small>}</div><span className="finAmt negative">{fmt(i.value, hide)}</span></div>)}
            {!liabItems.length && <p className="emptyHint">Nenhum passivo. 🎉</p>}
          </div>
          <h3 className="finSection">Obrigações cadastradas</h3>
          <div className="finList">
            {fin.liabilities.data.map((a) => <div key={a.id}><div className="finGrow"><b>{a.name}</b><small>{LIABILITY_KINDS[a.kind]}{a.notes ? ` · ${a.notes}` : ""}</small></div><span className="finAmt">{fmt(num(a.value), hide)}</span>
              <button type="button" className="finIconBtn" title="Editar" onClick={() => setForm({ group: "liabilities", item: a })}><Pencil size={14} /></button>
              <button type="button" className="finIconBtn" title="Excluir" onClick={() => removeItem(fin.liabilities, a)}><Trash2 size={14} /></button></div>)}
            {!fin.liabilities.data.length && <p className="emptyHint">Financiamentos e outras obrigações que não estão em Dívidas.</p>}
          </div>
        </div>
      </div>
      {snaps.data.length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}><div className="panelTitle"><h2>Histórico mensal</h2></div>
          <div className="finScroll"><table className="finTable"><thead><tr><th>Mês</th><th>Ativos</th><th>Passivos</th><th>Patrimônio líquido</th></tr></thead>
            <tbody>{series.slice().reverse().map((s) => <tr key={s.month}><td>{labelYM(s.month, true)}</td><td>{fmt(s.assets, hide)}</td><td>{fmt(s.liabilities, hide)}</td><td className={s.net >= 0 ? "positive" : "negative"}>{fmt(s.net, hide)}</td></tr>)}</tbody></table></div></div>
      )}
      {form && <ItemModal group={form.group} entity={form.group === "assets" ? fin.assets : fin.liabilities} item={form.item} onClose={() => setForm(null)} />}
      {backfill && <BackfillModal onSave={saveSnapshot} onClose={() => setBackfill(false)} />}
    </div>
  );
}
export { Badge, pct1, monthEnd };
