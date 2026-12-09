import { supabase } from "./supabaseClient";

// Fotos das Conquistas. Mesmo padrão dos outros buckets de imagem do app
// (público, uma pasta por usuário): <user_id>/<conquista_id>-<foto_id>.jpg
// No modo local (sem login) a foto vira data URL e fica no próprio registro (IndexedDB).
const BUCKET = "achievement_images";
const MAX_SIDE = 1600;
const QUALITY = 0.82;

export const isStoredAchievementImage = (url) => typeof url === "string" && url.includes(`/${BUCKET}/`);

const pathFor = (userId, achievementId, photoId) => `${userId}/${achievementId}-${photoId}.jpg`;

// Desenha a foto reduzida num canvas (lê via object URL — não cria uma cópia base64 do arquivo original,
// que em foto de câmera pode ter vários MB).
function drawToCanvas(file) {
  return new Promise((resolve, reject) => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error("Arquivo não é uma imagem válida")); };
    img.onload = () => {
      URL.revokeObjectURL(src);
      const ratio = Math.min(MAX_SIDE / img.width, MAX_SIDE / img.height, 1);
      const w = Math.max(1, Math.round(img.width * ratio));
      const h = Math.max(1, Math.round(img.height * ratio));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // JPEG não tem transparência: sem isso o fundo transparente ficaria preto
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas);
    };
    img.src = src;
  });
}

export async function photoToBlob(file) {
  const canvas = await drawToCanvas(file);
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Falha ao gerar imagem"))), "image/jpeg", QUALITY);
  });
}

export async function photoToDataUrl(file) {
  const canvas = await drawToCanvas(file);
  return canvas.toDataURL("image/jpeg", QUALITY);
}

export async function uploadAchievementPhoto(userId, achievementId, photoId, blob) {
  const path = pathFor(userId, achievementId, photoId);
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function deleteAchievementPhotos(userId, achievementId, photoIds) {
  const paths = (photoIds || []).map((id) => pathFor(userId, achievementId, id));
  if (!paths.length) return;
  await supabase.storage.from(BUCKET).remove(paths);
}
