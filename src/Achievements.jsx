import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Trophy, Plus, X, Check, Pencil, Trash2, ChevronLeft, ChevronRight, Camera, ImagePlus, Search,
  Shuffle, CalendarDays, Sparkles, Star, Share2,
} from "lucide-react";
import { cloudConfigured } from "./lib/supabaseClient";
import { isNative, saveBlobNative } from "./lib/native";
import { useCachedImageUrl } from "./lib/imageCache";
import {
  photoToBlob, photoToDataUrl, uploadAchievementPhoto, deleteAchievementPhotos, isStoredAchievementImage,
} from "./lib/achievementImages";

// ---------- Medalhas ----------

const TIERS = {
  ouro: {
    label: "Ouro", full: "Medalha de Ouro", hint: "Um marco da sua vida", pts: 3, rank: 3,
    c1: "#fff1a8", c2: "#f5b82e", c3: "#b87a0c", ribbon1: "#e5484d", ribbon2: "#a82a30", tint: "rgba(255,196,50,.20)",
  },
  prata: {
    label: "Prata", full: "Medalha de Prata", hint: "Uma conquista e tanto", pts: 2, rank: 2,
    c1: "#ffffff", c2: "#c4cdd8", c3: "#7b8794", ribbon1: "#4f86e8", ribbon2: "#2c57ad", tint: "rgba(170,190,215,.18)",
  },
  bronze: {
    label: "Bronze", full: "Medalha de Bronze", hint: "Uma pequena grande vitória", pts: 1, rank: 1,
    c1: "#f7c79a", c2: "#cd7f3d", c3: "#8a4a1c", ribbon1: "#3fb36f", ribbon2: "#26804d", tint: "rgba(205,127,61,.18)",
  },
};
const TIER_ORDER = ["ouro", "prata", "bronze"];
const tierOf = (t) => TIERS[t] ? t : "bronze";
// Busca sem diferenciar maiúsculas nem acentos ("familia" encontra "família").
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Níveis da jornada (pontos: ouro 3, prata 2, bronze 1).
const LEVELS = [
  { at: 0, name: "Início da jornada" },
  { at: 3, name: "Passos firmes" },
  { at: 8, name: "Persistente" },
  { at: 16, name: "Determinado" },
  { at: 30, name: "Imparável" },
  { at: 50, name: "Lendário" },
];

const MOODS = ["😊", "🥹", "🔥", "💪", "🎉", "😌", "🤩", "🙏"];

const CHEERS = [
  "Cada medalha aqui é a prova de que você é capaz.",
  "Olhe para trás e veja o quanto você já caminhou.",
  "Pequenas vitórias também merecem ser celebradas.",
  "Orgulhe-se: foi você quem fez acontecer.",
  "O esforço de hoje é a lembrança feliz de amanhã.",
  "Você chegou até aqui. Isso já diz muito sobre você.",
];

// Estrela de 5 pontas centrada em (cx, cy).
function starPoints(cx, cy, R, r) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? R : r;
    pts.push(`${(cx + rad * Math.cos(ang)).toFixed(2)},${(cy + rad * Math.sin(ang)).toFixed(2)}`);
  }
  return pts.join(" ");
}
const STAR = starPoints(50, 74, 15, 6.4);

