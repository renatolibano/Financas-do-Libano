import { jsPDF } from "jspdf";
import JSZip from "jszip";
import {
  Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell,
  HeadingLevel, AlignmentType, LevelFormat, WidthType, PageBreak, PageOrientation,
  VerticalAlign, BorderStyle, Header, Footer, PageNumber,
  Math as DocxMath, MathRun, MathFraction, MathRadical, MathSuperScript, MathSubScript, MathSubSuperScript, MathSum, MathIntegral,
  MathRoundBrackets, MathSquareBrackets, MathCurlyBrackets, MathAngledBrackets, MathFunction, MathLimitLower, MathLimitUpper,
  SimpleField, TabStopType, LeaderType, NumberFormat, SectionType,
  Bookmark, InternalHyperlink, ExternalHyperlink, Tab, LineRuleType, InsertedTextRun, DeletedTextRun, CommentRangeStart, CommentRangeEnd, CommentReference, FootnoteReferenceRun, ShadingType,
} from "docx";
import { parseEquation, toLinear } from "./wordMath";
import { PAGE_SIZES } from "./wordPageSizes";
import { buildPageLabeler } from "./wordSections";

// ---------------------------------------------------------------------------
// Exportação do "Word" (Área de Estudos) como .docx de verdade (preserva
// negrito/itálico/cor/alinhamento/listas/tabelas/imagens) ou como PDF rápido
// (só texto, igual ao downloadNotePdf em notesPdf.js — mesmo nível de
// simplicidade já aceito ali). Tudo roda no navegador: nenhum arquivo passa
// por servidor nenhum pra ser gerado, então não gasta egress além do próprio
// download final.

