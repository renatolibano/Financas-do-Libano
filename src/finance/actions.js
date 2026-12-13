import { supabase, cloudConfigured } from "../lib/supabaseClient";
import { deleteTxAttachment } from "../lib/finAttachments";
import { r2, num, debtRemainingOf, normalizeSchedule, pendingOccurrences, occurrenceRow, parseScheduleKey, todayISO, addDays, monthStart, ymOf } from "./calc";

// Exclui uma movimentação desfazendo o que ela causou em outras partes, para os números nunca ficarem inconsistentes:
//  • pagamento de dívida → remove o registro no histórico da dívida e devolve o valor ao saldo devedor;
//  • comprovante → apaga o arquivo.
export async function deleteTransactionCascade({ tx, entity, debts, debtPayments, fixed, recurring }) {
  if (tx.debt_id && debts && debtPayments) {
    const pay = debtPayments.data.find((p) => p.transaction_id === tx.id);
    const debt = debts.data.find((d) => d.id === tx.debt_id);
    if (pay) await debtPayments.remove(pay.id);
    if (debt) await revertDebtPayment(debt, debts, num(pay ? pay.amount : tx.value));
  }
  if (tx.attachment_path && cloudConfigured) deleteTxAttachment(tx.attachment_path);
  // Ocorrência gerada por um pagamento fixo/recorrente: excluir significa "pular este mês" (senão o gerador a recriaria).
  if (tx.recurrence_key) await skipOccurrence(tx.recurrence_key, { fixed, recurring });
  await entity.remove(tx.id);
}

// Desfaz o efeito de um pagamento no saldo da dívida.
export async function revertDebtPayment(debt, debts, amount) {
  const patch = { paid: Math.max(0, r2(num(debt.paid) - amount)) };
  if (debt.current_balance != null && debt.current_balance !== "") patch.current_balance = r2(num(debt.current_balance) + amount);
  await debts.update(debt.id, patch);
}

// Exclui todas as parcelas de uma compra parcelada (mesmo grupo), inclusive as de meses ainda não carregados.
export async function deleteInstallmentGroup({ group, entity }) {
  if (entity.cloud) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) { alert("Para excluir todas as parcelas é preciso estar online."); return false; }
    const { error } = await supabase.from("transactions").delete().eq("installment_group", group);
    if (error) { alert("Não foi possível excluir as parcelas: " + error.message); return false; }
    entity.refresh();
    return true;
  }
  const ids = entity.data.filter((x) => x.installment_group === group).map((x) => x.id);
  for (const id of ids) await entity.remove(id);
  return true;
}
export { debtRemainingOf };

// Marca uma ocorrência como dispensada no cadastro de origem (o gerador nunca mais a cria).
export async function skipOccurrence(key, { fixed, recurring }) {
  const p = parseScheduleKey(key);
  if (!p) return;
  const entity = p.source === "fixed" ? fixed : recurring;
  const item = entity?.data.find((x) => String(x.id) === String(p.id));
  if (!item) return;
  const list = Array.isArray(item.skipped_keys) ? item.skipped_keys : [];
  if (list.includes(key)) return;
  await entity.update(item.id, { skipped_keys: [...list, key].slice(-120) });
}

// Gera, como movimentações AGENDADAS, as ocorrências dos pagamentos fixos/recorrentes até `horizonDays` à frente.
// Nunca duplica: ignora o que já existe (mesma chave), o que foi dispensado e — na nuvem — o banco recusa chave repetida.
// Cadastros antigos sem data de início só geram do dia de hoje em diante (não inventa pagamentos do passado).
export async function generateScheduled({ tx, fixed, recurring, extra = [], today = todayISO(), horizonDays = 45 }) {
  const schedules = [
    ...fixed.data.map((x) => normalizeSchedule(x, "fixed")),
    ...recurring.data.map((x) => normalizeSchedule(x, "recurring")),
    ...extra.map((x) => normalizeSchedule(x.item, x.source)),
  ].filter((s, i, arr) => arr.findIndex((o) => o.source === s.source && String(o.id) === String(s.id)) === i) // sem cadastro repetido
    .map((s) => ({ ...s, start: s.start || today }));
  const from = monthStart(ymOf(today)), to = addDays(today, horizonDays);
  let existing;
  if (tx.cloud) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return 0;
    const { data, error } = await supabase.from("transactions").select("recurrence_key").not("recurrence_key", "is", null).gte("date", from).lte("date", to);
    if (error) { console.error("gerar agendadas:", error); return 0; }
    existing = new Set((data || []).map((r) => r.recurrence_key));
  } else {
    existing = new Set(tx.data.filter((r) => r.recurrence_key).map((r) => r.recurrence_key));
  }
  const pend = pendingOccurrences(schedules, from, to, existing).filter((o) => o.date >= today || !o.sch.start || o.date >= o.sch.start);
  if (!pend.length) return 0;
  const rows = pend.map(occurrenceRow);
  if (tx.cloud) {
    for (let i = 0; i < rows.length; i += 100) {
      const chunk = rows.slice(i, i + 100).map((r) => ({ ...r, user_id: tx.userId }));
      const { error } = await supabase.from("transactions").upsert(chunk, { onConflict: "user_id,recurrence_key", ignoreDuplicates: true });
      if (error) { console.error("gerar agendadas:", error); return 0; }
    }
    tx.refresh();
  } else {
    await tx.addMany(rows);
  }
  return rows.length;
}
