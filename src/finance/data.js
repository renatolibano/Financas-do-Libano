import { useState, useEffect, useMemo, useRef } from "react";
import { supabase, cloudConfigured } from "../lib/supabaseClient";
import { loadLocal, saveLocal } from "../lib/storage";
import { balancesFromRows, cardTotalsFromRows, cashEffect, num, r2 } from "./calc";

// Saldos por conta e totais por cartão. Na nuvem vêm calculados pelo Postgres (get_account_balances / get_card_balances),
// sem baixar o histórico inteiro; no modo local (sem nuvem) são calculados aqui com as mesmas regras (calc.js).
// Guarda a última resposta no aparelho para abrir sem internet. Se as funções ainda não existirem no banco
// (migração não rodada), "ok" fica false e o app continua funcionando só com o que já tinha.
export function useFinanceBalances(session, tx, accounts) {
  const cloud = cloudConfigured && !!session;
  const userId = session?.user?.id || null;
  const cacheKey = userId ? `fin-balances:${userId}` : null;
  const [state, setState] = useState(() => (cacheKey ? loadLocal(cacheKey, null) : null) || { byAccount: {}, unassigned: 0, cardTotals: {}, total: 0, ok: false });
  const accKey = accounts.map((a) => a.id + ":" + a.kind + ":" + a.initial_balance).join("|");

  useEffect(() => {
    if (!cloud) return;
    let active = true;
    (async () => {
      const [a, c] = await Promise.all([supabase.rpc("get_account_balances"), supabase.rpc("get_card_balances")]);
      if (!active) return;
      if (a.error || c.error) { console.error("saldos (migração pendente?):", a.error || c.error); setState((s) => ({ ...s, ok: false })); return; }
      const byAccount = {}; let unassigned = 0;
      (a.data || []).forEach((r) => { if (r.account_id == null) unassigned = num(r.balance); else byAccount[r.account_id] = r2(num(r.balance)); });
      const cardTotals = {};
      (c.data || []).forEach((r) => { cardTotals[r.card_id] = { purchases: r2(num(r.purchases)), payments: r2(num(r.payments)) }; });
      const next = { byAccount, unassigned: r2(unassigned), cardTotals, total: r2(Object.values(byAccount).reduce((x, y) => x + y, 0)), ok: true };
      setState(next);
      saveLocal(cacheKey, next);
    })().catch((e) => console.error(e));
    return () => { active = false; };
  }, [cloud, userId, tx.balanceVersion, accKey]);

  const local = useMemo(() => {
    if (cloud) return null;
    const b = balancesFromRows(accounts, tx.data);
    return { byAccount: b.byAccount, unassigned: b.unassigned, cardTotals: cardTotalsFromRows(tx.data), total: r2(Object.values(b.byAccount).reduce((x, y) => x + y, 0)), ok: true };
  }, [cloud, accounts, tx.data]);

  return cloud ? state : local;
}

// Total do efeito das movimentações no dinheiro, no modo local (na nuvem o App já usa get_transactions_balance).
export const localCashEffect = (rows) => cashEffect(rows);

// Busca movimentações fora da janela por mês (ex.: todas as compras de cartão, agendadas dos próximos 90 dias).
// build(q) recebe a query do Supabase já em .select("*") e devolve a query filtrada; filter(row) é a mesma regra no modo local.
// Refaz a busca sempre que o saldo "avança" (houve inclusão/edição/remoção) ou a chave muda.
export function useTxRows(tx, { key, build, filter, enabled = true }) {
  const cloud = cloudConfigured && !!tx.userId;
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const reqRef = useRef(0);
  const filterRef = useRef(filter); filterRef.current = filter;
  const buildRef = useRef(build); buildRef.current = build;
  useEffect(() => {
    if (!enabled || !cloud) return;
    const my = ++reqRef.current;
    setLoading(true);
    Promise.resolve(buildRef.current(supabase.from("transactions").select("*")))
      .then(({ data, error }) => { if (my !== reqRef.current) return; if (error) console.error(error); else setRows(data || []); })
      .catch((e) => console.error(e))
      .finally(() => { if (my === reqRef.current) setLoading(false); });
  }, [enabled, cloud, key, tx.balanceVersion, tx.userId]);
  const localRows = useMemo(() => (cloud || !enabled ? [] : tx.data.filter((r) => filterRef.current(r))), [cloud, enabled, tx.data, key]);
  return { rows: cloud ? rows : localRows, loading };
}
