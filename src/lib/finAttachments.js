import { supabase } from "./supabaseClient";

// Comprovantes das movimentações: bucket privado "fin_attachments", pasta por usuário (<user_id>/<movimentação>/<arquivo>).
// As políticas do bucket (schema.sql) garantem que só o dono acessa. Imagens são reduzidas antes do envio (menos egress/armazenamento).
const BUCKET = "fin_attachments";
const MAX_BYTES = 5 * 1024 * 1024;

function shrinkImage(file, maxSide = 1600, quality = 0.8) {
  return new Promise((resolve) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return resolve(file);
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => { URL.revokeObjectURL(url); resolve(b && b.size < file.size ? b : file); }, "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

export async function uploadTxAttachment(userId, txId, file) {
  const blob = await shrinkImage(file);
  if (blob.size > MAX_BYTES) throw new Error("O comprovante passa de 5 MB. Envie um arquivo menor.");
  const safe = String(file.name || "comprovante").normalize("NFD").replace(/[^\w.\-]+/g, "_").slice(-60);
  const path = `${userId}/${txId}/${Date.now()}-${safe}`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || file.type || "application/octet-stream", upsert: false });
  if (error) throw error;
  return path;
}
export async function openTxAttachment(path) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 300);
  if (error) throw error;
  window.open(data.signedUrl, "_blank", "noopener");
}
export async function deleteTxAttachment(path) {
  if (!path) return;
  const { error } = await supabase.storage.from(BUCKET).remove([path]);
  if (error) console.error("remover comprovante:", error);
}
