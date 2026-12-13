import React, { useEffect, useMemo, useState } from "react";
import { Plus, Pencil, Trash2, Copy } from "lucide-react";
import { newId } from "../lib/offlineQueue";
import { Modal, Field, StatCard, LineChart, Badge, ProjectionNote, fmt, pct1, compact } from "./ui";
import { useNetWorth } from "./summary";
import { projectScenario, monthsToGoal, requiredContribution, scenarioSurplus, yearlyPoints, HORIZONS, incomeExpense, rowsOfMonth, addMonthsYM, ymOf, todayISO, num, r2 } from "./calc";
import "./finance.css";

const COLORS = ["#60a5fa", "#4ade80", "#f0b429", "#a06bff", "#f472b6"];
const yearsTxt = (m) => (m == null ? "não alcança em 100 anos" : m === 0 ? "já alcançada" : `${Math.floor(m / 12)} ano(s) e ${m % 12} mês(es)`);

function ScenarioForm({ fin, tx, scenario, nw, onClose }) {
  const s = scenario || {};
  const [f, setF] = useState({
    name: s.name || "", initial_wealth: s.initial_wealth != null ? String(s.initial_wealth) : "", monthly_income: s.monthly_income != null ? String(s.monthly_income) : "",
    monthly_expense: s.monthly_expense != null ? String(s.monthly_expense) : "", monthly_contribution: s.monthly_contribution != null ? String(s.monthly_contribution) : "",
    annual_return: s.annual_return != null ? String(s.annual_return) : "", inflation: s.inflation != null ? String(s.inflation) : "",
    goal_amount: s.goal_amount != null ? String(s.goal_amount) : "", goal_years: s.goal_years != null ? String(s.goal_years) : "", index_contribution: !!s.index_contribution, notes: s.notes || "",
  });
  const [err, setErr] = useState("");
  const set = (k, v) => setF((o) => ({ ...o, [k]: v }));
  const goals = fin.goals?.data || [];
  // Sugestão com dados REAIS do app: patrimônio atual e média dos últimos 3 meses fechados (só do que já está carregado).
  const fillReal = () => {
    const cur = ymOf(todayISO());
    const ms = [1, 2, 3].map((k) => addMonthsYM(cur, -k));
    const sums = ms.map((m) => incomeExpense(rowsOfMonth(tx.data, m)));
    const used = sums.filter((x) => x.income > 0 || x.expense > 0);
    setF((o) => ({ ...o, initial_wealth: String(r2(nw.net)), ...(used.length ? { monthly_income: String(r2(used.reduce((a, x) => a + x.income, 0) / used.length)), monthly_expense: String(r2(used.reduce((a, x) => a + x.expense, 0) / used.length)) } : {}) }));
  };
  const save = async () => {
    if (!f.name.trim()) return setErr("Dê um nome ao cenário.");
    const n = (v) => (v === "" ? 0 : Number(v));
    if (["initial_wealth", "monthly_income", "monthly_expense", "monthly_contribution", "annual_return", "inflation"].some((k) => !Number.isFinite(n(f[k])))) return setErr("Confira os números.");
    if (n(f.monthly_contribution) < 0 || n(f.monthly_income) < 0 || n(f.monthly_expense) < 0) return setErr("Valores mensais não podem ser negativos.");
    if (n(f.annual_return) <= -100 || n(f.inflation) <= -100) return setErr("Taxa inválida.");
    const row = {
      name: f.name.trim(), initial_wealth: n(f.initial_wealth), monthly_income: n(f.monthly_income), monthly_expense: n(f.monthly_expense), monthly_contribution: n(f.monthly_contribution),
      annual_return: n(f.annual_return), inflation: n(f.inflation), goal_amount: f.goal_amount === "" ? null : Number(f.goal_amount), goal_years: f.goal_years === "" ? null : Number(f.goal_years),
      index_contribution: f.index_contribution, notes: f.notes.trim() || null,
    };
    const res = scenario ? await fin.scenarios.update(scenario.id, row) : await fin.scenarios.add({ id: newId(), ...row });
    if (res === null) return;
    onClose(true);
  };
  const num2 = (label, k, hint, step = "0.01") => <Field label={label} hint={hint}><input type="number" step={step} value={f[k]} onChange={(e) => set(k, e.target.value)} /></Field>;
  return (
    <Modal title={scenario ? "Editar cenário" : "Novo cenário"} onClose={() => onClose(false)} wide onSubmit={save}>
      <div className="finForm">
        <Field label="Nome do cenário"><input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Conservador" autoFocus /></Field>
        <button type="button" className="ghost" onClick={fillReal}>Preencher patrimônio e médias com meus dados reais</button>
        <div className="finForm2">
          {num2("Patrimônio inicial", "initial_wealth")}{num2("Aporte mensal", "monthly_contribution")}
          {num2("Renda mensal", "monthly_income")}{num2("Despesas mensais", "monthly_expense")}
          {num2("Rendimento hipotético (% ao ano)", "annual_return", "Uma hipótese sua, não uma promessa.")}{num2("Inflação estimada (% ao ano)", "inflation")}
          {num2("Objetivo (valor)", "goal_amount")}{num2("Prazo desejado (anos)", "goal_years", undefined, "0.5")}
        </div>
        {goals.length > 0 && <Field label="Usar uma meta existente como objetivo"><select value="" onChange={(e) => { const g = goals.find((x) => String(x.id) === e.target.value); if (g) set("goal_amount", String(g.target)); }}><option value="">—</option>{goals.map((g) => <option key={g.id} value={g.id}>{g.name} · {fmt(num(g.target))}</option>)}</select></Field>}
        <label className="notifToggleRow"><span>Corrigir o aporte pela inflação a cada ano</span><input type="checkbox" checked={f.index_contribution} onChange={(e) => set("index_contribution", e.target.checked)} /></label>
        <Field label="Observações"><textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
        <ProjectionNote />
        {err && <p className="finAlert bad">{err}</p>}
        <button className="primary" type="submit">Salvar</button>
      </div>
    </Modal>
  );
}

