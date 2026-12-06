import { supabase } from "./supabaseClient";

// Pede ao servidor um connect token novo (dura 30 min) para abrir o widget Pluggy Connect.
export async function getPluggyConnectToken(itemId) {
  const { data, error } = await supabase.functions.invoke("pluggy-connect-token", {
    body: itemId ? { itemId } : {},
  });
  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  return data.connectToken;
}

// Depois que o widget conecta o banco (onSuccess), manda o itemId pro servidor
// buscar as contas/transações na Pluggy e importar pro Libano.
// refresh = true: antes de ler, manda a Pluggy buscar dados novos no banco (mais lento, mas traz o saldo de agora).
export async function syncPluggyItem(itemId, { refresh = false } = {}) {
  const { data, error } = await supabase.functions.invoke("pluggy-sync", {
    body: { itemId, refresh },
  });
  if (error) {
    // respostas 4xx/5xx da função trazem o motivo em JSON ({ error }); mostra ele em vez da mensagem genérica
    let msg = error.message;
    try { const body = await error.context?.json?.(); if (body?.error) msg = body.error; } catch { /* mantém a genérica */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data; // { institutionName, accounts, imported, skipped }
}

// Atualiza todas as conexões bancárias do usuário: pede dados novos ao banco (via Pluggy) e atualiza saldos, cartões,
// investimentos e movimentações. As conexões rodam em paralelo; uma que falhe não impede as outras.
export async function syncAllBankConnections() {
  const { data, error } = await supabase.from("bank_connections").select("item_id, institution_name");
  if (error) throw error;
  const list = data || [];
  const results = await Promise.allSettled(list.map((c) => syncPluggyItem(c.item_id, { refresh: true })));
  let imported = 0, balances = 0, debts = 0, pending = 0, refreshFailed = 0, refreshUnsupported = 0, newCount = 0, newIn = 0, newOut = 0;
  const errors = [];
  const refreshDetails = []; // motivo que a Pluggy deu ao recusar o pedido de dados novos
  results.forEach((res, i) => {
    if (res.status === "fulfilled") {
      const r = res.value;
      imported += r.imported || 0;
      newCount += r.newCount || 0; newIn += r.newIn || 0; newOut += r.newOut || 0;
      balances += r.balances || 0;
      debts += r.debts || 0;
      if (r.pending) pending++;
      if (r.refresh === "unsupported") refreshUnsupported++;
      if (r.refresh === "failed") { refreshFailed++; if (r.refreshError) refreshDetails.push(`${list[i]?.institution_name || "Banco"} — ${r.refreshError}`); }
    } else {
      const name = list[i]?.institution_name || "Banco";
      errors.push(`${name}: ${res.reason?.message || "não foi possível atualizar."}`);
    }
  });
  if (list.length > 0 && errors.length === list.length) throw new Error(errors[0]);
  return { connections: list.length, imported, balances, debts, pending, refreshFailed, refreshUnsupported, newCount, newIn, newOut, refreshDetails, errors };
}