export function Medal({ tier, size = 96, animated = false }) {
  const t = TIERS[tierOf(tier)];
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const g = (n) => `cq${n}${uid}`;
  return (
    <svg
      className={"cqMedal cqMedal--" + tierOf(tier) + (animated ? " cqMedal--animated" : "")}
      viewBox="0 0 100 120" width={size} height={size * 1.2} role="img" aria-label={t.full}
    >
      <defs>
        <linearGradient id={g("disc")} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0%" stopColor={t.c1} />
          <stop offset="55%" stopColor={t.c2} />
          <stop offset="100%" stopColor={t.c3} />
        </linearGradient>
        <linearGradient id={g("inner")} x1="0.85" y1="1" x2="0.15" y2="0">
          <stop offset="0%" stopColor={t.c2} />
          <stop offset="100%" stopColor={t.c1} />
        </linearGradient>
        <linearGradient id={g("rib1")} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={t.ribbon1} />
          <stop offset="100%" stopColor={t.ribbon2} />
        </linearGradient>
        <linearGradient id={g("shine")} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#fff" stopOpacity="0" />
          <stop offset="50%" stopColor="#fff" stopOpacity=".65" />
          <stop offset="100%" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={g("clip")}><circle cx="50" cy="74" r="35" /></clipPath>
      </defs>
      <polygon points="22,2 43,2 58,56 37,56" fill={`url(#${g("rib1")})`} />
      <polygon points="78,2 57,2 42,56 63,56" fill={`url(#${g("rib1")})`} opacity=".92" />
      <polygon points="43,2 57,2 50,24" fill="#000" opacity=".12" />
      <circle cx="50" cy="74" r="38" fill="#000" opacity=".16" />
      <circle cx="50" cy="74" r="36" fill={`url(#${g("disc")})`} stroke={t.c3} strokeWidth="2" />
      <circle cx="50" cy="74" r="28" fill={`url(#${g("inner")})`} stroke={t.c3} strokeOpacity=".55" strokeWidth="1.5" />
      <polygon points={STAR} fill={t.c1} stroke={t.c3} strokeWidth="1.4" strokeLinejoin="round" />
      <ellipse cx="38" cy="55" rx="14" ry="6" fill="#fff" opacity=".28" transform="rotate(-28 38 55)" />
      <g clipPath={`url(#${g("clip")})`}>
        <rect className="cqMedalShine" x="-40" y="36" width="34" height="76" fill={`url(#${g("shine")})`} transform="skewX(-18)" />
      </g>
    </svg>
  );
}

// ---------- Datas ----------

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const pad2 = (n) => String(n).padStart(2, "0");
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };

// "YYYY-MM-DD" -> {y, m, d} sem passar por Date (evita o deslocamento de fuso que mudaria o dia).
function parseISO(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ""));
  return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
}
const dateOf = (a) => a.achieved_on || String(a.created_at || "").slice(0, 10) || "";
function fmtLong(iso) {
  const p = parseISO(iso);
  return p ? `${p.d} de ${MONTHS[p.m - 1]} de ${p.y}` : "";
}
function fmtShort(iso) {
  const p = parseISO(iso);
  return p ? `${pad2(p.d)}/${pad2(p.m)}/${p.y}` : "";
}
function timeAgo(iso) {
  const p = parseISO(iso);
  if (!p) return "";
  const then = Date.UTC(p.y, p.m - 1, p.d);
  const n = new Date();
  const now = Date.UTC(n.getFullYear(), n.getMonth(), n.getDate());
  const days = Math.round((now - then) / 86400000);
  if (days < 0) return "";
  if (days === 0) return "hoje";
  if (days === 1) return "ontem";
  if (days < 30) return `há ${days} dias`;
  if (days < 365) { const mo = Math.floor(days / 30.44); return `há ${mo} ${mo === 1 ? "mês" : "meses"}`; }
  const y = Math.floor(days / 365.25);
  return `há ${y} ${y === 1 ? "ano" : "anos"}`;
}

// ---------- Foto (usa o cache de imagens do app: baixa uma vez e reaproveita) ----------

function Photo({ src, alt, className }) {
  const url = useCachedImageUrl(src);
  if (!url) return <div className={"cqPhotoPlaceholder " + (className || "")}><Camera size={22} /></div>;
  return <img className={className} src={url} alt={alt || ""} draggable={false} />;
}

// ---------- Imagem para compartilhar ----------

function loadImg(src, cors) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (cors) img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("imagem não carregou"));
    img.src = src;
  });
}
function wrapText(ctx, text, maxW, maxLines) {
  const words = String(text || "").split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const test = cur ? cur + " " + w : w;
    if (ctx.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(last + "…").width > maxW) last = last.slice(0, -1);
    lines[maxLines - 1] = last.replace(/\s+$/, "") + "…";
  }
  return lines;
}