export default function Planejamento({ tx, fin }) {
  const hide = fin.hideValues;
  const nw = useNetWorth(fin);
  const list = fin.scenarios.data;
  const [sel, setSel] = useState(null);
  const [cmp, setCmp] = useState([]);
  const [years, setYears] = useState(20);
  const [form, setForm] = useState(null);
  useEffect(() => { [1, 2, 3].forEach((k) => tx.loadMonth(addMonthsYM(ymOf(todayISO()), -k))); /* eslint-disable-next-line */ }, []);
  useEffect(() => { if (!sel && list.length) setSel(list[0].id); if (sel && list.length && !list.some((s) => s.id === sel)) setSel(list[0].id); }, [list, sel]);
  const cur = list.find((s) => s.id === sel);
  const proj = useMemo(() => (cur ? projectScenario(cur) : null), [cur]);
  const chosen = useMemo(() => (cmp.length ? list.filter((s) => cmp.includes(s.id)) : []), [cmp, list]);
  const toggleCmp = (id) => setCmp((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-4)));
  const duplicate = async (s) => { const { id, created_at, user_id, ...rest } = s; await fin.scenarios.add({ id: newId(), ...rest, name: s.name + " (cópia)" }); };

  const goal = cur ? num(cur.goal_amount) : 0;
  const mNom = cur && goal > 0 ? monthsToGoal(cur, goal) : null, mReal = cur && goal > 0 ? monthsToGoal(cur, goal, { real: true }) : null;
  const need = cur && goal > 0 && num(cur.goal_years) > 0 ? requiredContribution({ goal, years: num(cur.goal_years), initial: cur.initial_wealth, annualReturn: cur.annual_return }) : null;
  const surplus = cur ? scenarioSurplus(cur) : 0;
  const pts = proj ? yearlyPoints(proj.growth, years) : [];

  return (
    <div className="content">
      <div className="panel">
        <div className="panelTitle"><h2>Cenários</h2><button type="button" onClick={() => setForm({})}><Plus size={12} /> Novo cenário</button></div>
        <ProjectionNote />
        <div className="finChips" style={{ marginTop: 12 }}>
          {list.map((s) => <button key={s.id} type="button" className={"finChip" + (s.id === sel ? " active" : "")} style={s.id === sel ? { borderColor: "var(--accent)", color: "var(--accent)" } : undefined} onClick={() => setSel(s.id)}>{s.name}</button>)}
          {!list.length && <p className="emptyHint" style={{ margin: 0 }}>Crie um cenário com seu patrimônio, aportes e uma taxa hipotética para ver a projeção. Há um botão para preencher com seus dados reais.</p>}
        </div>
      </div>
      {cur && proj && (<>
        <div className="finRow" style={{ margin: "14px 0" }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{cur.name}</h2><Badge>{pct1(cur.annual_return)} a.a. hipotético</Badge><Badge>inflação {pct1(cur.inflation)}</Badge><span className="finSpace" />
          <button type="button" className="finIconBtn" title="Duplicar cenário" onClick={() => duplicate(cur)}><Copy size={15} /></button>
          <button type="button" className="finIconBtn" title="Editar cenário" onClick={() => setForm({ scenario: cur })}><Pencil size={15} /></button>
          <button type="button" className="finIconBtn" title="Excluir cenário" onClick={() => confirm(`Excluir o cenário "${cur.name}"?`) && fin.scenarios.remove(cur.id)}><Trash2 size={15} /></button>
        </div>
        {surplus < 0 && <div className="finAlert bad">Neste cenário as despesas mais o aporte superam a renda em {fmt(-surplus)} por mês — o plano não fecha com essa renda.</div>}
        {surplus >= 0 && num(cur.monthly_income) > 0 && <p className="finNote" style={{ marginTop: 0 }}>Sobra mensal após despesas e aporte: {fmt(surplus, hide)}.</p>}
        <div className="stats finStats5">
          {proj.table.map((r) => <StatCard key={r.years} title={`Em ${r.years} ano${r.years > 1 ? "s" : ""}`} value={fmt(r.nominal, hide)} sub={`hoje: ${fmt(r.real, hide)} (real)`} big={r.years === 10} />)}
        </div>
        <div className="panel">
          <div className="panelTitle"><h2>Evolução projetada</h2><span>{HORIZONS.map((y) => <button key={y} type="button" className={"finChip"} style={y === years ? { borderColor: "var(--accent)", color: "var(--accent)", marginLeft: 4 } : { marginLeft: 4 }} onClick={() => setYears(y)}>{y}a</button>)}</span></div>
          <LineChart labels={pts.map((p) => String(p.year))} series={[{ name: "Patrimônio projetado", color: "#4ade80", values: pts.map((p) => p.nominal) }, { name: "Em valores de hoje", color: "#60a5fa", values: pts.map((p) => p.real), dashed: true }, { name: "Total aportado", color: "#94a3b8", values: pts.map((p) => p.contributed), dashed: true }]} format={compact} />
          <p className="finNote">Verde: valor nominal projetado · azul: descontada a inflação estimada · cinza: soma do que você coloca. Eixo em anos.</p>
        </div>
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panelTitle"><h2>Quanto vira em cada prazo</h2></div>
          <div className="finScroll"><table className="finTable"><thead><tr><th>Prazo</th><th>Projetado</th><th>Em valores de hoje</th><th>Aportado</th><th>Rendimento projetado</th></tr></thead>
            <tbody>{proj.table.map((r) => <tr key={r.years}><td>{r.years} ano{r.years > 1 ? "s" : ""}</td><td>{fmt(r.nominal, hide)}</td><td>{fmt(r.real, hide)}</td><td>{fmt(r.contributed, hide)}</td><td>{fmt(r.gain, hide)}</td></tr>)}</tbody></table></div>
        </div>
        {goal > 0 && (
          <div className="panel" style={{ marginTop: 16 }}>
            <div className="panelTitle"><h2>Objetivo: {fmt(goal, hide)}</h2></div>
            <div className="finKV">
              <div><em>Alcança (valor nominal)</em><b>{yearsTxt(mNom)}</b></div><div><em>Alcança (em valores de hoje)</em><b>{yearsTxt(mReal)}</b></div>
              {need != null && <div><em>Aporte necessário em {cur.goal_years} ano(s)</em><b>{need === 0 ? "nenhum (já chega)" : fmt(need, hide)}</b></div>}
              {need != null && num(cur.monthly_contribution) < need && <div className="bad"><em>Faltaria por mês</em><b>{fmt(need - num(cur.monthly_contribution), hide)}</b></div>}
            </div>
            <p className="finNote">Cálculo com a taxa hipotética do cenário; rendimentos reais variam e podem ser menores.</p>
          </div>
        )}
      </>)}
      {list.length > 1 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <div className="panelTitle"><h2>Comparar cenários</h2><span>até 4</span></div>
          <div className="finChips">{list.map((s) => <label key={s.id} className="finChip" style={{ cursor: "pointer" }}><input type="checkbox" checked={cmp.includes(s.id)} onChange={() => toggleCmp(s.id)} style={{ width: "auto", marginRight: 6 }} />{s.name}</label>)}</div>
          {chosen.length > 1 && (() => {
            const ps = chosen.map((s) => ({ s, p: projectScenario(s) }));
            return (<>
              <LineChart labels={yearlyPoints(ps[0].p.growth, years).map((p) => String(p.year))} series={ps.map(({ s, p }, i) => ({ name: s.name, color: COLORS[i % COLORS.length], values: yearlyPoints(p.growth, years).map((x) => x.nominal) }))} format={compact} />
              <div className="finScroll"><table className="finTable"><thead><tr><th>Prazo</th>{ps.map(({ s }) => <th key={s.id}>{s.name}</th>)}</tr></thead>
                <tbody>{HORIZONS.map((y, k) => <tr key={y}><td>{y} ano{y > 1 ? "s" : ""}</td>{ps.map(({ s, p }) => <td key={s.id}>{fmt(p.table[k].nominal, hide)}</td>)}</tr>)}</tbody></table></div>
              <p className="finNote">Valores nominais projetados. Diferenças vêm de aportes, taxas e patrimônio inicial de cada cenário.</p>
            </>);
          })()}
        </div>
      )}
      {form && <ScenarioForm fin={fin} tx={tx} scenario={form.scenario} nw={nw} onClose={() => setForm(null)} />}
    </div>
  );
}
