// Otimização "lossless" de PDF: recomprime a estrutura interna do arquivo
// (object streams) sem tocar em nenhum pixel de imagem ou glifo de texto —
// o PDF resultante é visualmente idêntico ao original, só ocupa menos
// espaço no Storage. Não faz nada com imagens embutidas (isso exigiria
// decidir por PDF se vale re-rasterizar, o que pode piorar PDF de texto
// nativo) — fica pra uma etapa futura, opcional, só pra PDF escaneado.
import { PDFDocument } from "pdf-lib";
import { pdfjsLib, pdfWasmUrl } from "./pdf";

// Recebe um Blob/File de PDF e devolve um Blob otimizado SÓ se ele ficar
// menor que o original; caso contrário devolve null (sinal de "não valeu
// a pena, mantenha o original"). Nunca lança pra quem chama — se o PDF
// for inválido ou vier de um jeito que o pdf-lib não entende, só desiste.
export async function optimizePdfBlob(blob) {
  if (!blob || blob.size === 0) return null;
  try {
    const bytes = await blob.arrayBuffer();
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    // pdf-lib não sabe decifrar: num PDF criptografado o resultado sairia corrompido, então mantém o original.
    if (doc.isEncrypted) return null;
    const out = await doc.save({ useObjectStreams: true });
    if (out.byteLength >= blob.size) return null;
    return new Blob([out], { type: "application/pdf" });
  } catch (e) {
    console.warn("[pdfOptimize] não deu pra otimizar este PDF:", e);
    return null;
  }
}

// ---- Compressão COM perda, só quando o Storage recusa o arquivo por tamanho ----
// Cada página é redesenhada como imagem JPEG menor e o PDF é remontado com o mesmo tamanho de página.
// Pensado para PDFs escaneados (páginas que já são foto). O texto selecionável, se existir, deixa de existir.
const COMPRESS_LEVELS = [
  { maxWidth: 1100, quality: 0.6 },
  { maxWidth: 900, quality: 0.5 },
  { maxWidth: 720, quality: 0.42 },
];
const SAFE_BYTES = 48 * 1000 * 1000; // abaixo do limite padrão de 50 MB do Supabase

export function isSizeLimitError(err) {
  const m = `${err?.message || ""} ${err?.error || ""} ${err?.statusCode || ""}`;
  return /exceeded the maximum allowed size|payload too large|too large|\b413\b/i.test(m);
}

export async function compressPdfLossy(file, level, onPage) {
  const src = await pdfjsLib.getDocument({ data: await file.arrayBuffer(), wasmUrl: pdfWasmUrl }).promise;
  const out = await PDFDocument.create();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  try {
    for (let i = 1; i <= src.numPages; i++) {
      const page = await src.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: level.maxWidth / base.width });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", level.quality));
      const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
      const pg = out.addPage([base.width, base.height]);
      pg.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
      page.cleanup();
      onPage?.(i, src.numPages);
    }
  } finally {
    canvas.width = canvas.height = 0;
    src.destroy?.();
  }
  return new Blob([await out.save()], { type: "application/pdf" });
}

// Tenta enviar com níveis cada vez mais fortes até caber. `sendUpload(blob)` devolve { error }.
// confirmFn({ sizeMB }) deve devolver true/false (pergunta ao usuário antes de perder qualidade).
export async function uploadCompressed(sendUpload, file, { confirmFn, onProgress } = {}) {
  const sizeMB = Math.round(file.size / 1048576);
  if (confirmFn && !(await confirmFn({ sizeMB }))) {
    return { error: new Error("Envio cancelado: o PDF passa do limite de tamanho do armazenamento.") };
  }
  let lastError = null;
  for (let i = 0; i < COMPRESS_LEVELS.length; i++) {
    const blob = await compressPdfLossy(file, COMPRESS_LEVELS[i], (p, n) => onProgress?.(`Comprimindo… ${p}/${n} páginas${i ? ` (tentativa ${i + 1})` : ""}`));
    if (blob.size > SAFE_BYTES || blob.size >= file.size) continue;
    onProgress?.("Enviando…");
    const { error } = await sendUpload(blob);
    if (!error) return { error: null, from: file.size, to: blob.size };
    lastError = error;
    if (!isSizeLimitError(error)) return { error };
  }
  return { error: lastError || new Error("Não consegui reduzir o PDF o bastante para caber no limite do armazenamento.") };
}