// Monta um cartão 1080x1350 com a medalha, o título, a data e a primeira foto (se der para usar).
async function buildShareImage(item, medalSvg) {
  const W = 1080, H = 1350, tier = tierOf(item.tier), t = TIERS[tier];
  const FONT = "Inter, system-ui, -apple-system, Segoe UI, sans-serif";
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#1b2238"); bg.addColorStop(1, "#0a0d16");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 330, 10, W / 2, 330, 560);
  glow.addColorStop(0, t.tint.replace(/,[^,]*\)$/, ",.55)")); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

  if (medalSvg) {
    try {
      const clone = medalSvg.cloneNode(true);
      clone.querySelectorAll(".cqMedalShine").forEach((n) => n.remove());
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", "300"); clone.setAttribute("height", "360");
      const xml = new XMLSerializer().serializeToString(clone);
      const img = await loadImg("data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml), false);
      ctx.drawImage(img, W / 2 - 150, 100, 300, 360);
    } catch (e) { console.error(e); }
  }

  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.fillStyle = t.c2; ctx.font = `700 30px ${FONT}`;
  ctx.fillText(t.full.toUpperCase(), W / 2, 540);

  ctx.fillStyle = "#ffffff"; ctx.font = `800 68px ${FONT}`;
  const titleLines = wrapText(ctx, item.title, 900, 3);
  titleLines.forEach((l, i) => ctx.fillText(l, W / 2, 625 + i * 80));
  let y = 625 + (titleLines.length - 1) * 80 + 64;

  ctx.fillStyle = "#9aa4b8"; ctx.font = `500 32px ${FONT}`;
  ctx.fillText(fmtLong(dateOf(item)) + (item.mood ? "  " + item.mood : ""), W / 2, y);
  y += 50;

  const first = Array.isArray(item.photos) && item.photos[0];
  let drewPhoto = false;
  if (first) {
    try {
      const img = await loadImg(first.url, true);
      const bw = 900, bh = Math.min(1240 - y, 420), bx = (W - bw) / 2;
      if (bh > 150) {
        ctx.save();
        ctx.beginPath(); ctx.roundRect(bx, y, bw, bh, 28); ctx.clip();
        const r = Math.max(bw / img.width, bh / img.height);
        const dw = img.width * r, dh = img.height * r;
        ctx.drawImage(img, bx + (bw - dw) / 2, y + (bh - dh) / 2, dw, dh);
        ctx.restore();
        drewPhoto = true;
      }
    } catch (e) { /* foto de outro domínio sem permissão: segue sem ela */ }
  }
  if (!drewPhoto && item.description) {
    ctx.fillStyle = "#c3cada"; ctx.font = `400 36px ${FONT}`;
    wrapText(ctx, item.description, 860, 5).forEach((l, i) => ctx.fillText(l, W / 2, y + 40 + i * 54));
  }

  ctx.fillStyle = "#6b7488"; ctx.font = `600 26px ${FONT}`;
  ctx.fillText("Libano · Conquistas", W / 2, H - 54);

  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Falha ao gerar imagem"))), "image/jpeg", 0.92));
}

// ---------- Confete ----------

const CONFETTI_COLORS = ["#ffd34d", "#f5b82e", "#ff7a7a", "#6fb1ff", "#7be0a0", "#ffffff", "#d9a6ff"];
function Confetti({ onDone }) {
  const pieces = useMemo(() => Array.from({ length: 46 }, (_, i) => ({
    left: Math.random() * 100,
    delay: Math.random() * 0.5,
    dur: 1.8 + Math.random() * 1.4,
    drift: (Math.random() - 0.5) * 160,
    rot: 360 + Math.random() * 720,
    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    w: 6 + Math.random() * 6,
  })), []);
  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const t = setTimeout(onDone, reduce ? 0 : 3600);
    return () => clearTimeout(t);
  }, [onDone]);
  return createPortal(
    <div className="cqConfetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <i key={i} style={{
          left: p.left + "%", width: p.w, height: p.w * 1.6, background: p.color,
          animationDelay: p.delay + "s", animationDuration: p.dur + "s", "--drift": p.drift + "px", "--rot": p.rot + "deg",
        }} />
      ))}
    </div>,
    document.body
  );
}

// ---------- Formulário (nova / editar) ----------

