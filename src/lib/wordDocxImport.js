// Importador DOCX de alta fidelidade do Word do Líbano: .docx -> HTML do editor (contentEditable) + configuração de página.
// Diferente de docxToFlow (wordFormats.js, intermediário só com texto/negrito/listas), este lê estilos (docDefaults + basedOn + tema),
// espaçamento/recuos/alinhamento, tabelas (mescladas, bordas, sombreamento), imagens (tamanho/flutuação), cabeçalhos e rodapés,
// campos (PÁGINA, SUMÁRIO, HYPERLINK), notas de rodapé/fim, comentários, alterações controladas, quebras de página/seção e colunas.
// Tudo o que o editor não representa é listado em `warnings` (nada é prometido além do que o HTML do editor consegue guardar).
import { isSafeHref } from "./wordFormats";
import { PAGE_SIZES } from "./wordPageSizes";
import { toRoman } from "./wordPageModel";

const EDITOR_FONT = "calibri", EDITOR_SIZE = 11;
const HILITE = { yellow: "ffff00", green: "00ff00", cyan: "00ffff", magenta: "ff00ff", blue: "0000ff", red: "ff0000", darkBlue: "000080", darkCyan: "008080", darkGreen: "008000", darkMagenta: "800080", darkRed: "800000", darkYellow: "808000", darkGray: "808080", lightGray: "c0c0c0", black: "000000", white: "ffffff" };
const NUMFMT = { decimal: "decimal", lowerLetter: "lower-alpha", upperLetter: "upper-alpha", lowerRoman: "lower-roman", upperRoman: "upper-roman", decimalZero: "decimal-leading-zero" };
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };
const PB_HTML = '<div class="word-page-break" contenteditable="false"><span>Quebra de página</span></div>';
const SEC_LABEL = { nextpage: "Quebra de seção (próxima página)", continuous: "Quebra de seção (contínua)", evenpage: "Quebra de seção (página par)", oddpage: "Quebra de seção (página ímpar)" };

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const escText = (s) => esc(s).replace(/ {2}/g, " \u00a0");
const xml = (s) => new DOMParser().parseFromString(s, "application/xml");
const kids = (el) => (el ? Array.from(el.childNodes).filter((n) => n.nodeType === 1) : []);
const child = (el, name) => kids(el).find((c) => c.nodeName === name);
const children = (el, name) => kids(el).filter((c) => c.nodeName === name);
const wv = (el) => el?.getAttribute("w:val");
const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : undefined; };
const isOn = (el) => !!el && !["0", "false", "none", "off"].includes((wv(el) || "true").toLowerCase());
const ptOf = (tw) => (tw === undefined ? undefined : tw / 20);
const fmtNum = (n) => String(Math.round(n * 100) / 100);

async function partDoc(zip, path) {
  const f = zip.file(path);
  return f ? xml(await f.async("string")) : null;
}
function relsOf(doc) {
  const r = {};
  if (doc) for (const e of Array.from(doc.getElementsByTagName("Relationship"))) r[e.getAttribute("Id")] = { target: e.getAttribute("Target"), external: e.getAttribute("TargetMode") === "External" };
  return r;
}
const resolvePath = (base, target) => {
  const parts = (target.startsWith("/") ? target.slice(1) : base + target).split("/");
  const out = [];
  for (const p of parts) { if (p === "..") out.pop(); else if (p !== ".") out.push(p); }
  return out.join("/");
};

// ---- propriedades (objetos simples; undefined = não definido) ----
function parseRPr(rPr, theme) {
  if (!rPr) return {};
  const o = {};
  const flag = (n) => { const e = child(rPr, "w:" + n); if (e) o[n] = isOn(e); };
  flag("b"); flag("i"); flag("strike"); flag("dstrike"); flag("caps"); flag("smallCaps"); flag("vanish");
  const u = child(rPr, "w:u"); if (u) o.u = wv(u) !== "none";
  const va = wv(child(rPr, "w:vertAlign")); if (va) o.va = va;
  const col = wv(child(rPr, "w:color")); if (col) o.color = /^[0-9a-f]{6}$/i.test(col) ? col.toLowerCase() : "auto";
  const hl = wv(child(rPr, "w:highlight")); if (hl) o.hl = hl === "none" ? "none" : HILITE[hl] || undefined;
  const shd = child(rPr, "w:shd"); const fill = shd?.getAttribute("w:fill"); if (fill) o.shd = /^[0-9a-f]{6}$/i.test(fill) ? fill.toLowerCase() : "auto";
  const sz = num(wv(child(rPr, "w:sz"))); if (sz) o.sz = sz / 2;
  const sp = num(wv(child(rPr, "w:spacing"))); if (sp !== undefined) o.spacing = sp / 20;
  const rf = child(rPr, "w:rFonts");
  if (rf) {
    let f = rf.getAttribute("w:ascii") || rf.getAttribute("w:hAnsi") || rf.getAttribute("w:cs");
    const th = rf.getAttribute("w:asciiTheme") || rf.getAttribute("w:hAnsiTheme");
    if (!f && th && theme) f = /major/i.test(th) ? theme.major : theme.minor;
    if (f) o.font = f;
  }
  return o;
}
function parsePPr(pPr) {
  if (!pPr) return {};
  const o = {};
  const jc = wv(child(pPr, "w:jc")); if (jc) o.jc = jc;
  const ind = child(pPr, "w:ind");
  if (ind) {
    const g = (a, b) => num(ind.getAttribute("w:" + a) ?? (b ? ind.getAttribute("w:" + b) : null));
    const left = g("left", "start"), right = g("right", "end"), first = g("firstLine"), hang = g("hanging");
    if (left !== undefined) o.indL = left; if (right !== undefined) o.indR = right;
    if (first !== undefined) o.first = first; if (hang !== undefined) o.first = -hang;
  }
  const sp = child(pPr, "w:spacing");
  if (sp) {
    const b = num(sp.getAttribute("w:before")), a = num(sp.getAttribute("w:after")), l = num(sp.getAttribute("w:line"));
    if (b !== undefined) o.before = b; if (a !== undefined) o.after = a;
    if (sp.getAttribute("w:beforeAutospacing") === "1") o.before = 280; if (sp.getAttribute("w:afterAutospacing") === "1") o.after = 280;
    if (l !== undefined) { o.line = l; o.lineRule = sp.getAttribute("w:lineRule") || "auto"; }
  }
  const shd = child(pPr, "w:shd"); const fill = shd?.getAttribute("w:fill"); if (fill && /^[0-9a-f]{6}$/i.test(fill)) o.shd = fill.toLowerCase();
  const bd = child(pPr, "w:pBdr");
  if (bd) o.bdr = ["top", "left", "bottom", "right"].map((s) => [s, borderCss(child(bd, "w:" + s))]).filter((x) => x[1]);
  if (child(pPr, "w:contextualSpacing")) o.ctx = isOn(child(pPr, "w:contextualSpacing"));
  if (child(pPr, "w:pageBreakBefore")) o.pbb = isOn(child(pPr, "w:pageBreakBefore"));
  const np = child(pPr, "w:numPr");
  if (np) { o.numId = wv(child(np, "w:numId")); const il = wv(child(np, "w:ilvl")); if (il !== undefined && il !== null) o.ilvl = parseInt(il, 10) || 0; }
  const ol = wv(child(pPr, "w:outlineLvl")); if (ol !== undefined && ol !== null) o.outline = parseInt(ol, 10);
  return o;
}
const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const merge = (...xs) => xs.reduce((a, x) => ({ ...a, ...defined(x || {}) }), {});

