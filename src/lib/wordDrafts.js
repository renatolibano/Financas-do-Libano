// Rascunho local de recuperação do Word: espelho do que está no editor, gravado no aparelho (localStorage quando o documento é pequeno,
// por ser síncrono e sobreviver a um fechamento brusco; IndexedDB quando é grande). É apagado assim que o salvamento é confirmado e
// oferecido para recuperação se o documento for reaberto com alterações que não chegaram a ser salvas (queda, aba fechada, erro de rede).
import { idbGet, idbSet, idbDelete } from "./idbStorage";

const idbKey = (id) => `word_draft:${id}`;
const lsKey = (id) => `libano.word.draft.${id}`;
const LS_MAX = 1500000; // caracteres

export async function saveWordDraft(docId, draft) {
  if (!docId || !draft) return false;
  const small = (draft.content || "").length < LS_MAX;
  if (small) {
    try { localStorage.setItem(lsKey(docId), JSON.stringify(draft)); return true; } catch { /* cota cheia: tenta o IndexedDB */ }
  } else { try { localStorage.removeItem(lsKey(docId)); } catch { /* sem localStorage */ } }
  try { return !!(await idbSet(idbKey(docId), draft)); } catch { return false; }
}

export async function loadWordDraft(docId) {
  if (!docId) return null;
  let a = null, b = null;
  try { a = JSON.parse(localStorage.getItem(lsKey(docId)) || "null"); } catch { a = null; }
  try { b = await idbGet(idbKey(docId), null); } catch { b = null; }
  return [a, b].filter((d) => d && typeof d.content === "string").sort((x, y) => (y.ts || 0) - (x.ts || 0))[0] || null;
}

export async function deleteWordDraft(docId) {
  if (!docId) return;
  try { localStorage.removeItem(lsKey(docId)); } catch { /* sem localStorage */ }
  try { await idbDelete(idbKey(docId)); } catch { /* sem IndexedDB */ }
}