function AchievementForm({ item, onCancel, onSave }) {
  const [title, setTitle] = useState(item?.title || "");
  const [tier, setTier] = useState(tierOf(item?.tier || "bronze"));
  const [date, setDate] = useState(item?.achieved_on || todayISO());
  const [mood, setMood] = useState(item?.mood || "");
  const [description, setDescription] = useState(item?.description || "");
  const [saving, setSaving] = useState(false);

  const dirty = title !== (item?.title || "") || description !== (item?.description || "");
  const tryClose = () => { if (!dirty || confirm("Descartar o que você escreveu?")) onCancel(); };
  const canSave = title.trim() && !saving;

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    await onSave({
      title: title.trim(),
      tier,
      achieved_on: date || todayISO(),
      mood: mood || null,
      description: description.trim() || null,
    });
    setSaving(false);
  };

  return (
    <div className="modalBack" onClick={tryClose}>
      <div className="modal cqFormModal" onClick={(e) => e.stopPropagation()}>
        <div className="modalHead"><h2>{item ? "Editar conquista" : "Nova conquista"}</h2><button type="button" onClick={tryClose}><X /></button></div>

        <label>O que você conquistou?
          <input autoFocus value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Ex.: Passei na prova, corri 10 km, terminei o curso…" onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
        </label>

        <div className="cqField">
          <span>Qual medalha ela merece?</span>
          <div className="cqTierPick">
            {TIER_ORDER.map((k) => (
              <button type="button" key={k} className={"cqTierOpt cqTierOpt--" + k + (tier === k ? " on" : "")} onClick={() => setTier(k)} aria-pressed={tier === k}>
                <Medal tier={k} size={46} />
                <b>{TIERS[k].label}</b>
                <small>{TIERS[k].hint}</small>
              </button>
            ))}
          </div>
        </div>

        <label>Quando aconteceu?
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>

        <div className="cqField">
          <span>Como você se sentiu? (opcional)</span>
          <div className="cqMoodPick">
            {MOODS.map((m) => (
              <button type="button" key={m} className={mood === m ? "on" : ""} onClick={() => setMood(mood === m ? "" : m)} aria-pressed={mood === m}>{m}</button>
            ))}
          </div>
        </div>

        <label>Conte como foi (opcional)
          <textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="O que você fez, o que sentiu, quem estava junto… escreva para o você do futuro." />
        </label>

        <div className="modalActions">
          <button type="button" className="ghost" onClick={tryClose}>Cancelar</button>
          <button type="button" className="add" disabled={!canSave} onClick={submit}><Check size={16} /> {saving ? "Salvando..." : "Salvar"}</button>
        </div>
      </div>
    </div>
  );
}

// ---------- Visualizador de fotos em tela cheia ----------

function Lightbox({ photos, index, onIndex, onClose }) {
  const touchX = useRef(null);
  const p = photos[index];
  const prev = () => onIndex((index - 1 + photos.length) % photos.length);
  const next = () => onIndex((index + 1) % photos.length);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft") prev();
      else if (e.key === "ArrowRight") next();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!p) return null;
  return createPortal(
    <div
      className="cqLightbox" onClick={onClose}
      onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        if (touchX.current == null || photos.length < 2) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 60) (dx > 0 ? prev : next)();
      }}
    >
      <button type="button" className="cqLightboxClose" onClick={onClose} aria-label="Fechar"><X size={22} /></button>
      {photos.length > 1 && <button type="button" className="cqLightboxNav left" onClick={(e) => { e.stopPropagation(); prev(); }} aria-label="Foto anterior"><ChevronLeft size={26} /></button>}
      <figure onClick={(e) => e.stopPropagation()}>
        <Photo src={p.url} alt={p.caption} />
        {p.caption ? <figcaption>{p.caption}</figcaption> : null}
        {photos.length > 1 && <small>{index + 1} / {photos.length}</small>}
      </figure>
      {photos.length > 1 && <button type="button" className="cqLightboxNav right" onClick={(e) => { e.stopPropagation(); next(); }} aria-label="Próxima foto"><ChevronRight size={26} /></button>}
    </div>,
    document.body
  );
}

// ---------- Página da conquista ----------

function PhotoCard({ photo, onOpen, onCaption, onDelete }) {
  const [text, setText] = useState(photo.caption || "");
  useEffect(() => { setText(photo.caption || ""); }, [photo.caption]);
  return (
    <div className="cqPhotoCard">
      <button type="button" className="cqPhotoThumb" onClick={onOpen} aria-label="Ver foto em tela cheia">
        <Photo src={photo.url} alt={photo.caption} />
      </button>
      <button type="button" className="cqPhotoDel" onClick={onDelete} aria-label="Remover foto"><Trash2 size={14} /></button>
      <textarea
        className="cqCaption" rows={2} value={text} maxLength={400}
        placeholder="O que essa foto significa?"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => { if (text.trim() !== (photo.caption || "")) onCaption(text.trim()); }}
      />
    </div>
  );
}