export const safeFileName = (title) =>
  (title || "documento").trim().replace(/[^\p{L}\p{N}\-_ ]+/gu, "").replace(/\s+/g, "_").slice(0, 60) || "documento";

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Conversão de cor: o navegador normaliza qualquer cor aplicada via
// execCommand (mesmo passada como "#ff5c5c") para "rgb(255, 92, 92)" no
// style computado. docx e jsPDF precisam de hex/decimal, não de "rgb(...)".
function rgbToHex(c) {
  if (!c) return null;
  c = c.trim();
  if (c.startsWith("#")) return c.replace("#", "").slice(0, 6).padStart(6, "0");
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return null;
  return [1, 2, 3].map((i) => parseInt(m[i], 10).toString(16).padStart(2, "0")).join("");
}
function hexToRgb(hex) {
  if (!hex) return [0, 0, 0];
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function pxOrPtToPt(v) {
  const n = parseFloat(v);
  if (!n) return null;
  if (v.endsWith("pt")) return Math.round(n);
  if (v.endsWith("px")) return Math.round(n * 0.75);
  return Math.round(n);
}
// docx só aceita nomes de cor pré-definidos pra marca-texto (highlight), não
// hex livre — aproxima pela cor mais próxima da nossa paleta de marca-texto.
const HILITE_HEX_TO_DOCX = {
  ffe066: "yellow", a9e6a0: "green", a9d4ff: "cyan", e2b6ff: "magenta", ffb3ab: "red",
};

// Layout de livro (margem superior/inferior, medianiz, margens espelhadas) guardado no marcador word-page-meta.
function contentWidthTwips(doc, book) {
  const cmT = (cm) => Math.round(cm * 566.9291339);
  const sz = PAGE_SIZES[doc.page_size] || PAGE_SIZES.a4;
  const pw = doc.orientation === "paisagem" ? sz.cm[1] : sz.cm[0];
  const m = MARGIN_TWIPS[doc.margins] || MARGIN_TWIPS.normal;
  const l = doc.margin_left != null ? cmT(doc.margin_left) : m;
  const r = doc.margin_right != null ? cmT(doc.margin_right) : m;
  return cmT(pw) - l - r - (book.gutter ? cmT(book.gutter) : 0);
}
function readBookLayout(html) {
  try {
    const d = document.createElement("div");
    d.innerHTML = html || "";
    const raw = d.querySelector(".word-page-meta")?.dataset?.booklayout;
    const o = raw ? JSON.parse(raw) : {};
    const n = (v) => (v === "" || v == null || Number.isNaN(Number(v)) ? null : Math.max(0, Number(v)));
    return { pghide: !!o.pghide, mt: n(o.mt), mb: n(o.mb), gutter: n(o.gutter), mirror: !!o.mirror, pgfmt: o.pgfmt === "lower-roman" || o.pgfmt === "upper-roman" ? o.pgfmt : "", pgstart: n(o.pgstart) ? Math.floor(n(o.pgstart)) : null };
  } catch { return { pghide: false, mt: null, mb: null, gutter: null, mirror: false, pgfmt: "", pgstart: null }; }
}
function parseFirstLine(el) {
  const m = /^(-?[\d.]+)(cm|px|pt|in|em)$/.exec((el.style?.textIndent || "").trim());
  if (!m) return undefined;
  const v = parseFloat(m[1]) * ({ cm: 566.93, px: 15, pt: 20, in: 1440, em: 240 })[m[2]];
  return v > 0 ? Math.round(v) : undefined;
}
// px/pt/cm/in/em -> twips (1/20 pt). "0", "0px" -> 0; auto/%/vazio -> undefined.
function toTwips(v) {
  const m = /^(-?[\d.]+)(cm|px|pt|in|em|mm)?$/.exec((v || "").trim());
  if (!m) return undefined;
  const n = parseFloat(m[1]);
  if (!m[2]) return n === 0 ? 0 : undefined;
  return Math.round(n * ({ cm: 566.93, mm: 56.693, px: 15, pt: 20, in: 1440, em: 240 })[m[2]]);
}
// Espaçamento, recuos, entrelinha e sombreamento do parágrafo (o que o importador de .docx grava como estilo inline).
function parseParaFmt(el) {
  const st = el.style;
  if (!st) return undefined;
  const f = {};
  const set = (k, v) => { if (v !== undefined) f[k] = v; };
  set("left", toTwips(st.marginLeft)); set("right", toTwips(st.marginRight)); set("first", toTwips(st.textIndent));
  set("before", toTwips(st.marginTop)); set("after", toTwips(st.marginBottom));
  const lh = (st.lineHeight || "").trim();
  if (/^[\d.]+$/.test(lh)) { f.line = Math.round(parseFloat(lh) * 240); f.lineRule = LineRuleType.AUTO; }
  else if (lh) { const t = toTwips(lh); if (t) { f.line = t; f.lineRule = LineRuleType.EXACT; } }
  if (st.backgroundColor && st.backgroundColor !== "transparent") { const hx = rgbToHex(st.backgroundColor); if (hx) f.shade = hx; }
  return Object.keys(f).length ? f : undefined;
}
function paraOpts(b, noIndent) {
  const f = b.fmt || {};
  const o = { alignment: alignMap(b.align) };
  const ind = {};
  if (!noIndent) {
    if (f.left) ind.left = f.left;
    if (f.right) ind.right = f.right;
    if (f.first > 0) ind.firstLine = f.first; else if (f.first < 0) ind.hanging = -f.first;
    if (ind.firstLine === undefined && ind.hanging === undefined && b.firstLine) ind.firstLine = b.firstLine;
  }
  if (Object.keys(ind).length) o.indent = ind;
  const sp = {};
  if (f.before !== undefined) sp.before = f.before;
  if (f.after !== undefined) sp.after = f.after;
  if (f.line) { sp.line = f.line; sp.lineRule = f.lineRule; }
  if (Object.keys(sp).length) o.spacing = sp;
  if (f.shade) o.shading = { type: ShadingType.CLEAR, fill: f.shade, color: "auto" };
  return o;
}
function bandAlign(el) { const f = el.firstElementChild; return parseAlign(f && f.style && f.style.textAlign ? f : el); }

function parseAlign(el) {
  const a = el.style?.textAlign || "";
  if (a === "center") return "center";
  if (a === "right") return "right";
  if (a === "justify") return "justify";
  return "left";
}

// Percorre um nó (e filhos) acumulando formatação herdada, devolvendo uma
// lista plana de "runs" de texto já com bold/italic/underline/etc resolvidos.
export function collectRuns(node, ctx) {
  let runs = [];
  if (node.nodeType === Node.TEXT_NODE) {
    if (node.textContent) runs.push({ text: node.textContent, ...ctx });
    return runs;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return runs;
  if (node.classList?.contains("word-math") && node.dataset?.eq != null) { // equação estruturada: o MathML é só desenho
    runs.push({ text: node.dataset.eq, italic: true, math: { src: node.dataset.eq, fmt: node.dataset.fmt || "linear" } });
    return runs;
  }
  if (node.classList?.contains("word-field") && node.dataset?.code != null) { // campo: o texto é o resultado; o código vira campo do Word
    const fname = node.dataset.code.trim().split(/\s+/)[0].toUpperCase();
    // REF/PAGEREF/STYLEREF dependem de indicadores que o .docx não leva: saem como texto
    const wordField = !["REF", "PAGEREF", "STYLEREF"].includes(fname);
    runs.push({ ...ctx, text: node.querySelector(".wf-result")?.textContent || "", ...(wordField ? { field: { code: node.dataset.code } } : {}) });
    return runs;
  }
  if (node.classList?.contains("word-del") && !ctx._t) return runs; // trecho marcado como excluído (Controlar Alterações) — não sai na exportação (PDF/outros formatos)
  if (node.classList?.contains("word-pagenum")) { runs.push({ pageField: node.dataset.fmt || "label", ...ctx }); return runs; } // campo de número de página — vira campo dinâmico de verdade na exportação
  if (node.tagName === "BR") { runs.push({ text: "\n", ...ctx }); return runs; }
  if (node.tagName === "IMG") {
    const px = (v) => { const t = toTwips(v); return t ? Math.round(t / 15) : undefined; };
    let w = px(node.style?.width) || parseInt(node.getAttribute("width"), 10) || undefined, h = px(node.style?.height) || parseInt(node.getAttribute("height"), 10) || undefined;
    const nw = parseInt(node.dataset?.nw, 10), nh = parseInt(node.dataset?.nh, 10);
    if (!w && nw) w = nw;
    if (w && !h && nw && nh) h = Math.round(w * nh / nw);
    if (!w && !h && nw && nh) { w = nw; h = nh; }
    runs.push({ image: node.getAttribute("src"), alt: node.getAttribute("alt") || "", w, h });
    return runs;
  }
  if (ctx._t && node.tagName === "SPAN" && node.id && !node.textContent && !node.children.length) { runs.push({ bookmark: node.id }); return runs; }
  if (ctx._t && node.classList?.contains("word-footnote-ref")) { runs.push({ footnote: node.dataset.fn || node.textContent }); return runs; }
  if (ctx._t && node.classList?.contains("word-comment-anchor") && node.dataset?.cid) {
    runs.push({ commentStart: node.dataset.cid });
    Array.from(node.childNodes).forEach((child) => { runs = runs.concat(collectRuns(child, ctx)); });
    runs.push({ commentEnd: node.dataset.cid });
    return runs;
  }

  const next = { ...ctx };
  if (ctx._t && node.classList?.contains("word-ins")) next.ins = true;
  if (ctx._t && node.classList?.contains("word-del")) next.del = true;
  const tag = node.tagName;
  if (tag === "B" || tag === "STRONG") next.bold = true;
  if (tag === "I" || tag === "EM") next.italic = true;
  if (tag === "U") next.underline = true;
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") next.strike = true;
  if (tag === "SUP") next.sup = true;
  if (tag === "SUB") next.sub = true;
  if (tag === "A" && node.getAttribute("href")) next.link = node.getAttribute("href"); // usado pelos exportadores de wordFormats.js
  if (tag === "CODE" || tag === "TT" || tag === "KBD" || tag === "SAMP") next.code = true;
  const style = node.style;
  if (style) {
    if (style.color) next.color = rgbToHex(style.color) || next.color;
    if (style.backgroundColor && style.backgroundColor !== "transparent") next.highlight = rgbToHex(style.backgroundColor) || next.highlight;
    const fw = style.fontWeight;
    if (fw === "bold" || (fw && parseInt(fw, 10) >= 700)) next.bold = true;
    else if (fw === "normal" || (fw && parseInt(fw, 10) < 700)) next.bold = false; // negrito desligado de propósito (ex.: título que não é negrito no Word)
    if (style.fontStyle === "italic") next.italic = true;
    else if (style.fontStyle === "normal") next.italic = false;
    if (style.textTransform === "uppercase") next.caps = true;
    if (style.fontVariant === "small-caps" || style.fontVariantCaps === "small-caps") next.smallCaps = true;
    const td = style.textDecorationLine || style.textDecoration || "";
    if (td.includes("underline")) next.underline = true;
    if (td.includes("line-through")) next.strike = true;
    if (style.fontSize) next.fontSizePt = pxOrPtToPt(style.fontSize) || next.fontSizePt;
    if (style.fontFamily) next.font = style.fontFamily.split(",")[0].replace(/['"]/g, "").trim();
  }
  if (node.getAttribute?.("face")) next.font = node.getAttribute("face");
  if (node.getAttribute?.("color")) next.color = rgbToHex(node.getAttribute("color")) || next.color;

  Array.from(node.childNodes).forEach((child) => { runs = runs.concat(collectRuns(child, next)); });
  return runs;
}

function stripHtmlLocal(html) {
  const d = document.createElement("div");
  d.innerHTML = html || "";
  d.querySelectorAll(".word-del").forEach(n => n.remove()); // texto excluído (Controlar Alterações) não conta
  return d.textContent || "";
}

// Rasteriza um <img> src (svg/png/etc.) num PNG de w×h, usando um <canvas>
// escondido — usado pra achatar formas (SVG) e ajustes de imagem (filtro
// CSS) antes de exportar, já que .docx/PDF só sabem lidar com pixels.
function rasterizeToPng(src, w, h, { filter, opacity } = {}) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = w || im.naturalWidth;
      canvas.height = h || im.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (filter) ctx.filter = filter;
      if (opacity != null && opacity !== "") ctx.globalAlpha = parseFloat(opacity);
      ctx.drawImage(im, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    im.onerror = reject;
    im.src = src;
  });
}

// Prepara o HTML pra exportação: formas (SVG) viram PNG (senão não
// aparecem no .docx/PDF, que só entendem imagem raster), e imagens com
// ajuste de transparência/correção (filtro CSS, só visual em tela) são
// "achatadas" num PNG com o ajuste já aplicado nos pixels de verdade.
// Roda numa cópia do HTML — o documento na tela não é alterado.
async function preprocessExportHtml(html) {
  const container = document.createElement("div");
  container.innerHTML = html || "";
  container.querySelectorAll(".word-ink-layer").forEach(n => n.remove()); // tinta da aba Desenhar: só existe na tela/impressão

  for (const shape of Array.from(container.querySelectorAll(".word-shape"))) {
    const svg = shape.querySelector("svg");
    if (!svg) { shape.remove(); continue; }
    if (!svg.getAttribute("xmlns")) svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const w = parseInt(shape.style.width, 10) || 120, h = parseInt(shape.style.height, 10) || 90;
    const svgUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(svg));
    try {
      const png = await rasterizeToPng(svgUrl, w, h);
      const img = document.createElement("img");
      img.src = png;
      if (shape.style.float) img.style.float = shape.style.float;
      if (shape.style.margin) img.style.margin = shape.style.margin;
      shape.replaceWith(img);
    } catch { shape.remove(); }
  }

  // tamanho natural das imagens (o HTML é reanalisado fora da página, onde as imagens não carregam) para exportar com as proporções certas
  for (const img of Array.from(container.querySelectorAll("img"))) {
    if (!/^data:image\//.test(img.getAttribute("src") || "")) continue;
    try {
      const probe = await new Promise((res, rej) => { const el = new Image(); el.onload = () => res(el); el.onerror = rej; el.src = img.getAttribute("src"); });
      img.dataset.nw = String(probe.naturalWidth); img.dataset.nh = String(probe.naturalHeight);
    } catch { /* imagem inválida: segue sem dimensões */ }
  }
  for (const img of Array.from(container.querySelectorAll("img"))) {
    const filter = img.style.filter, opacity = img.style.opacity;
    if (!filter && !opacity) continue;
    try {
      img.src = await rasterizeToPng(img.src, null, null, { filter, opacity });
      img.style.filter = "";
      img.style.opacity = "";
    } catch { /* mantém a imagem original (sem o ajuste) se a rasterização falhar */ }
  }

  return container.innerHTML;
}

// Converte o HTML do documento numa lista de blocos normalizados, usada por
// AMBOS os exportadores (.docx e PDF) — evita duas implementações divergentes.
function parseBlocks(html, opts = {}) {
  const tracked = !!opts.tracked; // modo .docx: mantém alterações controladas, comentários e notas de rodapé como elementos reais
  const CR = (n) => collectRuns(n, tracked ? { _t: 1 } : {});
  const container = document.createElement("div");
  container.innerHTML = html || "";
  const blocks = [];
  let sink = blocks; // destino dos blocos (as células de tabela usam uma lista própria)
  const footnoteDefs = {}, comments = [];
  const bookmarkIds = new Set();
  let header = null, headerFirst = null, footer = null, footerFirst = null, headerEven = null, footerEven = null;
  // cabeçalho/rodapé próprios de uma seção (faixa marcada com data-secband, na posição da seção): índice da seção (0 = 1ª) -> faixa
  let secIdx = 0;
  const secHeaders = {}, secFooters = {};

  const pushParagraphLike = (el, type = "paragraph", extra = {}) => {
    if (tracked && el.id && /^H[1-6]$/.test(el.tagName)) bookmarkIds.add(el.id);
    sink.push({ type, align: parseAlign(el), firstLine: parseFirstLine(el), fmt: parseParaFmt(el), runs: (tracked && el.id && /^H[1-6]$/.test(el.tagName) ? [{ bookmark: el.id }] : []).concat(CR(el)), ...extra });
  };

  const walkListItems = (listEl, ordered, level = 0) => {
    Array.from(listEl.children).forEach((li) => {
      if (li.tagName !== "LI") return;
      const nestedList = li.querySelector(":scope > ul, :scope > ol");
      const runs = [];
      Array.from(li.childNodes).forEach((ch) => {
        if (ch.nodeType === Node.ELEMENT_NODE && (ch.tagName === "UL" || ch.tagName === "OL")) return;
        runs.push(...CR(ch));
      });
      sink.push({ type: "list", ordered, level, runs, align: parseAlign(li), fmt: parseParaFmt(li) });
      if (nestedList) walkListItems(nestedList, nestedList.tagName === "OL", level + 1);
    });
  };

  const cellBorders = (td) => {
    const o = {};
    for (const [k, side] of [["Top", "top"], ["Left", "left"], ["Bottom", "bottom"], ["Right", "right"]]) {
      const sty = td.style["border" + k + "Style"], w = parseFloat(td.style["border" + k + "Width"]);
      if (sty === "none" || (!sty && w === 0)) o[side] = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
      else if (sty) o[side] = { style: sty === "dashed" ? BorderStyle.DASHED : sty === "dotted" ? BorderStyle.DOTTED : sty === "double" ? BorderStyle.DOUBLE : BorderStyle.SINGLE, size: Math.max(2, Math.round((w || 1) * 6)), color: (rgbToHex(td.style["border" + k + "Color"]) || "000000").replace("#", "") };
    }
    return Object.keys(o).length ? o : undefined;
  };
  const walkTable = (tableEl) => {
    const cols = Array.from(tableEl.querySelectorAll(":scope > colgroup > col")).map((c) => parseFloat(c.style.width)).filter((n) => n > 0);
    const rows = Array.from(tableEl.querySelectorAll("tr")).filter((tr) => tr.closest("table") === tableEl).map((tr) =>
      Array.from(tr.children).map((td) => {
        const saved = sink; sink = [];
        const blockKids = Array.from(td.children).filter((c) => /^(P|DIV|H[1-6]|UL|OL|TABLE|BLOCKQUOTE)$/.test(c.tagName));
        if (blockKids.length && Array.from(td.childNodes).every((n) => n.nodeType !== 3 || !n.textContent.trim() || true)) {
          Array.from(td.childNodes).forEach((n) => {
            if (n.nodeType === 3) { if (n.textContent.trim()) sink.push({ type: "paragraph", align: "left", runs: [{ text: n.textContent }] }); }
            else if (n.nodeType === 1) emitBlock(n);
          });
        } else sink.push({ type: "paragraph", align: parseAlign(td), runs: CR(td) });
        const cellBlocks = sink; sink = saved;
        return {
          text: stripHtmlLocal(td.innerHTML).trim(),
          blocks: cellBlocks,
          colspan: parseInt(td.getAttribute("colspan") || "1", 10),
          rowspan: parseInt(td.getAttribute("rowspan") || "1", 10),
          shading: td.style.backgroundColor ? rgbToHex(td.style.backgroundColor) : null,
          valign: td.style.verticalAlign || null,
          borders: cellBorders(td),
        };
      })
    );
    const wpct = /%$/.test(tableEl.style.width || "") ? parseFloat(tableEl.style.width) : 100;
    if (rows.length) sink.push({ type: "table", rows, cols, widthPct: wpct, center: tableEl.style.marginLeft === "auto" && tableEl.style.marginRight === "auto", repeatHeader: tableEl.classList.contains("word-table-repeatheader"), noBorder: tableEl.classList.contains("word-table-noborder") || tableEl.dataset.tstyle === "none" });
  };

  const emitBlock = (el) => {
    switch (el.tagName) {
      case "H1": pushParagraphLike(el, "heading", { level: 1, title: el.classList.contains("word-title") }); break;
      case "H2": pushParagraphLike(el, "heading", { level: 2 }); break;
      case "H3": pushParagraphLike(el, "heading", { level: 3 }); break;
      case "H4": pushParagraphLike(el, "heading", { level: 4 }); break;
      case "H5": pushParagraphLike(el, "heading", { level: 5 }); break;
      case "H6": pushParagraphLike(el, "heading", { level: 6 }); break;
      case "BLOCKQUOTE": pushParagraphLike(el, "quote"); break;
      case "UL": walkListItems(el, false); break;
      case "OL": walkListItems(el, true); break;
      case "TABLE": walkTable(el); break;
      case "IMG": { const r = collectRuns(el, {})[0]; sink.push(sink === blocks && r ? { type: "image", src: r.image, w: r.w, h: r.h, alt: r.alt } : { type: "paragraph", align: "left", runs: r ? [r] : [] }); break; }
      default: pushParagraphLike(el, "paragraph"); break;
    }
  };

  let firstCols = 0; // colunas da 1ª seção quando o documento já começa dentro de um bloco de colunas
  const handleTop = (el) => {
    if (el.classList?.contains("word-columns")) { // colunas do editor: .docx = seção contínua com N colunas (e volta a 1 coluna depois)
      const n = Math.max(1, parseInt(el.style.columnCount, 10) || 2);
      const atStart = !blocks.some((x) => x.type !== "pagebreak" || x.section) && blocks.length === 0;
      if (atStart && tracked) firstCols = n;
      else if (tracked) { secIdx++; blocks.push({ type: "pagebreak", section: "continuous", props: { cols: n } }); }
      Array.from(el.children).forEach(handleTop);
      const nx = el.nextElementSibling;
      if (tracked && nx && !/word-(footnotes|endnotes|header-band|footer-band)/.test(nx.className || "")) { secIdx++; blocks.push({ type: "pagebreak", section: "continuous", props: { cols: 1 } }); }
      return;
    }
    if (el.classList?.contains("word-page-meta")) { // marcador invisível (tema/marca d'água/cor/borda), não é conteúdo — só os comentários saem no .docx
      if (tracked && el.dataset?.comments) { try { JSON.parse(el.dataset.comments).forEach((c) => { if (c && c.id) comments.push({ id: c.id, text: String(c.text || "") }); }); } catch { /* comentários ilegíveis */ } }
      return;
    }
    if (el.classList?.contains("word-page-break")) {
      // quebra de seção: leva as propriedades de numeração da seção que começa depois dela
      if (el.classList.contains("word-section-break")) { secIdx++; blocks.push({ type: "pagebreak", section: el.dataset.section || "nextpage", props: { fmt: el.dataset.pgfmt || "", restart: el.dataset.pgrestart === "1", start: Number(el.dataset.pgstart) || 1, hide: el.dataset.pghide === "1" } }); }
      else blocks.push({ type: "pagebreak" });
      return;
    }
    if (el.classList?.contains("word-toc")) {
      blocks.push({ type: "heading", level: 2, align: "left", runs: [{ text: "Sumário" }] });
      Array.from(el.querySelectorAll(".word-toc-entry")).forEach((a) => {
        const title = a.querySelector(".t")?.textContent ?? (a.textContent || "");
        const page = a.querySelector(".p")?.textContent || "";
        const level = /word-toc-level(\d)/.exec(a.className)?.[1] || "1";
        const href = a.getAttribute("href") || "";
        blocks.push({ type: "toc", align: "left", level: Number(level), page, anchor: tracked && href.startsWith("#") ? href.slice(1) : "", runs: [{ text: title }] });
      });
      return;
    }
    if (el.classList?.contains("word-endnotes") && tracked) { // o docx não tem notas de fim na biblioteca: saem como lista "Notas de Fim" no final, com os números romanos do texto
      const roman = (n) => { let r = ""; for (const [v, t] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]) while (n >= v) { r += t; n -= v; } return r; };
      sink.push({ type: "heading", level: 2, align: "left", runs: [{ text: "Notas de Fim" }] });
      Array.from(el.querySelectorAll(".word-endnotes-list > li")).forEach((li, i) => sink.push({ type: "paragraph", align: "left", runs: [{ text: roman(i + 1) + ". " }, ...CR(li)] }));
      return;
    }
    if (el.classList?.contains("word-footnotes") && tracked) { // .docx: notas de rodapé de verdade (a referência no texto vira FootnoteReference)
      Array.from(el.querySelectorAll(".word-footnotes-list > li")).forEach((li, i) => { footnoteDefs[li.dataset.fn || String(i + 1)] = CR(li); });
      return;
    }
    if (el.classList?.contains("word-footnotes")) {
      Array.from(el.querySelectorAll(".word-footnotes-list > li")).forEach((li, i) => {
        const num = li.dataset.fn || String(i + 1);
        blocks.push({ type: "paragraph", align: "left", runs: [{ text: `${num}. ${li.textContent || ""}`, fontSizePt: 9 }] });
      });
      return;
    }
    if (el.classList?.contains("checklist-item")) {
      blocks.push({
        type: "checklist",
        checked: el.classList.contains("checked"),
        runs: [{ text: el.querySelector(".check-text")?.textContent || "" }],
      });
      return;
    }
    if (el.classList?.contains("word-smartart")) {
      // SmartArt não tem representação nativa em .docx/PDF — exporta cada
      // caixa como um parágrafo em negrito, na ordem em que aparecem.
      Array.from(el.querySelectorAll(".word-smartart-box")).forEach((box) => {
        blocks.push({ type: "paragraph", align: "left", runs: [{ text: box.textContent || "", bold: true }] });
      });
      return;
    }
    if (el.dataset?.secband && (el.classList?.contains("word-header-band") || el.classList?.contains("word-footer-band"))) {
      (el.classList.contains("word-header-band") ? secHeaders : secFooters)[secIdx] = { runs: CR(el), align: bandAlign(el) };
      return;
    }
    if (el.classList?.contains("word-header-band-even")) { headerEven = { runs: CR(el), align: bandAlign(el) }; return; }
    if (el.classList?.contains("word-footer-band-even")) { footerEven = { runs: CR(el), align: bandAlign(el) }; return; }
    if (el.classList?.contains("word-header-band-first")) { headerFirst = { runs: CR(el), align: bandAlign(el) }; return; }
    if (el.classList?.contains("word-header-band")) { header = { runs: CR(el), align: bandAlign(el) }; return; }
    if (el.classList?.contains("word-footer-band-first")) { footerFirst = { runs: CR(el), align: bandAlign(el) }; return; }
    if (el.classList?.contains("word-footer-band")) { footer = { runs: CR(el), align: bandAlign(el) }; return; }
    emitBlock(el);
  };
  Array.from(container.children).forEach(handleTop);
  if (tracked) container.querySelectorAll("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id],span[id]").forEach((e) => { if (e.tagName !== "SPAN" || !e.textContent) bookmarkIds.add(e.id); });

  if (!blocks.length) blocks.push({ type: "paragraph", runs: [] });
  return { blocks, header, headerFirst, footer, footerFirst, headerEven, footerEven, secHeaders, secFooters, footnoteDefs, comments, firstCols, bookmarkIds };
}

// ---------------------------------------------------------------------------
// .DOCX — abre direto no Word/Google Docs/LibreOffice, com formatação real.

function dataUrlToBytes(dataUrl) {
  const base64 = dataUrl.split(",")[1] || "";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function imageTypeFromDataUrl(dataUrl) {
  if (dataUrl.startsWith("data:image/png")) return "png";
  if (dataUrl.startsWith("data:image/gif")) return "gif";
  if (dataUrl.startsWith("data:image/bmp")) return "bmp";
  return "jpg";
}

// Equação estruturada -> objeto de matemática do Word (OMML). Estruturas sem equivalente na
// biblioteca docx viram o texto do formato linear.
function docxMathKids(a) {
  const out = [];
  for (const n of a) {
    switch (n.t) {
      case "run": out.push(new MathRun(n.text)); break;
      case "frac": out.push(new MathFraction({ numerator: docxMathKids(n.num), denominator: docxMathKids(n.den) })); break;
      case "script":
        if (n.kind === "sup") out.push(new MathSuperScript({ children: docxMathKids(n.base), superScript: docxMathKids(n.sup) }));
        else if (n.kind === "sub") out.push(new MathSubScript({ children: docxMathKids(n.base), subScript: docxMathKids(n.sub) }));
        else if (n.kind === "subsup") out.push(new MathSubSuperScript({ children: docxMathKids(n.base), subScript: docxMathKids(n.sub), superScript: docxMathKids(n.sup) }));
        else out.push(new MathRun(toLinear([n])));
        break;
      case "rad": out.push(new MathRadical(n.degHide || !n.deg.length ? { children: docxMathKids(n.e) } : { children: docxMathKids(n.e), degree: docxMathKids(n.deg) })); break;
      case "nary": {
        const opts = { children: docxMathKids(n.e), ...(!n.subHide && n.sub.length ? { subScript: docxMathKids(n.sub) } : {}), ...(!n.supHide && n.sup.length ? { superScript: docxMathKids(n.sup) } : {}) };
        if (n.chr === "∑") out.push(new MathSum(opts));
        else if (n.chr === "∫") out.push(new MathIntegral(opts));
        else out.push(new MathRun(toLinear([n])));
        break;
      }
      case "delim": {
        const kids = n.elems.flatMap((e, i) => (i ? [new MathRun(n.sep || "|"), ...docxMathKids(e)] : docxMathKids(e)));
        const key = `${n.beg || ""}${n.end || ""}`;
        if (key === "()") out.push(new MathRoundBrackets({ children: kids }));
        else if (key === "[]") out.push(new MathSquareBrackets({ children: kids }));
        else if (key === "{}") out.push(new MathCurlyBrackets({ children: kids }));
        else if (key === "⟨⟩") out.push(new MathAngledBrackets({ children: kids }));
        else out.push(new MathRun(n.beg || ""), ...kids, new MathRun(n.end || ""));
        break;
      }
      case "func": out.push(new MathFunction({ name: docxMathKids(n.name), children: docxMathKids(n.e) })); break;
      case "lim": out.push(n.upper ? new MathLimitUpper({ children: docxMathKids(n.e), limit: docxMathKids(n.lim) }) : new MathLimitLower({ children: docxMathKids(n.e), limit: docxMathKids(n.lim) })); break;
      default: out.push(new MathRun(toLinear([n])));
    }
  }
  return out;
}
function docxEquation(m) {
  try { return new DocxMath({ children: docxMathKids(parseEquation(m.src, m.fmt)) }); }
  catch { return new TextRun({ text: m.src, italics: true }); }
}

const bmName = (id) => String(id).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 40) || "_";
let revCounter = 1;
function textOpts(r, extra = {}) {
  return {
    bold: r.bold === false ? false : (r.bold || extra.bold || undefined),
    italics: r.italic === false ? false : (r.italic || extra.italics || undefined),
    underline: (r.underline || extra.underline) ? {} : undefined,
    strike: r.strike || extra.strike || undefined,
    superScript: r.sup || undefined,
    subScript: r.sub || undefined,
    color: r.color || undefined,
    highlight: r.highlight ? HILITE_HEX_TO_DOCX[r.highlight] : undefined,
    size: r.fontSizePt ? Math.round(r.fontSizePt * 2) : undefined, // docx usa meios-pontos
    font: r.font || undefined,
    allCaps: r.caps || undefined,
    smallCaps: r.smallCaps || undefined,
  };
}
function imageRunOf(r) {
  const maxW = 600; // largura útil aproximada de uma página A4 com margens normais
  let w = r.w || (r.h ? Math.round(r.h * 1.5) : 300), h = r.h || Math.round(w * 0.66);
  if (w > maxW) { h = Math.round(h * (maxW / w)); w = maxW; }
  return new ImageRun({
    data: dataUrlToBytes(r.image), type: imageTypeFromDataUrl(r.image), transformation: { width: Math.max(1, w), height: Math.max(1, h) },
    ...(r.alt ? { altText: { name: "imagem", description: r.alt, title: r.alt } } : {}),
  });
}
// cx = { cmIdx: {idComentario: n}, footnotes: {n: runs} } (só no .docx); extra = formatação herdada (ex.: cabeçalho de tabela em negrito)
function runsToTextRuns(runs, extra = {}, cx = {}) {
  const out = [];
  for (const r of runs || []) {
    if (r.commentStart !== undefined) { if (cx.cmIdx && r.commentStart in cx.cmIdx) out.push(new CommentRangeStart(cx.cmIdx[r.commentStart])); continue; }
    if (r.commentEnd !== undefined) { if (cx.cmIdx && r.commentEnd in cx.cmIdx) { const id = cx.cmIdx[r.commentEnd]; out.push(new CommentRangeEnd(id), new TextRun({ children: [new CommentReference(id)] })); } continue; }
    if (r.bookmark !== undefined) { out.push(new Bookmark({ id: bmName(r.bookmark), children: [new TextRun("")] })); continue; }
    if (r.footnote !== undefined) { const id = Number(r.footnote); if (cx.footnotes && cx.footnotes[id]) out.push(new FootnoteReferenceRun(id)); continue; }
    if (r.image) { if (/^data:image\//.test(r.image)) { try { out.push(imageRunOf(r)); } catch { /* imagem corrompida: segue */ } } continue; }
    if (r.math) { out.push(docxEquation(r.math)); continue; }
    if (r.field) { out.push(new SimpleField(r.field.code, r.text)); continue; }
    if (r.text == null || r.text === "") continue;
    const base = textOpts(r, extra);
    const piece = [];
    for (const part of String(r.text).split(/(\n|\t)/)) {
      if (part === "") continue;
      if (part === "\n") piece.push(new TextRun({ ...base, break: 1 }));
      else if (part === "\t") piece.push(new TextRun({ ...base, children: [new Tab()] }));
      else if (r.del) piece.push(new DeletedTextRun({ ...base, text: part, id: revCounter++, author: "Autor", date: new Date().toISOString() }));
      else if (r.ins) piece.push(new InsertedTextRun({ ...base, text: part, id: revCounter++, author: "Autor", date: new Date().toISOString() }));
      else piece.push(new TextRun({ ...base, text: part }));
    }
    // hiperlink externo de verdade (âncoras internas "#..." ficam como texto: o .docx exportado não leva os indicadores)
    if (r.link && /^(https?:|mailto:|tel:)/i.test(r.link) && !r.del) out.push(new ExternalHyperlink({ link: r.link, children: piece }));
    else if (r.link && r.link.startsWith("#") && cx.bookmarks && cx.bookmarks.has(r.link.slice(1)) && !r.del) out.push(new InternalHyperlink({ anchor: bmName(r.link.slice(1)), children: piece })); // link para título/marcador do próprio documento
    else out.push(...piece);
  }
  return out.length ? out : [new TextRun("")];
}

function alignMap(a) {
  if (a === "center") return AlignmentType.CENTER;
  if (a === "right") return AlignmentType.RIGHT;
  if (a === "justify") return AlignmentType.JUSTIFIED;
  return AlignmentType.LEFT;
}

const HEADING_LEVELS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
async function buildDocxTable(b, cx) {
  const { rows } = b;
  // posição de cada célula na grade (células mescladas na vertical ocupam colunas das linhas seguintes)
  const occ = [];
  let colCount = 1;
  rows.forEach((cells, ri) => {
    let ci = 0;
    occ[ri] = occ[ri] || [];
    for (const c of cells) {
      while (occ[ri][ci]) ci++;
      c.ci = ci;
      for (let dr = 0; dr < (c.rowspan > 1 ? c.rowspan : 1); dr++) { occ[ri + dr] = occ[ri + dr] || []; for (let dc = 0; dc < (c.colspan || 1); dc++) occ[ri + dr][ci + dc] = true; }
      ci += c.colspan || 1;
    }
    colCount = Math.max(colCount, ci);
  });
  const cols = b.cols && b.cols.length === colCount ? b.cols : Array(colCount).fill(100 / colCount);
  const colSum = cols.reduce((a, n) => a + n, 0) || 100;
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const grid = b.noBorder ? none : { style: BorderStyle.SINGLE, size: 4, color: "B9BEC7" };
  const outRows = [];
  for (let ri = 0; ri < rows.length; ri++) {
    const headerRow = !!(b.repeatHeader && ri === 0);
    const cells = [];
    for (const c of rows[ri]) {
      const kids = [];
      for (const cb of (c.blocks && c.blocks.length ? c.blocks : [{ type: "paragraph", runs: [] }])) kids.push(...await blockToDocx(cb, { ...cx, extra: headerRow ? { bold: true } : undefined }));
      if (!kids.length || kids[kids.length - 1] instanceof Table) kids.push(new Paragraph(""));
      let w = 0; for (let k = c.ci; k < c.ci + (c.colspan || 1); k++) w += cols[k] || 0;
      cells.push(new TableCell({
        width: { size: Math.max(1, Math.round((w / colSum) * 100)), type: WidthType.PERCENTAGE },
        columnSpan: c.colspan > 1 ? c.colspan : undefined,
        rowSpan: c.rowspan > 1 ? c.rowspan : undefined,
        margins: { top: 80, bottom: 80, left: 100, right: 100 },
        shading: c.shading ? { fill: c.shading.replace("#", "") } : undefined,
        verticalAlign: c.valign === "top" ? VerticalAlign.TOP : c.valign === "bottom" ? VerticalAlign.BOTTOM : c.valign === "middle" ? VerticalAlign.CENTER : undefined,
        ...(b.noBorder ? { borders: { top: none, bottom: none, left: none, right: none } } : c.borders ? { borders: c.borders } : {}),
        children: kids,
      }));
    }
    outRows.push(new TableRow({ tableHeader: headerRow, children: cells }));
  }
  return new Table({
    width: { size: b.widthPct > 0 ? Math.min(100, b.widthPct) : 100, type: WidthType.PERCENTAGE },
    ...(b.center ? { alignment: AlignmentType.CENTER } : {}),
    borders: { top: grid, bottom: grid, left: grid, right: grid, insideHorizontal: grid, insideVertical: grid },
    rows: outRows,
  });
}

// Um bloco do documento -> elementos docx (parágrafos/tabelas). Usado pelo corpo e pelo conteúdo de cada célula de tabela.
async function blockToDocx(b, cx) {
  const R = (runs, ex) => runsToTextRuns(runs, { ...(cx.extra || {}), ...(ex || {}) }, cx);
  switch (b.type) {
    case "toc": {
      const tx = (b.level || 1) === 1 ? { bold: true } : {};
      return [new Paragraph({
        indent: { left: ((b.level || 1) - 1) * 360 },
        tabStops: b.page ? [{ type: TabStopType.RIGHT, position: cx.contentWidth || 9000, leader: LeaderType.DOT }] : undefined,
        children: (() => { const t = new TextRun({ text: b.runs[0].text, ...tx }); const lead = b.anchor && cx.bookmarks && cx.bookmarks.has(b.anchor) ? new InternalHyperlink({ anchor: bmName(b.anchor), children: [t] }) : t; return b.page ? [lead, new TextRun({ text: "\t" + b.page })] : [lead]; })(),
      })];
    }
    case "heading": return [new Paragraph({ heading: b.title ? HeadingLevel.TITLE : (HEADING_LEVELS[(b.level || 1) - 1] || HeadingLevel.HEADING_3), ...paraOpts(b), children: R(b.runs) })];
    case "quote": return [new Paragraph({ ...paraOpts(b), indent: { left: 480, ...(paraOpts(b).indent || {}) }, children: R(b.runs, { italics: true }) })];
    case "checklist": return [new Paragraph({ children: [new TextRun(b.checked ? "☑ " : "☐ "), ...R(b.runs, b.checked ? { strike: true } : {})] })];
    case "list": return [new Paragraph({ numbering: { reference: b.ordered ? "ordered-list" : "bullet-list", level: Math.min(b.level || 0, 2) }, ...paraOpts(b, true), children: R(b.runs) })];
    case "table": return [await buildDocxTable(b, cx)];
    case "image":
      if (b.src?.startsWith("data:")) { try { return [new Paragraph({ children: [imageRunOf({ image: b.src, w: b.w, h: b.h, alt: b.alt })] })]; } catch { /* imagem corrompida */ } }
      return [];
    default: return [new Paragraph({ ...paraOpts(b), children: R(b.runs) })];
  }
}

const MARGIN_TWIPS = { estreita: 720, normal: 1440, larga: 2160 };

// Cabeçalho/rodapé/número de página de verdade do .docx (campo dinâmico,
// atualiza sozinho no Word) — a partir do que veio da faixa editável do
// documento (ver ".word-pagenum" em collectRuns).
function buildFieldParagraph(band, hideNumber = false) {
  const children = [];
  (band?.runs || []).forEach((r) => {
    if (r.pageField && hideNumber) return; // seção sem número de página
    if (r.pageField) {
      const o = textOpts(r);
      const cur = () => new TextRun({ ...o, children: [PageNumber.CURRENT] }), tot = () => new TextRun({ ...o, children: [PageNumber.TOTAL_PAGES] });
      if (r.pageField === "simple") children.push(cur());
      else if (r.pageField === "of" || r.pageField === "dashof") {
        if (r.pageField === "dashof") children.push(new TextRun({ ...o, text: "- " }));
        children.push(cur(), new TextRun({ ...o, text: " de " }), tot());
      } else if (r.pageField === "labelof") children.push(new TextRun({ ...o, text: "Página " }), cur(), new TextRun({ ...o, text: " de " }), tot());
      else children.push(new TextRun({ ...o, text: "Página " }), cur());
      return;
    }
    if (r.image) { children.push(...runsToTextRuns([r])); return; }
    if (r.text) children.push(...runsToTextRuns([r]));
  });
  return new Paragraph({ alignment: alignMap(band?.align), children: children.length ? children : [new TextRun("")] });
}

// A lib docx não expõe "margens espelhadas": liga w:mirrorMargins direto no settings.xml (na posição certa do esquema).
async function addMirrorMargins(blob) {
  try {
    const zip = await JSZip.loadAsync(blob);
    const f = zip.file("word/settings.xml");
    if (!f) return blob;
    let xml = await f.async("string");
    if (xml.includes("<w:mirrorMargins")) return blob;
    const before = /<w:(writeProtection|view|zoom|removePersonalInformation|removeDateAndTime|doNotDisplayPageBoundaries|displayBackgroundShape|printPostScriptOverText|printFractionalCharacterWidth|printFormsData|embedTrueTypeFonts|embedSystemFonts|saveSubsetFonts|saveFormsData)\b[^>]*\/>/g;
    let at = -1, m;
    while ((m = before.exec(xml))) at = m.index + m[0].length;
    if (at < 0) { const o = /<w:settings\b[^>]*>/.exec(xml); if (!o) return blob; at = o.index + o[0].length; }
    xml = xml.slice(0, at) + "<w:mirrorMargins/>" + xml.slice(at);
    zip.file("word/settings.xml", xml);
    return await zip.generateAsync({ type: "blob", mimeType: blob.type || "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  } catch { return blob; }
}

export async function downloadWordDocx(doc) {
  const processedHtml = await preprocessExportHtml(doc.content);
  const { blocks, header, headerFirst, footer, footerFirst, headerEven, footerEven, secHeaders, secFooters, footnoteDefs, comments, firstCols, bookmarkIds } = parseBlocks(processedHtml, { tracked: true });
  const book = readBookLayout(doc.content);
  let children = [];
  const sectionList = []; // uma por quebra de seção: { children, props, type } (a 1ª usa as propriedades do documento)
  let curProps = null, curType = null;

  const cmIdx = {};
  comments.forEach((c, i) => { cmIdx[c.id] = i; });
  const fnIds = {};
  Object.keys(footnoteDefs).forEach((k) => { if (Number.isFinite(Number(k))) fnIds[Number(k)] = footnoteDefs[k]; });
  const cx = { cmIdx, bookmarks: bookmarkIds, footnotes: fnIds, contentWidth: contentWidthTwips(doc, book) };
  for (const b of blocks) {
    if (b.type === "pagebreak") {
      if (b.section) { sectionList.push({ children, props: curProps, type: curType }); children = []; curProps = b.props; curType = b.section; }
      else children.push(new Paragraph({ children: [new PageBreak()] }));
      continue;
    }
    children.push(...await blockToDocx(b, cx));
  }

  const marginTwips = MARGIN_TWIPS[doc.margins] || MARGIN_TWIPS.normal;
  const cmToTwips = (cm) => Math.round(cm * 566.9291339);
  const leftTwips = doc.margin_left != null ? cmToTwips(doc.margin_left) : marginTwips;
  const rightTwips = doc.margin_right != null ? cmToTwips(doc.margin_right) : marginTwips;
  const landscape = doc.orientation === "paisagem";

  sectionList.push({ children, props: curProps, type: curType });
  const hasEvenOdd = !!(headerEven || footerEven);
  const hasFirstPage = !!(headerFirst || footerFirst);
  const topTwips = book.mt != null ? cmToTwips(book.mt) : marginTwips;
  const bottomTwips = book.mb != null ? cmToTwips(book.mb) : marginTwips;
  // cabeçalhos/rodapés são criados de novo em cada seção (com o número de página omitido nas seções sem número)
  // ov = { h, f }: cabeçalho/rodapé próprio herdado da seção (substitui o do documento; vale também para páginas pares)
  const mkBands = (hideNum, ov = {}) => {
    const H = (band) => (band ? new Header({ children: [buildFieldParagraph(band, hideNum)] }) : undefined);
    const F = (band) => (band ? new Footer({ children: [buildFieldParagraph(band, hideNum)] }) : undefined);
    const headerObj = H(ov.h || header), headerFirstObj = ov.h ? undefined : H(headerFirst), headerEvenObj = H(ov.h || headerEven);
    const footerObj = F(ov.f || footer), footerFirstObj = ov.f ? undefined : F(footerFirst), footerEvenObj = F(ov.f || footerEven);
    return {
      headers: (headerObj || headerFirstObj || headerEvenObj) ? { default: headerObj || new Header({ children: [new Paragraph("")] }), first: headerFirstObj, even: headerEvenObj } : undefined,
      footers: (footerObj || footerFirstObj || footerEvenObj) ? { default: footerObj || new Footer({ children: [new Paragraph("")] }), first: footerFirstObj, even: footerEvenObj } : undefined,
    };
  };
  const sizeProps = { ...(PAGE_SIZES[doc.page_size] ? { width: cmToTwips(PAGE_SIZES[doc.page_size].cm[0]), height: cmToTwips(PAGE_SIZES[doc.page_size].cm[1]) } : {}), orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT };
  const fmtOf = (f) => (f === "lower-roman" ? NumberFormat.LOWER_ROMAN : f === "upper-roman" ? NumberFormat.UPPER_ROMAN : NumberFormat.DECIMAL);
  const typeOf = (t) => (t === "continuous" ? SectionType.CONTINUOUS : t === "oddpage" ? SectionType.ODD_PAGE : t === "evenpage" ? SectionType.EVEN_PAGE : SectionType.NEXT_PAGE);
  let curFmt = book.pgfmt || "decimal";
  let effH = null, effF = null; // cabeçalho/rodapé próprio vigente (cada seção herda o da anterior até definir o seu)
  let curCols = firstCols || 1;
  const docSections = sectionList.map((sec, i) => {
    if (i > 0) { if (secHeaders[i]) effH = secHeaders[i]; if (secFooters[i]) effF = secFooters[i]; }
    const p = sec.props;
    if (p && p.cols !== undefined) curCols = p.cols;
    if (p && p.fmt) curFmt = p.fmt;
    const hide = i === 0 ? book.pghide : !!p?.hide;
    const startNum = i === 0 ? book.pgstart : (p?.restart ? p.start : null);
    const bands = mkBands(hide, i > 0 ? { h: effH, f: effF } : {});
    return {
      properties: {
        ...(i > 0 ? { type: typeOf(sec.type) } : {}),
        page: {
          size: sizeProps,
          margin: { top: topTwips, bottom: bottomTwips, left: leftTwips, right: rightTwips, ...(book.gutter ? { gutter: cmToTwips(book.gutter) } : {}) },
          ...((i > 0 || book.pgfmt || book.pgstart) ? { pageNumbers: { ...(startNum ? { start: startNum } : {}), formatType: fmtOf(curFmt) } } : {}),
        },
        titlePage: i === 0 && hasFirstPage,
        ...(curCols > 1 ? { column: { count: curCols, space: 708 } } : {}),
      },
      headers: bands.headers,
      footers: bands.footers,
      children: sec.children.length ? sec.children : [new Paragraph("")],
    };
  });

  const document = new Document({
    ...(comments.length ? { comments: { children: comments.map((c, i) => ({ id: i, author: "Líbano", date: new Date(), children: [new Paragraph({ children: [new TextRun(c.text)] })] })) } } : {}),
    ...(Object.keys(fnIds).length ? { footnotes: Object.fromEntries(Object.entries(fnIds).map(([k, runs]) => [k, { children: [new Paragraph({ children: runsToTextRuns(runs, {}, {}) })] }])) } : {}),
    ...(hasEvenOdd ? { evenAndOddHeaderAndFooters: true } : {}),
    numbering: {
      config: [
        { reference: "ordered-list", levels: [0, 1, 2].map((level) => ({ level, format: LevelFormat.DECIMAL, text: `%${level + 1}.`, alignment: AlignmentType.START, style: { paragraph: { indent: { left: 360 * (level + 2), hanging: 360 } } } })) },
        { reference: "bullet-list", levels: [0, 1, 2].map((level) => ({ level, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.START, style: { paragraph: { indent: { left: 360 * (level + 2), hanging: 360 } } } })) },
      ],
    },
    sections: docSections,
  });

  let blob = await Packer.toBlob(document);
  if (book.mirror) blob = await addMirrorMargins(blob);
  downloadBlob(blob, `${safeFileName(doc.title)}.docx`);
}

// ---------------------------------------------------------------------------
// PDF — rápido e universal, mas só com texto simples (sem negrito/cor por
// trecho), no mesmo nível de simplicidade já usado em notesPdf.js.

function blockToLines(b) {
  if (b.type === "checklist") return [(b.checked ? "☑ " : "☐ ") + (b.runs[0]?.text || "")];
  if (b.type === "list") return [(b.ordered ? "• " : "• ") + b.runs.map((r) => r.text).join("")];
  const text = (b.runs || []).map((r) => r.text).join("");
  return [text];
}

export async function downloadWordPdf(doc, opts = {}) {
  const landscape = doc.orientation === "paisagem";
  const format = PAGE_SIZES[doc.page_size]?.pdf || "a4";
  const marginPt = doc.margins === "estreita" ? 36 : doc.margins === "larga" ? 72 : 54;
  const cmToPt = (cm) => cm * 28.3464567;
  const marginLeftPt = doc.margin_left != null ? cmToPt(doc.margin_left) : marginPt;
  const marginRightPt = doc.margin_right != null ? cmToPt(doc.margin_right) : marginPt;

  const pdf = new jsPDF({ unit: "pt", format, orientation: landscape ? "landscape" : "portrait" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const book = readBookLayout(doc.content);
  const secStarts = []; // quebras de seção já aplicadas ao PDF (página onde cada seção começa + numeração)
  const topPt = book.mt != null ? cmToPt(book.mt) : marginPt;
  const botPt = book.mb != null ? cmToPt(book.mb) : marginPt;
  const baseLeft = marginLeftPt + (book.gutter ? cmToPt(book.gutter) : 0);
  const maxWidth = pageWidth - baseLeft - marginRightPt;
  // Margens espelhadas: página ímpar usa a margem interna à esquerda; a par, a externa.
  const leftFor = (p) => (book.mirror && p % 2 === 0 ? marginRightPt : baseLeft);
  const curLeft = () => leftFor(pdf.internal.getNumberOfPages());
  const { blocks, header, headerFirst, footer, footerFirst, headerEven, footerEven, secHeaders, secFooters } = parseBlocks(await preprocessExportHtml(doc.content));
  const hasHeader = !!(header || headerFirst || headerEven || Object.keys(secHeaders).length), hasFooter = !!(footer || footerFirst || footerEven || Object.keys(secFooters).length);
  let y = topPt + (hasHeader ? 14 : 0);

  const ensureSpace = (lineHeight) => {
    if (y > pageHeight - botPt - (hasFooter ? 14 : 0)) { pdf.addPage(); y = topPt + (hasHeader ? 14 : 0); }
  };

  blocks.forEach((b) => {
    if (b.type === "pagebreak") {
      pdf.addPage(); y = topPt;
      if (b.section) {
        // página ímpar/par: se cair na paridade errada, insere uma página em branco
        const n = pdf.internal.getNumberOfPages();
        if ((b.section === "oddpage" && n % 2 === 0) || (b.section === "evenpage" && n % 2 === 1)) { pdf.addPage(); y = topPt; }
        secStarts.push({ startPage: pdf.internal.getNumberOfPages() - 1, fmt: b.props.fmt, restart: b.props.restart, start: b.props.start, hide: b.props.hide });
      }
      return;
    }
    if (b.type === "table") {
      const cols = Math.max(...b.rows.map((r) => r.reduce((sum, c) => sum + (c.colspan || 1), 0)));
      const colWidth = maxWidth / cols;
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(10);
      const drawRow = (row, isHeader, dryRun = false) => {
        // expande colspans em posições de coluna reais pra desenhar certo
        const cellsAtCol = [];
        let col = 0;
        row.forEach((c) => { cellsAtCol.push({ ...c, col }); col += c.colspan || 1; });
        pdf.setFont("helvetica", isHeader ? "bold" : "normal");
        const cellLines = cellsAtCol.map((c) => pdf.splitTextToSize(c.text || "", colWidth * (c.colspan || 1) - 8));
        const rowLines = Math.max(1, ...cellLines.map((l) => l.length));
        const rowHeight = rowLines * 13 + 8;
        if (dryRun) { pdf.setFont("helvetica", "normal"); return rowHeight; }
        ensureSpace(rowHeight);
        cellsAtCol.forEach((c, i) => {
          const x = curLeft() + colWidth * c.col, w = colWidth * (c.colspan || 1);
          if (c.shading) { pdf.setFillColor(c.shading); pdf.rect(x, y, w, rowHeight, "F"); }
          if (!b.noBorder) pdf.rect(x, y, w, rowHeight);
          cellLines[i].forEach((line, li) => pdf.text(line, x + 4, y + 13 + li * 13));
        });
        y += rowHeight;
        pdf.setFont("helvetica", "normal");
        return rowHeight;
      };
      b.rows.forEach((row, ri) => {
        if (b.repeatHeader && ri > 0) {
          // se essa linha não couber no que resta da página, quebra a
          // página e redesenha o cabeçalho antes dela, na ordem certa
          const needed = drawRow(row, false, true);
          if (y + needed > pageHeight - botPt) { pdf.addPage(); y = topPt; drawRow(b.rows[0], true); }
        }
        drawRow(row, b.repeatHeader && ri === 0);
      });
      y += 8;
      return;
    }
    if (b.type === "image" && b.src?.startsWith("data:")) {
      try {
        const props = pdf.getImageProperties(b.src);
        const w = Math.min(maxWidth, props.width);
        const h = (props.height * w) / props.width;
        ensureSpace(h);
        pdf.addImage(b.src, "JPEG", curLeft(), y, w, h);
        y += h + 10;
      } catch { /* ignora imagem inválida */ }
      return;
    }
    if (b.type === "toc") {
      const ind = ((b.level || 1) - 1) * 14, title = b.runs[0].text, left = curLeft() + ind;
      pdf.setFont("helvetica", (b.level || 1) === 1 ? "bold" : "normal"); pdf.setFontSize(11);
      ensureSpace(15);
      pdf.text(title, left, y);
      if (b.page) {
        const tw = pdf.getTextWidth(title);
        pdf.setFont("helvetica", "normal");
        const right = curLeft() + maxWidth, pw = pdf.getTextWidth(b.page), dw = pdf.getTextWidth(". ");
        const startX = left + tw + 6, endX = right - pw - 6;
        if (endX - startX > dw) pdf.text(". ".repeat(Math.floor((endX - startX) / dw)), startX, y);
        pdf.text(b.page, right, y, { align: "right" });
      }
      y += 15;
      return;
    }
    let size = 11, font = "normal", indent = 0;
    if (b.type === "heading") { size = b.level === 1 ? 20 : b.level === 2 ? 16 : 13; font = "bold"; }
    if (b.type === "quote") { font = "italic"; indent = 20; }
    pdf.setFont("helvetica", font); pdf.setFontSize(size);
    const lineHeight = size * 1.35;
    if (b.type === "heading") y += 6;
    // Alinhamento centralizado/à direita e recuo de primeira linha (usados nos estilos de livro).
    const fl = b.firstLine ? b.firstLine / 20 : 0; // twips -> pt
    const drawLine = (line, extra = 0, last = true) => {
      ensureSpace(lineHeight);
      if (b.align === "justify" && !last && line.includes(" ")) pdf.text(line, curLeft() + indent + extra, y, { align: "justify", maxWidth: maxWidth - indent - extra });
      else if (b.align === "center") pdf.text(line, curLeft() + indent + (maxWidth - indent) / 2, y, { align: "center" });
      else if (b.align === "right") pdf.text(line, curLeft() + maxWidth, y, { align: "right" });
      else pdf.text(line, curLeft() + indent + extra, y);
      y += lineHeight;
    };
    let firstLineDone = false;
    blockToLines(b).forEach((rawLine) => {
      let text = rawLine || " ";
      if (fl && !firstLineDone && b.align !== "center" && b.align !== "right" && text.trim()) {
        const head = pdf.splitTextToSize(text, maxWidth - indent - fl)[0] || "";
        text = text.slice(head.length).trimStart();
        drawLine(head, fl, !text);
        firstLineDone = true;
        if (!text) return;
      }
      const ls = pdf.splitTextToSize(text, maxWidth - indent);
      ls.forEach((line, i) => drawLine(line, 0, i === ls.length - 1));
    });
    if (b.type === "heading") y += 4;
  });

  // Cabeçalho/rodapé em cada página de verdade, com o número da página
  // calculado agora que já sabemos quantas páginas o documento tem.
  if (hasHeader || hasFooter) {
    const totalPages = pdf.internal.getNumberOfPages();
    // numeração por seção (formato, reinício, ocultar número), como no editor
    const lab = buildPageLabeler([{ startPage: 0, fmt: book.pgfmt || "decimal", restart: true, start: book.pgstart || 1, hide: book.pghide }, ...secStarts], totalPages);
    const shown = (n) => lab.at(n - 1).label;
    const bandText = (band, pageNum, totalPages) => (band?.runs || []).map((r) => {
      const hidden = lab.at(pageNum - 1).hidden;
      if (r.pageField === "simple") return hidden ? "" : shown(pageNum);
      if (r.pageField === "of") return hidden ? "" : `${shown(pageNum)} de ${shown(totalPages)}`;
      if (r.pageField === "dashof") return hidden ? "" : `- ${shown(pageNum)} de ${shown(totalPages)}`;
      if (r.pageField === "labelof") return hidden ? "" : `Página ${shown(pageNum)} de ${shown(totalPages)}`;
      if (r.pageField) return hidden ? "" : `Página ${shown(pageNum)}`;
      return r.text || "";
    }).join("");
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9);
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      const useFirst = p === 1;
      const useEven = p % 2 === 0;
      let sIdx = 0; for (let i = 0; i < secStarts.length; i++) if (secStarts[i].startPage <= p - 1) sIdx = i + 1;
      const own = (map) => { for (let j = sIdx; j >= 1; j--) if (map[j]) return map[j]; return null; }; // herda o da seção anterior
      const h = own(secHeaders) || (useFirst && headerFirst ? headerFirst : (useEven && headerEven ? headerEven : header));
      const f = own(secFooters) || (useFirst && footerFirst ? footerFirst : (useEven && footerEven ? footerEven : footer));
      if (h) pdf.text(bandText(h, p, totalPages), leftFor(p), topPt - 8);
      if (f) pdf.text(bandText(f, p, totalPages), leftFor(p), pageHeight - botPt + 18);
    }
  }

  if (opts.asBlob) return pdf.output("blob");
  pdf.save(`${safeFileName(doc.title)}.pdf`);
}

// Contagem de palavras/caracteres — usada na barra de status do editor.
export function countWords(html) {
  const d = document.createElement("div");
  d.innerHTML = html || "";
  d.querySelectorAll(".word-del, .word-page-meta").forEach(n => n.remove()); // texto excluído e metadados não contam
  const chars = (d.textContent || "").trim().length;
  // textContent cola o texto de parágrafos/células/linhas vizinhos ("a</p><p>b" virava "ab" = 1 palavra): separa os blocos com espaço.
  d.querySelectorAll("br,p,div,li,tr,td,th,h1,h2,h3,h4,h5,h6,blockquote,pre").forEach(n => n.after(" "));
  const text = (d.textContent || "").trim();
  const words = text ? text.split(/\s+/).length : 0;
  return { words, chars };
}
