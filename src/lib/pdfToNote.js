import { pdfjsLib, pdfWasmUrl } from "./pdf";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---- Ligaduras perdidas ("fi", "fl") ----
// Muitos PDFs gravam a ligadura "fi"/"fl" como um caractere sem mapeamento para texto (código de controle, caractere da área
// privada do Unicode…). O pdf.js repassa esse caractere, que no navegador fica INVISÍVEL: "fisicamente" vira "sicamente".
// Aqui: (1) converte as ligaduras conhecidas (ﬁ ﬂ ﬀ ﬃ ﬄ e as versões da fonte Symbol) e (2) troca os marcadores invisíveis que
// ficam antes de uma letra por "fi" (o caso comum) ou "fl" (palavras como flor, reflexão, influência, conflito).
const LIG_CHARS = { "\uFB00": "ff", "\uFB01": "fi", "\uFB02": "fl", "\uFB03": "ffi", "\uFB04": "ffl", "\uFB05": "st", "\uFB06": "st", "\uF001": "fi", "\uF002": "fl" };
const PH_CHARS = "\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\uE000-\\uF8FF\\uFFFC\\uFFFD\\uFEFF\\u2060";
const PH_ANY = new RegExp("[" + PH_CHARS + "]");
const PH_ALL = new RegExp("[" + PH_CHARS + "]", "g");
const WORD_WITH_PH = new RegExp("[\\p{L}" + PH_CHARS + "]+", "gu");
// "@" = ligadura perdida. Palavras em "fl": flor, flexão, fluxo, flutuar, flagrante, reflexão, influência, conflito, aflição, inflação…
const FL_WORD = /^(?:(?:re|in|con|a|de|des|sub|super|co|dis)?@(?:or|ex|ux|u|ut|ag|ash|au|ec|er|et|ig|ito|ição|ação)|in@am)/i;
const PH_BULLETS = /[\uF0A7\uF0B7\uF0D8\uF0FC\uF076]/g; // bolinhas/marcadores da fonte Symbol/Wingdings

export function fixPdfText(text) {
  if (!text) return text;
  let s = text.replace(/[\uFB00-\uFB06\uF001\uF002]/g, (c) => LIG_CHARS[c]);
  if (!PH_ANY.test(s)) return s;
  s = s.replace(PH_BULLETS, "•");
  return s.replace(WORD_WITH_PH, (w) => {
    if (!PH_ANY.test(w)) return w;
    const marked = w.replace(PH_ALL, "@");
    return marked.replace(/@(?=\p{L})/gu, () => (FL_WORD.test(marked) ? "fl" : "fi")).replace(/@/g, "");
  });
}
const isOnlyPh = (str) => str.length > 0 && !/[^\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uE000-\uF8FF\uFFFC\uFFFD\uFEFF\u2060]/.test(str);

// Agrupa os itens de texto de uma página em linhas (mesma posição Y) e as
// linhas em parágrafos (quando o espaçamento vertical é maior que o normal).
export function pageToParagraphsY(items) {
  const rows = [];
  items.forEach((it) => {
    if (typeof it.str !== "string" || !it.transform) return;
    const y = it.transform[5];
    const h = Math.abs(it.height) || Math.abs(it.transform[3]) || 10;
    const row = rows.find((r) => Math.abs(r.y - y) <= h * 0.5);
    if (row) row.items.push(it);
    else rows.push({ y, h, items: [it] });
  });
  rows.sort((a, b) => b.y - a.y); // topo -> base

  const lines = rows
    .map((r) => {
      r.items.sort((a, b) => a.transform[4] - b.transform[4]);
      let text = "";
      r.items.forEach((it, i) => {
        if (i > 0) {
          const prev = r.items[i - 1];
          const gap = it.transform[4] - (prev.transform[4] + (prev.width || 0));
          // uma ligadura perdida solta (item só com o marcador) cola na palavra seguinte: não pode virar espaço
          if (gap > r.h * 0.15 && !text.endsWith(" ") && !it.str.startsWith(" ") && !isOnlyPh(prev.str)) text += " ";
        }
        text += it.str;
      });
      return { y: r.y, h: r.h, text: fixPdfText(text).replace(/\s+/g, " ").trim() };
    })
    .filter((l) => l.text);

  const paragraphs = []; // { text, y, h, n }: y = linha de base da 1ª linha (coordenada do PDF, cresce para cima); h = maior altura de fonte; n = nº de linhas
  let cur = [], curY = 0, curH = 0;
  lines.forEach((l, i) => {
    const prev = lines[i - 1];
    if (prev && prev.y - l.y > Math.max(prev.h, l.h) * 1.8 && cur.length) {
      paragraphs.push({ text: cur.join(" "), y: curY, h: curH, n: cur.length });
      cur = []; curH = 0;
    }
    if (!cur.length) curY = l.y;
    cur.push(l.text);
    curH = Math.max(curH, l.h);
  });
  if (cur.length) paragraphs.push({ text: cur.join(" "), y: curY, h: curH, n: cur.length });
  return paragraphs;
}