function AchievementDetail({ item, entity, session, onBack, onEdit, onDelete }) {
  const { update } = entity;
  const userId = session?.user?.id || null;
  const cloud = cloudConfigured && !!userId;
  const tier = tierOf(item.tier);
  const photos = Array.isArray(item.photos) ? item.photos : [];

  const fileRef = useRef(null);
  const heroMedalRef = useRef(null);
  const [sharing, setSharing] = useState(false);
  const [busy, setBusy] = useState(0); // quantas fotos estão sendo processadas
  const [viewIndex, setViewIndex] = useState(null);

  // Todas as alterações de fotos passam por uma fila e partem de photosRef (sempre o valor mais novo),
  // para duas ações seguidas (ex.: adicionar várias fotos + editar legenda) não sobrescreverem uma à outra.
  const photosRef = useRef(photos);
  const inflight = useRef(0);
  const queue = useRef(Promise.resolve());
  useEffect(() => { if (!inflight.current) photosRef.current = Array.isArray(item.photos) ? item.photos : []; }, [item.photos]);

  const commitPhotos = (mutate) => {
    inflight.current++;
    const run = async () => {
      const before = photosRef.current;
      const next = mutate(before);
      photosRef.current = next;
      const res = await update(item.id, { photos: next });
      if (res === null) photosRef.current = before; // falhou ao salvar na nuvem: volta ao que estava
      return res;
    };
    const p = queue.current.then(run).finally(() => { inflight.current--; });
    queue.current = p.catch(() => {});
    return p;
  };

  const addFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    setBusy(files.length);
    const added = [];
    let failed = 0;
    for (const f of files) {
      try {
        const id = crypto.randomUUID();
        let url;
        if (cloud) url = await uploadAchievementPhoto(userId, item.id, id, await photoToBlob(f));
        else url = await photoToDataUrl(f);
        added.push({ id, url, caption: "" });
      } catch (e) {
        console.error(e);
        failed++;
      } finally {
        setBusy((n) => Math.max(0, n - 1));
      }
    }
    if (added.length) {
      const res = await commitPhotos((cur) => [...cur, ...added]);
      if (res === null && cloud) deleteAchievementPhotos(userId, item.id, added.map((a) => a.id)).catch(() => {});
    }
    if (failed) alert(failed === files.length ? "Não foi possível usar essas imagens. Tente outras fotos." : `${failed} foto(s) não puderam ser usadas.`);
  };

  const setCaption = (photoId, caption) => commitPhotos((cur) => cur.map((p) => (p.id === photoId ? { ...p, caption } : p)));

  const removePhoto = async (photo) => {
    if (!confirm("Remover esta foto da conquista?")) return;
    const res = await commitPhotos((cur) => cur.filter((p) => p.id !== photo.id));
    if (res !== null && cloud && isStoredAchievementImage(photo.url)) deleteAchievementPhotos(userId, item.id, [photo.id]).catch(() => {});
  };

  const shareImage = async () => {
    setSharing(true);
    try {
      const blob = await buildShareImage({ ...item, photos }, heroMedalRef.current?.querySelector("svg"));
      const name = "conquista-" + (norm(item.title).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "libano") + ".jpg";
      if (isNative) {
        await saveBlobNative(blob, name, { share: true });
      } else {
        const file = new File([blob], name, { type: "image/jpeg" });
        if (navigator.canShare?.({ files: [file] })) {
          await navigator.share({ files: [file], title: item.title });
        } else {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      }
    } catch (e) {
      if (e?.name !== "AbortError") { console.error(e); alert("Não foi possível gerar a imagem para compartilhar."); }
    } finally {
      setSharing(false);
    }
  };

  const ago = timeAgo(dateOf(item));

  return (
    <div className="content cqPage">
      <div className="cqDetailBar">
        <button className="ghost" onClick={onBack}><ChevronLeft size={16} /> Conquistas</button>
        <div className="flashHeadActions">
          <button className={"ghost cqFavBtn" + (item.favorite ? " on" : "")} onClick={() => update(item.id, { favorite: !item.favorite })} aria-pressed={!!item.favorite} title={item.favorite ? "Tirar dos favoritos" : "Marcar como favorita"}><Star size={14} fill={item.favorite ? "currentColor" : "none"} /> {item.favorite ? "Favorita" : "Favoritar"}</button>
          <button className="ghost" onClick={shareImage} disabled={sharing}><Share2 size={14} /> {sharing ? "Gerando..." : "Compartilhar"}</button>
          <button className="ghost" onClick={onEdit}><Pencil size={14} /> Editar</button>
          <button className="ghost danger" onClick={onDelete}><Trash2 size={14} /> Excluir</button>
        </div>
      </div>

      <section className={"cqHero cqHero--" + tier}>
        <div className="cqHeroMedal" ref={heroMedalRef}><Medal tier={tier} size={132} animated /></div>
        <div className="cqHeroText">
          <span className={"cqTierTag cqTierTag--" + tier}>{TIERS[tier].full}</span>
          <h2>{item.title}</h2>
          <p className="cqHeroDate">
            <CalendarDays size={14} /> {fmtLong(dateOf(item))}{ago ? <em> · {ago}</em> : null}
            {item.mood ? <span className="cqHeroMood" title="Como me senti">{item.mood}</span> : null}
          </p>
        </div>
      </section>

      <section className="cqStory">
        <h3>Como foi</h3>
        {item.description
          ? <p className="cqStoryText">{item.description}</p>
          : <p className="cqStoryEmpty">Ainda não há uma história aqui. <button type="button" className="cqLink" onClick={onEdit}>Escreva como foi</button> para se lembrar de cada detalhe no futuro.</p>}
      </section>

      <section className="cqMemories">
        <div className="cqMemoriesHead">
          <h3>Memórias {photos.length > 0 && <span className="cqCount">{photos.length}</span>}</h3>
          <button className="add" onClick={() => fileRef.current?.click()} disabled={busy > 0}>
            <ImagePlus size={16} /> {busy > 0 ? `Enviando ${busy}...` : "Adicionar fotos"}
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple style={{ display: "none" }} onChange={(e) => { const f = e.target.files; addFiles(f); e.target.value = ""; }} />
        </div>

        {photos.length === 0 ? (
          <button type="button" className="cqDrop" onClick={() => fileRef.current?.click()} disabled={busy > 0}>
            <Camera size={30} />
            <b>Guarde aqui as fotos desse dia</b>
            <small>Depois você pode escrever o que cada uma significa.</small>
          </button>
        ) : (
          <div className="cqPhotoGrid">
            {photos.map((p, i) => (
              <PhotoCard key={p.id} photo={p} onOpen={() => setViewIndex(i)} onCaption={(c) => setCaption(p.id, c)} onDelete={() => removePhoto(p)} />
            ))}
          </div>
        )}
      </section>

      {viewIndex != null && photos.length > 0 && (
        <Lightbox photos={photos} index={Math.min(viewIndex, photos.length - 1)} onIndex={setViewIndex} onClose={() => setViewIndex(null)} />
      )}
    </div>
  );
}