function borderCss(b) {
  if (!b) return null;
  const v = b.getAttribute("w:val");
  if (!v) return null;
  if (v === "none" || v === "nil") return "none";
  const sz = num(b.getAttribute("w:sz")) || 4, col = b.getAttribute("w:color");
  const px = Math.max(1, Math.round((sz / 8) * (96 / 72) * 10) / 10);
  const style = /dash/i.test(v) ? "dashed" : /dot/i.test(v) ? "dotted" : /double/i.test(v) ? "double" : "solid";
  return `${px}px ${style} ${col && /^[0-9a-f]{6}$/i.test(col) ? "#" + col : "#000"}`;
}

export async function docxToHtmlRich(buf) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buf);
  const docXml = await partDoc(zip, "word/document.xml");
  if (!docXml) throw new Error("Arquivo DOCX inválido.");
  const warnings = new Set();

  const [stylesXml, numXml, relsXml, fnXml, enXml, cmXml, settingsXml, themeXml] = await Promise.all(
    ["word/styles.xml", "word/numbering.xml", "word/_rels/document.xml.rels", "word/footnotes.xml", "word/endnotes.xml", "word/comments.xml", "word/settings.xml", "word/theme/theme1.xml"].map((p) => partDoc(zip, p)));
  const rels = relsOf(relsXml);

  // tema (fontes major/minor)
  const theme = {};
  if (themeXml) {
    const mj = themeXml.getElementsByTagName("a:majorFont")[0]?.getElementsByTagName("a:latin")[0]?.getAttribute("typeface");
    const mn = themeXml.getElementsByTagName("a:minorFont")[0]?.getElementsByTagName("a:latin")[0]?.getAttribute("typeface");
    theme.major = mj || undefined; theme.minor = mn || undefined;
  }

  // imagens
  const media = {};
  for (const name of Object.keys(zip.files)) {
    if (!name.startsWith("word/media/") || zip.files[name].dir) continue;
    const mime = MIME[name.split(".").pop().toLowerCase()];
    if (mime) media[name] = `data:${mime};base64,${await zip.files[name].async("base64")}`;
    else warnings.add("imagens em formato não suportado (EMF/WMF/SVG) foram ignoradas");
  }

  // ---- estilos ----
  const styles = {};
  let docR = {}, docP = {}, defaultPStyle = null, defaultTStyle = null;
  if (stylesXml) {
    const dd = stylesXml.getElementsByTagName("w:docDefaults")[0];
    if (dd) { docR = parseRPr(child(child(dd, "w:rPrDefault"), "w:rPr"), theme); docP = parsePPr(child(child(dd, "w:pPrDefault"), "w:pPr")); }
    for (const s of Array.from(stylesXml.getElementsByTagName("w:style"))) {
      const id = s.getAttribute("w:styleId");
      const type = s.getAttribute("w:type");
      const tp = child(s, "w:tblPr");
      styles[id] = { id, type, name: (wv(child(s, "w:name")) || "").toLowerCase(), basedOn: wv(child(s, "w:basedOn")), r: parseRPr(child(s, "w:rPr"), theme), p: parsePPr(child(s, "w:pPr")), tblBorders: child(tp, "w:tblBorders") };
      if (s.getAttribute("w:default") === "1") { if (type === "paragraph") defaultPStyle = id; if (type === "table") defaultTStyle = id; }
    }
  }
  const chain = (id) => { const out = []; const seen = new Set(); for (let s = styles[id]; s && !seen.has(s.id); s = styles[s.basedOn]) { seen.add(s.id); out.unshift(s); } return out; };
  const styleR = (id) => merge(...chain(id).map((s) => s.r));
  const styleP = (id) => merge(...chain(id).map((s) => s.p));
  const styleName = (id) => styles[id]?.name || (id || "").toLowerCase();

  // ---- numeração ----
  const absLv = {}, numAbs = {}, numOverride = {};
  if (numXml) {
    for (const a of Array.from(numXml.getElementsByTagName("w:abstractNum"))) {
      const lv = {};
      for (const l of children(a, "w:lvl")) lv[parseInt(l.getAttribute("w:ilvl"), 10)] = { fmt: wv(child(l, "w:numFmt")) || "decimal", text: wv(child(l, "w:lvlText")) || "", start: num(wv(child(l, "w:start"))) ?? 1 };
      absLv[a.getAttribute("w:abstractNumId")] = lv;
    }
    for (const n of Array.from(numXml.getElementsByTagName("w:num"))) {
      const id = n.getAttribute("w:numId");
      numAbs[id] = wv(child(n, "w:abstractNumId"));
      for (const o of children(n, "w:lvlOverride")) { const st = num(wv(child(o, "w:startOverride"))); if (st !== undefined) (numOverride[id] ||= {})[parseInt(o.getAttribute("w:ilvl"), 10)] = st; }
    }
  }
  const lvInfo = (numId, ilvl) => {
    const lv = absLv[numAbs[numId]]?.[ilvl] || { fmt: "decimal", text: "", start: 1 };
    const start = numOverride[numId]?.[ilvl] ?? lv.start;
    const bullet = lv.fmt === "bullet" || lv.fmt === "none";
    const type = bullet ? (/^[o○]$/.test(lv.text) ? "circle" : /^[§▪■]$/.test(lv.text) ? "square" : "disc") : NUMFMT[lv.fmt] || "decimal";
    return { ordered: !bullet, type, start };
  };

  // ---- comentários / notas ----
  const comments = [];
  const commentText = {};
  if (cmXml) for (const c of Array.from(cmXml.getElementsByTagName("w:comment"))) {
    const id = c.getAttribute("w:id");
    const txt = Array.from(c.getElementsByTagName("w:p")).map((p) => Array.from(p.getElementsByTagName("w:t")).map((t) => t.textContent).join("")).join("\n").trim();
    const au = c.getAttribute("w:author");
    commentText[id] = (au ? au + ": " : "") + txt;
  }
  const noteXml = { foot: {}, end: {} };
  for (const [kind, d] of [["foot", fnXml], ["end", enXml]]) if (d) for (const n of Array.from(d.getElementsByTagName(kind === "foot" ? "w:footnote" : "w:endnote"))) {
    const t = n.getAttribute("w:type");
    if (t === "separator" || t === "continuationSeparator" || t === "continuationNotice") continue;
    noteXml[kind][n.getAttribute("w:id")] = n;
  }
  const evenOdd = !!settingsXml && !!settingsXml.getElementsByTagName("w:evenAndOddHeaders")[0];

  // ================= conversão de conteúdo (corpo, cabeçalhos, notas) =================
  // ctx = { rels, partDir, inNote }
  const notes = { foot: [], end: [] };
  const fieldStack = []; // campos complexos (atravessam parágrafos)
  let tocActive = 0;
  const tocEntries = [];
  const listCounters = {};
  let sectionTokens = 0;

  const dim = (ctx, el) => {
    const blip = el.getElementsByTagName("a:blip")[0] || el.getElementsByTagName("v:imagedata")[0];
    const id = blip?.getAttribute("r:embed") || blip?.getAttribute("r:id") || blip?.getAttribute("r:link");
    const r = id && ctx.rels[id];
    if (!r || r.external) return null;
    const src = media[resolvePath(ctx.partDir, r.target)];
    if (!src) return null;
    const ext = el.getElementsByTagName("wp:extent")[0];
    const cx = num(ext?.getAttribute("cx")), cy = num(ext?.getAttribute("cy"));
    const alt = el.getElementsByTagName("wp:docPr")[0]?.getAttribute("descr") || "";
    return { src, w: cx ? Math.round(cx / 9525) : undefined, h: cy ? Math.round(cy / 9525) : undefined, alt };
  };
  const imgHtml = (ctx, drawing, textW) => {
    const d = dim(ctx, drawing);
    if (!d) { warnings.add("alguns desenhos/formas não puderam ser importados"); return ""; }
    let st = d.w ? `width:${d.w}px;max-width:100%;height:auto;` : "max-width:100%;";
    const anchor = drawing.getElementsByTagName("wp:anchor")[0];
    if (anchor) {
      const ph = anchor.getElementsByTagName("wp:positionH")[0];
      const al = ph?.getElementsByTagName("wp:align")[0]?.textContent;
      const off = num(ph?.getElementsByTagName("wp:posOffset")[0]?.textContent);
      const wrapSquare = anchor.getElementsByTagName("wp:wrapSquare")[0] || anchor.getElementsByTagName("wp:wrapTight")[0] || anchor.getElementsByTagName("wp:wrapThrough")[0];
      if (wrapSquare) {
        const right = al === "right" || (al !== "left" && off !== undefined && textW && off / 9525 > textW / 2);
        st += right ? "float:right;margin:0 0 6px 12px;" : "float:left;margin:0 12px 6px 0;";
      } else if (anchor.getElementsByTagName("wp:wrapNone")[0]) warnings.add("imagens atrás/à frente do texto entram alinhadas ao texto");
    }
    return `<img src="${d.src}"${d.alt ? ` alt="${esc(d.alt)}"` : ""} style="${st}">`;
  };

  const runCss = (eff, base) => {
    const st = [];
    const tags = [];
    const flag = (k, tag) => { if (eff[k] && !base[k]) tags.push(tag); else if (eff[k] === false && base[k]) st.push(tag === "b" ? "font-weight:400" : tag === "i" ? "font-style:normal" : "text-decoration:none"); };
    flag("b", "b"); flag("i", "i"); flag("u", "u");
    if ((eff.strike || eff.dstrike) && !(base.strike || base.dstrike)) tags.push("s");
    if (eff.va === "superscript") tags.push("sup"); else if (eff.va === "subscript") tags.push("sub");
    if (eff.color && eff.color !== base.color) st.push(eff.color === "auto" ? "color:#000000" : `color:#${eff.color}`);
    const bg = eff.hl && eff.hl !== "none" ? eff.hl : eff.shd && eff.shd !== "auto" ? eff.shd : null;
    const bgBase = base.hl && base.hl !== "none" ? base.hl : base.shd && base.shd !== "auto" ? base.shd : null;
    if (bg && bg !== bgBase) st.push(`background-color:#${bg}`);
    if (eff.sz && eff.sz !== base.sz) st.push(`font-size:${fmtNum(eff.sz)}pt`);
    if (eff.font && eff.font !== base.font) st.push(`font-family:'${eff.font.replace(/'/g, "")}'`);
    if (eff.caps && !base.caps) st.push("text-transform:uppercase");
    if (eff.smallCaps && !base.smallCaps) st.push("font-variant:small-caps");
    if (eff.spacing && eff.spacing !== base.spacing) st.push(`letter-spacing:${fmtNum(eff.spacing)}pt`);
    return { st: st.join(";"), tags };
  };
  const wrapRun = (text, eff, base, extra) => {
    const { st, tags } = runCss(eff, base);
    let h = escText(text).replace(/\t/g, "&#9;");
    for (const t of tags.reverse()) h = `<${t}>${h}</${t}>`;
    if (st) h = `<span style="${st}">${h}</span>`;
    if (extra?.link) h = `<a href="${esc(extra.link)}" target="_blank" rel="noopener noreferrer">${h}</a>`;
    return h;
  };

  // runs de um parágrafo -> { chunks: [{html}|{pb:true}], plain, hasTab, link }
  const inline = (ctx, p, base, textW) => {
    const chunks = []; // strings html | "PB"
    let plain = "", hasTab = false, firstAnchor = null, firstBookmark = null;
    const pending = []; // blocos extras (caixas de texto)
    const openCm = [];
    const push = (h) => { if (h) chunks.push(h); };
    const visit = (node, st) => {
      for (const ch of kids(node)) {
        const n = ch.nodeName;
        if (n === "w:r") {
          const rPr = child(ch, "w:rPr");
          const rs = wv(child(rPr, "w:rStyle"));
          const eff = merge(base, rs ? styleR(rs) : {}, parseRPr(rPr, theme));
          const mark = st.del ? "del" : st.ins ? "ins" : null;
          const emit = (h) => push(mark ? `<span class="word-${mark}">${h}</span>` : h);
          if (eff.vanish) continue;
          const runKids = kids(ch).flatMap((c) => (c.nodeName === "mc:AlternateContent" ? kids(child(c, "mc:Choice") || child(c, "mc:Fallback")) : [c]));
          for (const c of runKids) {
            const cn = c.nodeName;
            if (cn === "w:fldChar") {
              const t = c.getAttribute("w:fldCharType");
              if (t === "begin") fieldStack.push({ instr: "", phase: "instr", used: false });
              else if (t === "separate") {
                const f = fieldStack[fieldStack.length - 1];
                if (f) {
                  f.phase = "result";
                  if (/^\s*TOC\b/i.test(f.instr)) { tocActive++; f.toc = true; }
                  else if (/^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(f.instr) && !f.used) { f.used = true; emit(/^\s*PAGE/i.test(f.instr) ? '<span class="word-pagenum" contenteditable="false" data-fmt="simple">1</span>' : "\uE000N\uE000"); } // campo sem texto de resultado (como o gerado pela biblioteca docx)
                }
              }
              else if (t === "end") { const f = fieldStack.pop(); if (f?.toc) tocActive = Math.max(0, tocActive - 1); }
              continue;
            }
            if (cn === "w:instrText") { const f = fieldStack[fieldStack.length - 1]; if (f) f.instr += c.textContent; continue; }
            const f = fieldStack[fieldStack.length - 1];
            if (f && f.phase === "instr") continue;
            if (f && f.phase === "result" && /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.test(f.instr)) {
              if (!f.used) { f.used = true; emit(/^\s*PAGE/i.test(f.instr) ? '<span class="word-pagenum" contenteditable="false" data-fmt="simple">1</span>' : "\uE000N\uE000"); }
              continue;
            }
            const link = st.link || (f && f.phase === "result" && (/HYPERLINK\s+"([^"]+)"/i.exec(f.instr)?.[1] || (/\\l\s+"([^"]+)"/i.exec(f.instr)?.[1] ? "#" + /\\l\s+"([^"]+)"/i.exec(f.instr)[1] : null))) || null;
            const safeLink = link && isSafeHref(link) ? link : null;
            if (cn === "w:t" || cn === "w:delText") { plain += c.textContent; emit(wrapRun(c.textContent, eff, base, { link: safeLink })); if (safeLink && !firstAnchor) firstAnchor = safeLink; }
            else if (cn === "w:tab" || cn === "w:ptab") { hasTab = true; plain += "\t"; emit(wrapRun("\t", eff, base, { link: safeLink })); }
            else if (cn === "w:noBreakHyphen") emit("-");
            else if (cn === "w:br") { const t = c.getAttribute("w:type"); if (t === "page") push("PB"); else if (t !== "column") { plain += "\n"; emit("<br>"); } }
            else if (cn === "w:footnoteReference" || cn === "w:endnoteReference") {
              const kind = cn === "w:footnoteReference" ? "foot" : "end";
              const id = c.getAttribute("w:id");
              const nn = noteXml[kind][id];
              if (nn) {
                const idx = notes[kind].length + 1;
                const html = kids(nn).filter((x) => x.nodeName === "w:p").map((pp) => inline({ ...ctx, noteMode: true }, pp, {}, textW).chunks.filter((x) => x !== "PB").join("")).join("<br>");
                notes[kind].push({ idx, html });
                emit(kind === "foot" ? `<sup class="word-footnote-ref" contenteditable="false" data-fn="${idx}">${idx}</sup>` : `<sup class="word-endnote-ref" data-en="${idx}" contenteditable="false">${toRoman(idx)}</sup>`);
              }
            } else if (cn === "w:drawing" || cn === "w:pict" || cn === "w:object") {
              const tx = c.getElementsByTagName("w:txbxContent")[0];
              if (tx && !c.getElementsByTagName("a:blip")[0]) { warnings.add("caixas de texto viram parágrafos comuns após o parágrafo de origem"); pending.push(...kids(tx)); continue; }
              const dr = c.getElementsByTagName("wp:inline")[0] || c.getElementsByTagName("wp:anchor")[0] || c;
              const h = imgHtml(ctx, dr.nodeName.startsWith("wp:") ? dr : c, textW);
              emit(h);
              if (c.getElementsByTagName("wps:wsp")[0] && !tx) warnings.add("formas e SmartArt não são importados");
            }
          }
        } else if (n === "w:hyperlink") {
          const rid = ch.getAttribute("r:id"), anchor = ch.getAttribute("w:anchor");
          const href = rid && ctx.rels[rid]?.external ? ctx.rels[rid].target : anchor ? "#" + anchor : null;
          visit(ch, { ...st, link: href && isSafeHref(href) ? href : null });
        } else if (n === "w:ins" || n === "w:moveTo") visit(ch, { ...st, ins: true });
        else if (n === "w:del" || n === "w:moveFrom") visit(ch, { ...st, del: true });
        else if (n === "w:fldSimple") {
          const instr = ch.getAttribute("w:instr") || "";
          if (/^\s*PAGE\b/i.test(instr)) push('<span class="word-pagenum" contenteditable="false" data-fmt="simple">1</span>');
          else if (/^\s*(NUMPAGES|SECTIONPAGES)\b/i.test(instr)) push("\uE000N\uE000");
          else { const m = /HYPERLINK\s+"([^"]+)"/i.exec(instr); visit(ch, { ...st, link: m && isSafeHref(m[1]) ? m[1] : st.link }); }
        } else if (n === "w:smartTag" || n === "w:sdt" || n === "w:sdtContent" || n === "w:customXml") visit(n === "w:sdt" ? child(ch, "w:sdtContent") || ch : ch, st);
        else if (n === "mc:AlternateContent") visit(child(ch, "mc:Choice") || child(ch, "mc:Fallback") || ch, st);
        else if (n === "w:bookmarkStart") { const nm = ch.getAttribute("w:name"); if (nm && !firstBookmark && nm !== "_GoBack") firstBookmark = nm; if (nm && nm !== "_GoBack") push(`<span id="${esc(nm)}"></span>`); }
        else if (n === "w:commentRangeStart") { const id = ch.getAttribute("w:id"); if (commentText[id] !== undefined) { openCm.push(id); push(`<span class="word-comment-anchor" data-cid="cm${esc(id)}">`); if (!comments.find((c2) => c2.id === "cm" + id)) comments.push({ id: "cm" + id, text: commentText[id] }); } }
        else if (n === "w:commentRangeEnd") { const id = ch.getAttribute("w:id"); const i = openCm.indexOf(id); if (i >= 0) { openCm.splice(i, 1); push("</span>"); } }
        else if (n === "m:oMath" || n === "m:oMathPara") { const t = Array.from(ch.getElementsByTagName("m:t")).map((x) => x.textContent).join(""); if (t) { plain += t; push(`<i>${escText(t)}</i>`); warnings.add("equações viram texto simples"); } }
      }
    };
    visit(p, {});
    for (let i = 0; i < openCm.length; i++) push("</span>");
    return { chunks, plain, hasTab, firstAnchor, firstBookmark, pending };
  };

  const blockStyle = (eff, isList, tag) => {
    const st = [];
    const jc = { center: "center", right: "right", end: "right", both: "justify", distribute: "justify" }[eff.jc];
    if (jc) st.push(`text-align:${jc}`);
    if (!isList) {
      if (eff.indL) st.push(`margin-left:${fmtNum(ptOf(eff.indL))}pt`);
      if (eff.indR) st.push(`margin-right:${fmtNum(ptOf(eff.indR))}pt`);
      if (eff.first) st.push(`text-indent:${fmtNum(ptOf(eff.first))}pt`);
    }
    st.push(`margin-top:${fmtNum(ptOf(eff.before || 0))}pt`, `margin-bottom:${fmtNum(ptOf(eff.after || 0))}pt`);
    if (eff.line) { if (eff.lineRule === "auto") st.push(`line-height:${fmtNum(eff.line / 240)}`); else st.push(`line-height:${fmtNum(ptOf(eff.line))}pt`); }
    if (eff.shd) st.push(`background-color:#${eff.shd}`);
    for (const [side, css] of eff.bdr || []) st.push(css === "none" ? `border-${side}:none` : `border-${side}:${css};padding-${side}:2px`);
    return st;
  };
  const baseFontCss = (r, forceAll) => {
    const st = [];
    const fam = (r.font || "").toLowerCase();
    if (r.font && (forceAll || fam !== EDITOR_FONT)) st.push(`font-family:'${r.font.replace(/'/g, "")}'`);
    if (r.sz && (forceAll || r.sz !== EDITOR_SIZE)) st.push(`font-size:${fmtNum(r.sz)}pt`);
    if (r.color && r.color !== "auto" && (forceAll || r.color !== "000000")) st.push(`color:#${r.color}`);
    if (forceAll) { st.push(`font-weight:${r.b ? 700 : 400}`); if (r.i) st.push("font-style:italic"); else st.push("font-style:normal"); }
    else { if (r.b) st.push("font-weight:700"); if (r.i) st.push("font-style:italic"); }
    if (r.u) st.push("text-decoration:underline");
    return st;
  };

  // lista aberta (pilha) — contínua entre parágrafos consecutivos
  const makeListState = () => ({ stack: [] });
  const closeLists = (ls, n, out) => { while (ls.stack.length > n) { const t = ls.stack.pop(); out.push(`</li></${t.tag}>`); } };

  const paragraph = (ctx, p, out, ls, tblStyleId, textW, nbr) => {
    const pPr = child(p, "w:pPr");
    const sid = wv(child(pPr, "w:pStyle")) || defaultPStyle;
    const sname = styleName(sid);
    const tbl = tblStyleId ? styles[tblStyleId] : null;
    const tblChain = tbl ? chain(tblStyleId) : [];
    const baseP = merge(docP, merge(...tblChain.map((s) => s.p)), styleP(sid), parsePPr(pPr));
    const baseR = merge(docR, merge(...tblChain.map((s) => s.r)), styleR(sid), parseRPr(child(pPr, "w:rPr"), theme));
    // quebra de seção terminando neste parágrafo
    const sect = child(pPr, "w:sectPr");
    const inl = inline(ctx, p, baseR, textW);
    const isToc = tocActive > 0 || /^(toc|sumário|sumario|índice|indice)\s*\d/.test(sname);
    if (isToc && !ctx.noteMode) {
      const text = inl.plain.replace(/\t?\s*\d+\s*$/, "").replace(/\t/g, " ").trim();
      const pgm = /\t\s*(\d+|[ivxlcdm]+)\s*$/i.exec(inl.plain);
      const lvl = parseInt(/(\d+)\s*$/.exec(sname)?.[1] || "1", 10);
      if (text) { if (!tocEntries.length) out.push("\uE002TOC\uE002"); tocEntries.push({ text, pg: pgm ? pgm[1] : "", level: Math.min(3, lvl), href: inl.firstAnchor || (inl.firstBookmark ? "#" + inl.firstBookmark : "") }); }
      if (sect) pushSection(out, sect, ls);
      return;
    }
    const hm = /^(?:heading|título|titulo)\s*(\d)/.exec(sname);
    let level = hm ? Math.min(6, +hm[1]) : (baseP.outline !== undefined && baseP.outline < 6 && !baseP.numId ? baseP.outline + 1 : 0);
    const isTitle = sname === "title" || sname === "título" || sname === "titulo";
    const isList = !!baseP.numId && baseP.numId !== "0" && !level;
    if (!isList) closeLists(ls, 0, out);
    if (baseP.pbb) out.push(PB_HTML);
    // espaçamento contextual: entre parágrafos do mesmo estilo (ex.: itens de lista) o espaço antes/depois não vale
    if (baseP.ctx && nbr) { baseP.before = nbr.prev === sid ? 0 : baseP.before; baseP.after = nbr.next === sid ? 0 : baseP.after; }
    const bodyStyle = blockStyle(baseP, isList);
    const fontStyle = baseFontCss(baseR, !!level || isTitle);
    const tabCss = inl.hasTab ? ";white-space:pre-wrap;tab-size:1.27cm" : "";
    const styleAttr = (extraSt) => { const st = [...bodyStyle, ...fontStyle].join(";") + tabCss + (extraSt || ""); return st ? ` style="${st.replace(/^;/, "")}"` : ""; };
    // divide em quebras de página internas
    const parts = [[]];
    for (const c of inl.chunks) { if (c === "PB") parts.push([]); else parts[parts.length - 1].push(c); }
    parts.forEach((chs, idx) => {
      let content = chs.join("");
      const hasText = /[^<>\s]/.test(content.replace(/<[^>]*>/g, "").replace(/&nbsp;|\u00a0/g, " ")) || /<img|word-pagenum|<br|<span id=/.test(content);
      if (idx > 0) out.push(PB_HTML);
      if (idx > 0 && !hasText) return; // continuação vazia depois da quebra
      if (!content) content = "<br>";
      if (isList && idx === 0) {
        const il = baseP.ilvl || 0, info = lvInfo(baseP.numId, il);
        closeLists(ls, il + 1, out);
        const top = ls.stack[il];
        const cnt = (listCounters[baseP.numId] ||= {});
        if (top && top.numId === baseP.numId) out.push("</li>");
        else {
          if (top) closeLists(ls, il, out);
          while (ls.stack.length < il) { out.push("<ul>"); ls.stack.push({ tag: "ul", numId: null }); out.push("<li style=\"list-style-type:none\">"); }
          const startAt = cnt[il] !== undefined ? cnt[il] + 1 : info.start;
          out.push(`<${info.ordered ? "ol" : "ul"}${info.ordered && startAt !== 1 ? ` start="${startAt}"` : ""} style="list-style-type:${info.type}">`);
          ls.stack.push({ tag: info.ordered ? "ol" : "ul", numId: baseP.numId });
        }
        cnt[il] = cnt[il] !== undefined ? cnt[il] + 1 : info.start; for (const k of Object.keys(cnt)) if (+k > il) delete cnt[k];
        out.push(`<li${styleAttr()}>${content}`);
        return;
      }
      closeLists(ls, 0, out);
      const id = inl.firstBookmark && level ? ` id="${esc(inl.firstBookmark)}"` : "";
      if (id) content = content.replace(`<span id="${esc(inl.firstBookmark)}"></span>`, ""); // o id vai no próprio título (sem id duplicado)
      if (level) out.push(`<h${level}${id}${styleAttr()}>${content}</h${level}>`);
      else if (isTitle) out.push(`<h1 class="word-title"${styleAttr()}>${content}</h1>`);
      else out.push(`<p${styleAttr()}>${content}</p>`);
    });
    for (const x of inl.pending) { if (x.nodeName === "w:p") paragraph(ctx, x, out, ls, tblStyleId, textW); }
    if (sect) pushSection(out, sect, ls);
  };

  const sections = []; // sectPr em ordem
  const pushSection = (out, sect, ls) => { closeLists(ls, 0, out); sections.push(sect); out.push(`\uE001SEC${sections.length - 1}\uE001`); };

  const table = (ctx, tbl, out, textW) => {
    const tp = child(tbl, "w:tblPr");
    const tsid = wv(child(tp, "w:tblStyle")) || defaultTStyle;
    const tchain = chain(tsid);
    const grid = children(child(tbl, "w:tblGrid"), "w:gridCol").map((g) => num(g.getAttribute("w:w")) || 0);
    const gsum = grid.reduce((a, b) => a + b, 0);
    const bordersEl = child(tp, "w:tblBorders");
    const borderOf = (side) => { const b = child(bordersEl, "w:" + side); if (b) return borderCss(b); for (let i = tchain.length - 1; i >= 0; i--) { const sb = child(tchain[i].tblBorders, "w:" + side); if (sb) return borderCss(sb); } return null; };
    const outer = ["top", "left", "bottom", "right"].map(borderOf), inner = ["insideH", "insideV"].map(borderOf);
    const anyBorder = [...outer, ...inner].some((x) => x && x !== "none") || Array.from(tbl.getElementsByTagName("w:tcBorders")).some((b) => kids(b).some((s) => borderCss(s) && borderCss(s) !== "none"));
    const cellBorder = inner[0] && inner[0] !== "none" ? inner[0] : outer[0] && outer[0] !== "none" ? outer[0] : "1px solid #000";
    const tblW = child(tp, "w:tblW"); const tw = num(tblW?.getAttribute("w:w")), tt = tblW?.getAttribute("w:type");
    let widthCss = "";
    if (tt === "pct" && tw) widthCss = `width:${fmtNum(tw / 50)}%`;
    else if (gsum && textW) widthCss = gsum >= textW * 0.98 ? "width:100%" : `width:${fmtNum((gsum / textW) * 100)}%`;
    const jcT = wv(child(tp, "w:jc")); if (jcT === "center") widthCss += ";margin-left:auto;margin-right:auto";
    const fixed = wv(child(tp, "w:tblLayout")) === "fixed" || child(tp, "w:tblLayout")?.getAttribute("w:type") === "fixed";
    const rows = children(tbl, "w:tr");
    const first = rows[0]; const headerFirst = !!child(child(first, "w:trPr"), "w:tblHeader");
    // matriz de células com vMerge
    const spec = [];
    rows.forEach((tr, ri) => {
      let col = num(wv(child(child(tr, "w:trPr"), "w:gridBefore"))) || 0;
      const cells = [];
      for (const tc of children(tr, "w:tc")) {
        const tcPr = child(tc, "w:tcPr");
        const span = num(wv(child(tcPr, "w:gridSpan"))) || 1;
        const vm = child(tcPr, "w:vMerge"); const vmv = vm ? (vm.getAttribute("w:val") || "continue") : null;
        cells.push({ tc, tcPr, col, span, vm: vmv, rowspan: 1, skip: false });
        col += span;
      }
      spec.push(cells);
    });
    spec.forEach((cells, ri) => cells.forEach((c) => {
      if (c.vm === "continue") c.skip = true;
      else if (c.vm === "restart") { let k = ri + 1; while (k < spec.length) { const m = spec[k].find((x) => x.col === c.col && x.vm === "continue"); if (!m) break; c.rowspan++; k++; } }
    }));
    const html = [];
    html.push(`<table class="word-table${anyBorder ? "" : " word-table-noborder"}${headerFirst ? " word-table-repeatheader" : ""}${fixed ? " word-table-fixed" : ""}"${widthCss ? ` style="${widthCss}"` : ""}>`);
    if (gsum) html.push("<colgroup>" + grid.map((g) => `<col style="width:${fmtNum((g / gsum) * 100)}%">`).join("") + "</colgroup>");
    html.push("<tbody>");
    rows.forEach((tr, ri) => {
      const trH = child(child(tr, "w:trPr"), "w:trHeight"); const hv = num(trH?.getAttribute("w:val"));
      html.push(`<tr${hv ? ` style="height:${Math.round((hv / 20) * (96 / 72))}px"` : ""}>`);
      for (const c of spec[ri]) {
        if (c.skip) continue;
        const shd = child(c.tcPr, "w:shd")?.getAttribute("w:fill");
        const va = wv(child(c.tcPr, "w:vAlign"));
        const isHead = headerFirst && ri === 0;
        const tb = child(c.tcPr, "w:tcBorders");
        const st = [];
        if (shd && /^[0-9a-f]{6}$/i.test(shd)) st.push(`background-color:#${shd}`);
        if (isHead) st.push("font-weight:400"); // a classe de cabeçalho repetido deixaria a 1ª linha em negrito; o negrito real vem das tags <b>
        if (va === "center") st.push("vertical-align:middle"); else if (va === "bottom") st.push("vertical-align:bottom");
        if (anyBorder) {
          const bs = {};
          for (const s of ["top", "left", "bottom", "right"]) { const b = tb && child(tb, "w:" + s); const css = b ? borderCss(b) : null; if (css) bs[s] = css; }
          if (Object.keys(bs).length) { for (const s of ["top", "left", "bottom", "right"]) st.push(`border-${s}:${bs[s] || cellBorder}`); }
          else st.push(`border:${cellBorder}`);
        }
        const inner = [];
        const ls = makeListState();
        const cw = gsum && textW ? textW * (grid.slice(c.col, c.col + c.span).reduce((a, b) => a + b, 0) / gsum) : textW;
        convertBlocks(ctx, c.tc, inner, ls, tsid, cw);
        closeLists(ls, 0, inner);
        const body = inner.join("") || "<br>";
        html.push(`<td${c.span > 1 ? ` colspan="${c.span}"` : ""}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ""}${st.length ? ` style="${st.join(";")}"` : ""}>${body}</td>`);
      }
      html.push("</tr>");
    });
    html.push("</tbody></table>");
    out.push(html.join(""));
  };

  const convertBlocks = (ctx, parent, out, ls, tblStyleId, textW) => {
    const sibs = kids(parent);
    const styleOf = (e) => (e && e.nodeName === "w:p" ? wv(child(child(e, "w:pPr"), "w:pStyle")) || defaultPStyle : null);
    for (let si = 0; si < sibs.length; si++) {
      const el = sibs[si];
      const n = el.nodeName;
      if (n === "w:p") paragraph(ctx, el, out, ls, tblStyleId, textW, { prev: styleOf(sibs[si - 1]), next: styleOf(sibs[si + 1]) });
      else if (n === "w:tbl") { closeLists(ls, 0, out); table(ctx, el, out, textW); }
      else if (n === "w:sdt") { const c = child(el, "w:sdtContent"); if (c) convertBlocks(ctx, c, out, ls, tblStyleId, textW); }
      else if (n === "w:customXml" || n === "w:ins" || n === "w:moveTo") convertBlocks(ctx, el, out, ls, tblStyleId, textW);
    }
  };

  // ---- seção final + dimensões ----
  const bodyEl = docXml.getElementsByTagName("w:body")[0];
  const finalSect = child(bodyEl, "w:sectPr");
  const sectInfo = (s) => {
    const sz = child(s, "w:pgSz"), mg = child(s, "w:pgMar"), cols = child(s, "w:cols"), pn = child(s, "w:pgNumType");
    const w = num(sz?.getAttribute("w:w")) || 11906, h = num(sz?.getAttribute("w:h")) || 16838;
    const g = (a, d) => num(mg?.getAttribute("w:" + a)) ?? d;
    return {
      w, h, landscape: sz?.getAttribute("w:orient") === "landscape" || w > h,
      top: g("top", 1417), bottom: g("bottom", 1417), left: g("left", 1417), right: g("right", 1417), gutter: g("gutter", 0),
      cols: num(cols?.getAttribute("w:num")) || 1, colGap: num(cols?.getAttribute("w:space")) ?? 720,
      type: { nextPage: "nextpage", continuous: "continuous", evenPage: "evenpage", oddPage: "oddpage" }[wv(child(s, "w:type"))] || "nextpage",
      pgFmt: { lowerRoman: "lower-roman", upperRoman: "upper-roman" }[pn?.getAttribute("w:fmt")] || "", pgStart: num(pn?.getAttribute("w:start")),
      titlePg: !!child(s, "w:titlePg"), sect: s,
    };
  };
  // a 1ª seção do documento é a do primeiro sectPr em ordem de leitura (o final só vale para a última)
  const allSects = Array.from(docXml.getElementsByTagName("w:sectPr")).filter((s) => s.parentNode.nodeName === "w:pPr" || s === finalSect);
  const firstSect = allSects[0] || finalSect;
  const first = firstSect ? sectInfo(firstSect) : sectInfo(null);
  const textW0 = Math.max(1000, first.w - first.left - first.right);

  const ctxBody = { rels, partDir: "word/" };
  const outBody = [];
  const bodyLs = makeListState();
  convertBlocks(ctxBody, bodyEl, outBody, bodyLs, null, textW0);
  closeLists(bodyLs, 0, outBody);
  let bodyHtml = outBody.join("") || "<p><br></p>";

  // sumário (campo TOC) -> bloco .word-toc do editor
  if (tocEntries.length) {
    const entries = tocEntries.map((e) => `<a class="word-toc-entry word-toc-level${e.level}" href="${esc(e.href || "#")}" data-pg="${esc(e.pg)}"><span class="t">${escText(e.text)}</span>${e.pg ? `<span class="l"></span><span class="p">${esc(e.pg)}</span>` : ""}</a>`).join("");
    bodyHtml = bodyHtml.replace("\uE002TOC\uE002", `<div class="word-toc" contenteditable="false"><div class="word-toc-head"><b>Sumário</b><button type="button" class="word-toc-refresh">Atualizar sumário</button></div><div class="word-toc-body">${entries}</div></div>`);
    warnings.add("o sumário foi importado como o editor entende (use “Atualizar sumário” para recalcular)");
  }
  // seções: quebras + colunas
  const secInfos = [...sections.map(sectInfo)];
  if (finalSect) secInfos.push(sectInfo(finalSect));
  const segs = bodyHtml.split(/\uE001SEC\d+\uE001/);
  let merged = "";
  segs.forEach((seg, i) => {
    const info = secInfos[i];
    const wrap = info && info.cols > 1 && /\S/.test(seg) ? `<div class="word-columns" style="column-count:${info.cols};column-gap:${fmtNum(ptOf(info.colGap) * (96 / 72))}px">${seg}</div>` : seg;
    merged += wrap;
    if (i < segs.length - 1) {
      const nx = secInfos[i + 1] || info;
      const data = [`data-section="${nx.type}"`];
      if (nx.pgFmt) data.push(`data-pgfmt="${nx.pgFmt}"`);
      if (nx.pgStart !== undefined) data.push(`data-pgrestart="1" data-pgstart="${nx.pgStart}"`);
      merged += `<div class="word-page-break word-section-break" ${data.join(" ")} contenteditable="false"><span>${SEC_LABEL[nx.type]}</span></div>`;
    }
  });
  if (secInfos.some((s) => s.cols > 1)) warnings.add("colunas importadas por trecho (bloco único para a paginação)");
  bodyHtml = merged.replace(/\uE000N\uE000/g, "1");

  // notas
  if (notes.foot.length) bodyHtml += `<div class="word-footnotes" contenteditable="false"><hr class="word-footnotes-rule"/><ol class="word-footnotes-list">${notes.foot.map((n) => `<li data-fn="${n.idx}">${n.html}</li>`).join("")}</ol></div>`;
  if (notes.end.length) bodyHtml += `<div class="word-endnotes" contenteditable="false"><hr class="word-footnotes-rule"/><b>Notas de Fim</b><ol class="word-endnotes-list" type="i">${notes.end.map((n) => `<li data-en="${n.idx}">${n.html}</li>`).join("")}</ol></div>`;

  // ---- cabeçalhos e rodapés da 1ª seção ----
  const bands = [];
  // o editor tem uma só faixa para o documento: usa a primeira seção que define cabeçalho/rodapé (as seguintes herdam da anterior no Word)
  const hfSect = allSects.find((x) => children(x, "w:headerReference").length || children(x, "w:footerReference").length) || firstSect;
  if (hfSect) {
    for (const [tag, cls] of [["w:headerReference", "word-header-band"], ["w:footerReference", "word-footer-band"]]) {
      for (const ref of children(hfSect, tag)) {
        const type = ref.getAttribute("w:type") || "default";
        const rid = ref.getAttribute("r:id"); const target = rels[rid]?.target; if (!target) continue;
        const path = resolvePath("word/", target);
        const part = await partDoc(zip, path);
        if (!part) continue;
        const prels = relsOf(await partDoc(zip, path.replace(/([^/]+)$/, "_rels/$1.rels")));
        const out = [];
        const ls = makeListState();
        convertBlocks({ rels: prels, partDir: path.replace(/[^/]+$/, "") }, part.documentElement, out, ls, null, textW0);
        closeLists(ls, 0, out);
        const SP = '(?:<span[^>]*>)?', SPC = '(?:<\\/span>)?'; // o texto ao redor do campo pode vir dentro de <span> de formatação
        const PN = '<span class="word-pagenum"[^>]*>1<\\/span>', TOT = '\\uE000N\\uE000';
        let html = out.join("")
          .replace(new RegExp(`${SP}Página\\s*${SPC}\\s*${PN}${SP}\\s*de\\s*${SPC}\\s*${TOT}`, "gi"), '<span class="word-pagenum" contenteditable="false" data-fmt="labelof">Página 1 de N</span>')
          .replace(new RegExp(`${PN}${SP}\\s*de\\s*${SPC}\\s*${TOT}`, "gi"), '<span class="word-pagenum" contenteditable="false" data-fmt="of">1 de N</span>')
          .replace(/\uE000N\uE000/g, "1");
        if (!/\S/.test(html.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, "")) && !/<img|word-pagenum/.test(html)) continue; // faixa vazia
        const variant = type === "first" ? (hfSect && child(hfSect, "w:titlePg") ? "-first" : null) : type === "even" ? (evenOdd ? "-even" : null) : "";
        if (variant === null) continue;
        bands.push({ header: cls === "word-header-band", html: `<div class="${cls}${variant}">${html}</div>` });
      }
    }
  }
  const headerHtml = bands.filter((b) => b.header).map((b) => b.html).join("");
  const footerHtml = bands.filter((b) => !b.header).map((b) => b.html).join("");

  // ---- página ----
  const cmOf = (tw) => Math.round((tw / 567) * 1000) / 1000; // 1 cm = 567 twips
  const wcm = cmOf(Math.min(first.w, first.h)), hcm = cmOf(Math.max(first.w, first.h));
  let pageKey = "a4", best = 1e9;
  for (const [k, v] of Object.entries(PAGE_SIZES)) { const d = Math.abs(v.cm[0] - wcm) + Math.abs(v.cm[1] - hcm); if (d < best) { best = d; pageKey = k; } }
  if (best > 0.6) { pageKey = "a4"; warnings.add("tamanho de papel personalizado foi trocado pelo A4"); }
  const meta = { mt: cmOf(first.top), mb: cmOf(first.bottom) };
  if (first.gutter) meta.gutter = cmOf(first.gutter);
  const metaHtml = `<div class="word-page-meta" contenteditable="false" data-booklayout="${esc(JSON.stringify(meta))}"${comments.length ? ` data-comments="${esc(JSON.stringify(comments))}"` : ""}></div>`;

  if (docXml.getElementsByTagName("w:sectPr").length > 1 && secInfos.slice(1).some((s) => s.w !== first.w || s.h !== first.h || s.landscape !== first.landscape)) warnings.add("seções com papel/orientação diferentes usam as configurações da primeira seção");
  const html = (metaHtml + headerHtml + bodyHtml + footerHtml).replace(/\uE000N\uE000/g, "1");
  return {
    html, title: "", page_size: pageKey, orientation: first.landscape ? "paisagem" : "retrato", margins: "normal",
    margin_left: cmOf(first.left + 0), margin_right: cmOf(first.right + 0), warnings: Array.from(warnings),
  };
}