// Marca quais parágrafos são títulos/capítulos (modo Leitura). Devolve 0 (texto), 1 (título grande) ou 2 (subtítulo).
// `hist` (Map altura→caracteres) acumula o tamanho de letra do livro inteiro para achar o corpo do texto.
export function headingKinds(paras, hist) {
  const key = (h) => Math.round((h || 0) * 2) / 2;
  paras.forEach((p) => { if (p.h) hist.set(key(p.h), (hist.get(key(p.h)) || 0) + p.text.length); });
  let body = 0, best = 0;
  hist.forEach((chars, h) => { if (chars > best) { best = chars; body = h; } });
  const WORDS = /^(pr[eé]f[aá]cio|pr[oó]logo|ep[ií]logo|introdu[cç][aã]o|conclus[aã]o|sum[aá]rio|agradecimentos|sobre o autor)$/i;
  const NUM = /^(cap[ií]tulo|parte)\s+([0-9]{1,3}|[ivxlc]{1,6})\b/i;
  return paras.map((p) => {
    const t = p.text.trim();
    if (t.length < 3) return 0;
    if (t.length <= 30 && WORDS.test(t.replace(/[.:]+$/, ""))) return 1;
    if (t.length <= 90 && NUM.test(t) && p.n <= 2) return 1;
    if (body && p.h >= body * 1.22 && t.length <= 140 && p.n <= 3) return p.h >= body * 1.6 ? 1 : 2;
    return 0;
  });
}

export function pageToParagraphs(items) {
  return pageToParagraphsY(items).map((p) => p.text);
}



// Reproduz a página fielmente: uma linha por <div>, linhas em branco conforme o
// espaçamento vertical original e espaços/recuos preservados (&nbsp;).
export function pageToHtmlLines(items) {
  const rows = [];
  let wSum = 0, cSum = 0;
  items.forEach((it) => {
    if (typeof it.str !== "string" || !it.transform) return;
    if (it.str.trim() && it.width) { wSum += it.width; cSum += it.str.length; }
    const y = it.transform[5];
    const h = Math.abs(it.height) || Math.abs(it.transform[3]) || 10;
    const row = rows.find((r) => Math.abs(r.y - y) <= h * 0.5);
    if (row) row.items.push(it);
    else rows.push({ y, h, items: [it] });
  });
  rows.sort((a, b) => b.y - a.y);
  const charW = cSum ? wSum / cSum : 5;

  const lines = rows.map((r) => {
    r.items.sort((a, b) => a.transform[4] - b.transform[4]);
    let text = "";
    r.items.forEach((it, i) => {
      if (i > 0) {
        const prev = r.items[i - 1];
        const gap = it.transform[4] - (prev.transform[4] + (prev.width || 0));
        const n = Math.round(gap / charW);
        if (n >= 1) text += " ".repeat(Math.min(n, 60));
        else if (gap > r.h * 0.15 && !text.endsWith(" ") && !it.str.startsWith(" ")) text += " ";
      }
      text += it.str;
    });
    return { y: r.y, h: r.h, x: r.items[0].transform[4], text: text.replace(/\s+$/, "").replace(/^\s+/, "") };
  }).filter((l) => l.text);
  if (!lines.length) return [];

  const minX = Math.min(...lines.map((l) => l.x));
  const hs = lines.map((l) => l.h).sort((a, b) => a - b);
  const medH = hs[Math.floor(hs.length / 2)];
  const gaps = [];
  for (let i = 1; i < lines.length; i++) {
    const g = lines[i - 1].y - lines[i].y;
    if (g >= medH * 0.7) gaps.push(g);
  }
  const step = gaps.length ? Math.min(...gaps) : medH * 1.2;

  const html = [];
  lines.forEach((l, i) => {
    if (i > 0) {
      const blanks = Math.max(0, Math.min(10, Math.round((lines[i - 1].y - l.y) / step) - 1));
      for (let b = 0; b < blanks; b++) html.push("<div><br></div>");
    }
    const indent = Math.min(40, Math.max(0, Math.round((l.x - minX) / charW)));
    const body = esc(" ".repeat(indent) + l.text)
      .replace(/^ +/, (m) => "&nbsp;".repeat(m.length))
      .replace(/ {2,}/g, (m) => "&nbsp;".repeat(m.length - 1) + " ");
    html.push(`<div>${body}</div>`);
  });
  return html;
}

// Lê o texto de um PDF (processamento 100% local) e devolve { title, content }
// no mesmo formato das notas (HTML de contentEditable: um <div> por parágrafo).
export async function pdfFileToNote(file) {
  const buf = await file.arrayBuffer();
  const task = pdfjsLib.getDocument({ data: buf, wasmUrl: pdfWasmUrl });
  const doc = await task.promise;
  const blocks = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const htmlLines = pageToHtmlLines(tc.items);
      if (htmlLines.length) {
        if (blocks.length) blocks.push("<div><br></div>");
        blocks.push(...htmlLines);
      }
      page.cleanup();
    }
  } finally {
    task.destroy();
  }
  if (!blocks.length) throw new Error("Este PDF não tem texto selecionável (parece ser escaneado).");
  return {
    title: file.name.replace(/\.pdf$/i, "").trim() || "Nota",
    content: blocks.join(""),
  };
}