// ---------- Lista ----------

function AchievementCard({ item, onOpen }) {
  const tier = tierOf(item.tier);
  const n = Array.isArray(item.photos) ? item.photos.length : 0;
  return (
    <button type="button" className={"cqCard cqCard--" + tier} onClick={onOpen}>
      {item.favorite ? <Star className="cqCardFav" size={15} fill="currentColor" aria-label="Favorita" /> : null}
      <div className="cqCardMedal"><Medal tier={tier} size={84} /></div>
      <b className="cqCardTitle">{item.title}</b>
      <small className="cqCardDate">{fmtShort(dateOf(item))}</small>
      {(item.mood || n > 0) && (
        <span className="cqCardBadges">
          {item.mood ? <span>{item.mood}</span> : null}
          {n > 0 ? <span><Camera size={12} /> {n}</span> : null}
        </span>
      )}
    </button>
  );
}

export default function Achievements({ entity, session }) {
  const { data, add, update, remove, loading } = entity;
  const items = Array.isArray(data) ? data : [];
  const userId = session?.user?.id || null;
  const cloud = cloudConfigured && !!userId;

  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState(null); // null | "new" | item
  const [query, setQuery] = useState("");
  const [tierFilter, setTierFilter] = useState("todas");
  const [sort, setSort] = useState("recentes");
  const [confetti, setConfetti] = useState(false);
  const [cheer] = useState(() => CHEERS[Math.floor(Math.random() * CHEERS.length)]);

  useEffect(() => { // tocar em "Conquistas" no menu estando dentro de uma conquista volta para a lista
    const h = (e) => { if (e.detail === "Conquistas") { setOpenId(null); setForm(null); } };
    window.addEventListener("libano-nav-reselect", h);
    return () => window.removeEventListener("libano-nav-reselect", h);
  }, []);

  const open = openId ? items.find((a) => a.id === openId) : null;
  // Se a conquista aberta sumir (ex.: excluída em outro aparelho), volta para a lista.
  useEffect(() => { if (openId && !loading && !open) setOpenId(null); }, [openId, loading, open]);

  const counts = useMemo(() => {
    const c = { ouro: 0, prata: 0, bronze: 0 };
    items.forEach((a) => { c[tierOf(a.tier)]++; });
    return c;
  }, [items]);
  const points = counts.ouro * 3 + counts.prata * 2 + counts.bronze;
  const levelIdx = LEVELS.reduce((acc, l, i) => (points >= l.at ? i : acc), 0);
  const level = LEVELS[levelIdx];
  const nextLevel = LEVELS[levelIdx + 1];
  const levelPct = nextLevel ? Math.round(((points - level.at) / (nextLevel.at - level.at)) * 100) : 100;

  const today = todayISO();
  const thisDay = useMemo(() => {
    const t = parseISO(today);
    return items
      .filter((a) => { const p = parseISO(dateOf(a)); return p && p.m === t.m && p.d === t.d && p.y < t.y; })
      .sort((a, b) => dateOf(b).localeCompare(dateOf(a)))[0] || null;
  }, [items, today]);

  const visible = useMemo(() => {
    const q = norm(query.trim());
    let list = items.filter((a) => (tierFilter === "todas" || (tierFilter === "fav" ? !!a.favorite : tierOf(a.tier) === tierFilter))
      && (!q || norm(a.title).includes(q) || norm(a.description).includes(q)
        || (Array.isArray(a.photos) && a.photos.some((p) => norm(p.caption).includes(q)))));
    const byDate = (x, y) => dateOf(y).localeCompare(dateOf(x));
    if (sort === "antigas") list = [...list].sort((x, y) => -byDate(x, y));
    else if (sort === "medalha") list = [...list].sort((x, y) => TIERS[tierOf(y.tier)].rank - TIERS[tierOf(x.tier)].rank || byDate(x, y));
    else list = [...list].sort(byDate);
    return list;
  }, [items, query, tierFilter, sort]);

  // Cabeçalhos por ano só quando a lista está ordenada por data.
  const groups = useMemo(() => {
    if (sort === "medalha") return [{ key: "all", label: null, list: visible }];
    const out = [];
    visible.forEach((a) => {
      const y = String(parseISO(dateOf(a))?.y || "Sem data");
      const last = out[out.length - 1];
      if (last && last.key === y) last.list.push(a); else out.push({ key: y, label: y, list: [a] });
    });
    return out;
  }, [visible, sort]);

  const handleSave = async (payload) => {
    if (form === "new") {
      const id = crypto.randomUUID();
      const res = await add({ id, ...payload, photos: [] });
      if (res === null) return; // falhou ao salvar (o app já avisou)
      setForm(null);
      setOpenId(id);
      setConfetti(true);
    } else {
      const res = await update(form.id, payload);
      if (res === null) return;
      setForm(null);
    }
  };

  const handleDelete = async (item) => {
    const n = Array.isArray(item.photos) ? item.photos.length : 0;
    const msg = n > 0
      ? `Excluir "${item.title}"? As ${n} foto(s) dessa conquista também serão apagadas.`
      : `Excluir "${item.title}"?`;
    if (!confirm(msg)) return;
    if (cloud && n > 0) {
      const ids = item.photos.filter((p) => isStoredAchievementImage(p.url)).map((p) => p.id);
      deleteAchievementPhotos(userId, item.id, ids).catch(() => {});
    }
    await remove(item.id);
    setOpenId(null);
  };

  const surprise = () => {
    if (!items.length) return;
    const pool = items.length > 1 ? items.filter((a) => a.id !== openId) : items;
    setOpenId(pool[Math.floor(Math.random() * pool.length)].id);
  };

  const modal = form && <AchievementForm item={form === "new" ? null : form} onCancel={() => setForm(null)} onSave={handleSave} />;
  const celebration = confetti && <Confetti onDone={() => setConfetti(false)} />;

  if (open) {
    return (
      <>
        <AchievementDetail key={open.id} item={open} entity={entity} session={session} onBack={() => setOpenId(null)} onEdit={() => setForm(open)} onDelete={() => handleDelete(open)} />
        {modal}
        {celebration}
      </>
    );
  }

  return (
    <div className="content cqPage">
      <div className="flashHead">
        <div className="flashHeadInfo">
          <div className="flashHeadIcon cqHeadIcon"><Trophy size={22} /></div>
          <div>
            <small>SEU MURAL DE VITÓRIAS</small>
            <h2>Conquistas</h2>
            <p>{cheer}</p>
          </div>
        </div>
        <div className="flashHeadActions">
          {items.length > 0 && <button className="ghost" onClick={surprise}><Shuffle size={15} /> Relembrar uma</button>}
          <button className="add" onClick={() => setForm("new")}><Plus size={16} /> Nova conquista</button>
        </div>
      </div>

      {!loading && items.length > 0 && (
        <>
          <section className="cqStats">
            <div className="cqMedalCounts">
              {TIER_ORDER.map((k) => (
                <div key={k} className={"cqMedalCount cqMedalCount--" + k}>
                  <Medal tier={k} size={40} />
                  <b>{counts[k]}</b>
                  <small>{TIERS[k].label}</small>
                </div>
              ))}
            </div>
            <div className="cqLevel">
              <div className="cqLevelTop"><Sparkles size={15} /><b>{level.name}</b><small>{points} {points === 1 ? "ponto" : "pontos"}</small></div>
              <div className="progress"><i style={{ width: levelPct + "%" }} /></div>
              <small className="cqLevelHint">
                {nextLevel ? `Faltam ${nextLevel.at - points} para “${nextLevel.name}” · ouro vale 3, prata 2, bronze 1` : "Você alcançou o nível máximo. Que orgulho!"}
              </small>
            </div>
          </section>

          {thisDay && (
            <button type="button" className="cqMemoryBanner" onClick={() => setOpenId(thisDay.id)}>
              <CalendarDays size={18} />
              <span>Neste dia, {timeAgo(dateOf(thisDay))}: <b>{thisDay.title}</b></span>
              <ChevronRight size={16} />
            </button>
          )}

          <div className="cqToolbar">
            <label className="cqSearch"><Search size={14} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar conquista, história ou legenda…" /></label>
            <div className="cqChips">
              <button type="button" className={tierFilter === "todas" ? "on" : ""} onClick={() => setTierFilter("todas")}>Todas <small>{items.length}</small></button>
              {items.some((a) => a.favorite) && (
                <button type="button" className={tierFilter === "fav" ? "on" : ""} onClick={() => setTierFilter(tierFilter === "fav" ? "todas" : "fav")}><Star size={12} /> Favoritas <small>{items.filter((a) => a.favorite).length}</small></button>
              )}
              {TIER_ORDER.map((k) => (
                <button type="button" key={k} className={(tierFilter === k ? "on " : "") + "cqChip--" + k} onClick={() => setTierFilter(tierFilter === k ? "todas" : k)}>{TIERS[k].label} <small>{counts[k]}</small></button>
              ))}
            </div>
            <select className="cqSort" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Ordenar">
              <option value="recentes">Mais recentes</option>
              <option value="antigas">Mais antigas</option>
              <option value="medalha">Por medalha</option>
            </select>
          </div>
        </>
      )}

      {loading ? null : items.length === 0 ? (
        <div className="cqEmpty">
          <div className="cqEmptyMedals"><Medal tier="prata" size={64} /><Medal tier="ouro" size={86} animated /><Medal tier="bronze" size={64} /></div>
          <h3>Sua primeira conquista está esperando</h3>
          <p>Guarde aqui as vitórias grandes e pequenas, com fotos e a história de cada uma. Quando bater um dia difícil, é só voltar e lembrar do quanto você já fez.</p>
          <button className="add" onClick={() => setForm("new")}><Plus size={16} /> Registrar minha primeira conquista</button>
        </div>
      ) : visible.length === 0 ? (
        <p className="emptyHint">Nenhuma conquista encontrada com esse filtro.</p>
      ) : (
        groups.map((g) => (
          <section className="cqGroup" key={g.key}>
            {g.label && <h3 className="cqYear">{g.label}</h3>}
            <div className="cqGrid">
              {g.list.map((a) => <AchievementCard key={a.id} item={a} onOpen={() => setOpenId(a.id)} />)}
            </div>
          </section>
        ))
      )}

      {modal}
      {celebration}
    </div>
  );
}
