import React, { useState } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { money } from "../lib/format";
import { addMonthsYM, labelYM } from "./calc";

export const FIN_PALETTE = ["#ff6b6b", "#f0b429", "#4ade80", "#60a5fa", "#a06bff", "#f472b6", "#2dd4bf", "#fb923c", "#94a3b8"];
export const toneOf = (pct) => (pct > 100 ? "#ff5c5c" : pct >= 80 ? "#f0b429" : "#3ecf6a");
export const fmt = (n, hide) => (hide ? "R$ ••••" : money(Number(n) || 0));
export const pct1 = (n) => `${(Number(n) || 0).toFixed(1).replace(".", ",")}%`;
export const compact = (n) => {
  const v = Math.abs(n), s = n < 0 ? "-" : "";
  if (v >= 1e9) return s + (v / 1e9).toFixed(1).replace(".", ",") + " bi";
  if (v >= 1e6) return s + (v / 1e6).toFixed(1).replace(".", ",") + " mi";
  if (v >= 1e4) return s + Math.round(v / 1e3) + " mil";
  if (v >= 1e3) return s + (v / 1e3).toFixed(1).replace(".", ",") + " mil";
  return s + Math.round(v);
};

export function Modal({ title, onClose, children, wide, onSubmit }) {
  const Tag = onSubmit ? "form" : "div";
  return (
    <div className="modalBack" onClick={onClose}>
      <Tag className={"modal finModal" + (wide ? " finModalWide" : "")} onClick={(e) => e.stopPropagation()} onSubmit={onSubmit ? (e) => { e.preventDefault(); onSubmit(e); } : undefined}>
        <div className="modalHead"><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Fechar"><X /></button></div>
        {children}
      </Tag>
    </div>
  );
}

export function Field({ label, children, hint }) {
  return <label>{label}{children}{hint && <small className="finHint">{hint}</small>}</label>;
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="modeToggle finTabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={value === t.key} className={value === t.key ? "active" : ""} onClick={() => onChange(t.key)}>{t.label}{t.badge ? <em className="finTabBadge">{t.badge}</em> : null}</button>
      ))}
    </div>
  );
}

export function StatCard({ title, value, icon, tone, big, sub, onClick }) {
  return (
    <div className={"stat finStat" + (big ? " featured" : "") + (onClick ? " finClickable" : "")} onClick={onClick} role={onClick ? "button" : undefined}>
      {icon && <div className="statIcon">{icon}</div>}
      <small>{title}</small>
      <strong className={tone === "pos" ? "positive" : tone === "neg" ? "negative" : ""}>{value}</strong>
      {sub && <small className="finStatSub">{sub}</small>}
    </div>
  );
}

export function MonthNav({ value, onChange }) {
  return (
    <div className="finMonthNav">
      <button type="button" className="ghost" onClick={() => onChange(addMonthsYM(value, -1))} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
      <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
      <button type="button" className="ghost" onClick={() => onChange(addMonthsYM(value, 1))} aria-label="Próximo mês"><ChevronRight size={16} /></button>
    </div>
  );
}

export function Badge({ children, tone }) {
  return <span className={"finBadge" + (tone ? " " + tone : "")}>{children}</span>;
}

export function Bar({ pct, color }) {
  return <div className="progress"><i style={{ width: Math.max(0, Math.min(100, pct)) + "%", background: color }} /></div>;
}

// ---------- gráficos SVG (sem dependências) ----------
function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p;
}

export function LineChart({ series, labels, height = 200, format = compact, area = false }) {
  const W = 640, H = height, L = 52, R = 12, T = 12, B = 26;
  const all = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
  if (!all.length || !labels.length) return <p className="emptyHint">Sem dados para o gráfico.</p>;
  let min = Math.min(0, ...all), max = Math.max(0, ...all);
  if (min === max) max = min + 1;
  const range = max - min;
  const step = niceMax(range / 4) || 1;
  const top = Math.ceil(max / step) * step, bottom = Math.floor(min / step) * step;
  const span = top - bottom || 1;
  const x = (i) => L + (labels.length === 1 ? (W - L - R) / 2 : (i / (labels.length - 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - bottom) / span) * (H - T - B);
  const ticks = []; for (let v = bottom; v <= top + step / 2; v += step) ticks.push(v);
  const every = Math.max(1, Math.ceil(labels.length / 7));
  return (
    <svg className="finChart" viewBox={`0 0 ${W} ${H}`} role="img" preserveAspectRatio="xMidYMid meet">
      {ticks.map((v) => (
        <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 0 ? "finAxis0" : "finGrid"} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="finTick">{format(v)}</text></g>
      ))}
      {labels.map((lb, i) => (i % every === 0 || i === labels.length - 1) ? <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="finTick">{lb}</text> : null)}
      {series.map((s, si) => {
        const pts = s.values.map((v, i) => [x(i), y(v)]);
        const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
        return (
          <g key={si}>
            {area && pts.length > 1 && <path d={`${d} L${pts[pts.length - 1][0].toFixed(1)} ${y(0).toFixed(1)} L${pts[0][0].toFixed(1)} ${y(0).toFixed(1)} Z`} fill={s.color} opacity=".12" />}
            <path d={d} fill="none" stroke={s.color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? "6 5" : undefined} />
            {pts.length <= 40 && pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="3" fill={s.color}><title>{`${labels[i]} · ${s.name || ""} ${format(s.values[i])}`}</title></circle>)}
          </g>
        );
      })}
    </svg>
  );
}

export function BarChart({ series, labels, height = 190, format = compact }) {
  const W = 640, H = height, L = 52, R = 12, T = 12, B = 26;
  const all = series.flatMap((s) => s.values);
  if (!all.length || !labels.length) return <p className="emptyHint">Sem dados para o gráfico.</p>;
  const max = niceMax(Math.max(1, ...all.map(Math.abs)));
  const hasNeg = all.some((v) => v < 0);
  const top = max, bottom = hasNeg ? -max : 0, span = top - bottom;
  const y = (v) => T + (1 - (v - bottom) / span) * (H - T - B);
  const groupW = (W - L - R) / labels.length, barW = Math.min(28, (groupW * 0.8) / series.length);
  const ticks = hasNeg ? [-max, 0, max] : [0, max / 2, max];
  const every = Math.max(1, Math.ceil(labels.length / 9));
  return (
    <svg className="finChart" viewBox={`0 0 ${W} ${H}`} role="img" preserveAspectRatio="xMidYMid meet">
      {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 0 ? "finAxis0" : "finGrid"} /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="finTick">{format(v)}</text></g>)}
      {labels.map((lb, i) => {
        const cx = L + groupW * i + groupW / 2;
        return (
          <g key={i}>
            {series.map((s, si) => {
              const v = s.values[i] || 0, x0 = cx - (barW * series.length) / 2 + si * barW;
              const y0 = y(Math.max(v, 0)), h = Math.max(1, Math.abs(y(v) - y(0)));
              return <rect key={si} x={x0} y={y0} width={barW - 2} height={h} rx="3" fill={s.color}><title>{`${lb} · ${s.name || ""} ${format(v)}`}</title></rect>;
            })}
            {(i % every === 0 || i === labels.length - 1) && <text x={cx} y={H - 8} textAnchor="middle" className="finTick">{lb}</text>}
          </g>
        );
      })}
    </svg>
  );
}

export function Donut({ items, size = 170, center, legend = true }) {
  const total = items.reduce((a, b) => a + Math.max(0, b.value), 0);
  if (!(total > 0)) return <p className="emptyHint">Sem dados para o gráfico.</p>;
  const R = 62, C = 2 * Math.PI * R;
  let acc = 0;
  return (
    <div className="finDonutWrap">
      <svg className="finDonut" viewBox="0 0 160 160" width={size} height={size} role="img">
        <circle cx="80" cy="80" r={R} fill="none" stroke="var(--bg-surface-2)" strokeWidth="22" />
        {items.filter((i) => i.value > 0).map((it, i) => {
          const frac = it.value / total, len = frac * C;
          const el = <circle key={i} cx="80" cy="80" r={R} fill="none" stroke={it.color} strokeWidth="22" strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-acc} transform="rotate(-90 80 80)"><title>{`${it.label}: ${money(it.value)} (${(frac * 100).toFixed(1)}%)`}</title></circle>;
          acc += len; return el;
        })}
        {center && <text x="80" y="84" textAnchor="middle" className="finDonutCenter">{center}</text>}
      </svg>
      {legend && <ul className="finLegend">
        {items.filter((i) => i.value > 0).map((it, i) => <li key={i}><i style={{ background: it.color }} />{it.label}<b>{((it.value / total) * 100).toFixed(1).replace(".", ",")}%</b></li>)}
      </ul>}
    </div>
  );
}

export function Collapsible({ title, children, defaultOpen = false, right }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="panel finCollapsible">
      <button type="button" className="finCollapseHead" onClick={() => setOpen((o) => !o)} aria-expanded={open}><h2>{title}</h2><span>{right}{open ? "▾" : "▸"}</span></button>
      {open && <div className="finCollapseBody">{children}</div>}
    </div>
  );
}

// Aviso padrão das projeções: nunca apresentar como garantia.
export function ProjectionNote() {
  return <p className="finNote">Projeção com taxas hipotéticas informadas por você — não é garantia de rendimento nem recomendação de investimento.</p>;
}
export function SourceTag({ source }) {
  const map = { manual: ["Informado por você", ""], estimated: ["Estimado por você", "warn"], imported: ["Importado do banco", "info"] };
  const [label, tone] = map[source] || map.manual;
  return <Badge tone={tone}>{label}</Badge>;
}
export { labelYM };
