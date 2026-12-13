import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { supabase, cloudConfigured } from "./supabaseClient";
import { useIdbPersistentState } from "./idbStorage";
import { loadLocal, saveLocal } from "./storage";
import { isOffline, isNetworkError, enqueue, newId, subscribeOutbox } from "./offlineQueue";
import { cleanForDb } from "./cleanForDb";

// "transactions" é a única tabela que cresce sem limite (é o extrato
// financeiro completo, ano após ano) — por isso tem um hook próprio, em vez
// de usar useEntity: em vez de baixar TODAS as movimentações de uma vez,
// cada mês só é buscado quando é efetivamente preciso (mês selecionado na
// Visão Geral/Orçamento, ou quando a pessoa pede "carregar mês anterior" na
// aba Movimentações). O saldo total (Visão Geral) não depende disso — vem
// calculado direto do banco por get_transactions_balance() (ver schema.sql).
//
// A coluna "date" (texto) tem dois formatos possíveis: o atual, "AAAA-MM-DD"
// (com ano, comparável por intervalo), e um formato antigo, "DD/MM" (sem
// ano, de antes da correção que passou a gravar o ano) — que só dá pra
// filtrar pelo mês mesmo, ignorando o ano (mesma regra que o app já usava
// no cliente antes dessa mudança).
//
// Cache local (localStorage) por mês, igual ao useEntity: sem isso, o mês
// selecionado na Visão Geral (que carrega sozinho ao abrir o app) era
// rebaixado do Supabase toda vez que o PWA era reaberto — mesmo poucos
// segundos depois de já ter sido carregado. TTL curto (5 min, menor que os
// 15 min do useEntity) porque transações mudam com mais frequência ao longo
// do dia (novo gasto lançado, importação do banco).
const MONTH_CACHE_TTL_MS = 5 * 60 * 1000;
const monthCacheKey = (userId, ym) => `transactions-month:${userId}:${ym}`;

const monthOf = (ym) => ym.slice(5, 7);
const monthStartDate = (ym) => `${ym}-01`;
const monthEndDate = (ym) => {
  const [y, m] = ym.split("-").map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
};

async function fetchMonthRows(ym) {
  const mm = monthOf(ym);
  const { data, error } = await supabase
    .from("transactions")
    .select("*")
    .or(`and(date.gte.${monthStartDate(ym)},date.lt.${monthEndDate(ym)}),date.like.%/${mm}`)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export function useTransactions(session, initialData) {
  const cloud = cloudConfigured && !!session;
  const userId = session?.user?.id || null;
  const [localData, setLocalData, localLoaded] = useIdbPersistentState("transactions", initialData);

  const [monthsData, setMonthsData] = useState({}); // { "AAAA-MM": linhas[] }
  const [loadedMonths, setLoadedMonths] = useState(() => new Set());
  const [loadingCount, setLoadingCount] = useState(0);
  const [error, setError] = useState(null);
  // Espelha loadedMonths de forma síncrona (o state só atualiza depois do
  // próximo render) — usado só pra decidir, na hora, se um mês já foi
  // pedido antes e pode ser ignorado, sem disparar o mesmo fetch 2x.
  const loadedRef = useRef(new Set());

  // Troca de conta (login/logout/outra conta): zera o cache de meses —
  // cada conta tem seu próprio histórico.
  useEffect(() => {
    setMonthsData({});
    setLoadedMonths(new Set());
    loadedRef.current = new Set();
  }, [userId]);

  const loadMonth = useCallback(
    (ym, force = false) => {
      if (!cloud) return Promise.resolve();
      if (!force && loadedRef.current.has(ym)) return Promise.resolve();
      // Cache local com TTL: se esse mês já foi buscado recentemente (numa
      // sessão anterior do app, ex.: reabriu o PWA há pouco), usa direto do
      // localStorage e não gasta egress nenhum nessa abertura.
      if (!force) {
        const cached = loadLocal(monthCacheKey(userId, ym), null);
        if (cached && Date.now() - cached.ts < MONTH_CACHE_TTL_MS) {
          loadedRef.current.add(ym);
          setMonthsData((d) => ({ ...d, [ym]: cached.rows }));
          setLoadedMonths((s) => new Set(s).add(ym));
          return Promise.resolve();
        }
      }
      loadedRef.current.add(ym);
      setLoadingCount((n) => n + 1);
      return fetchMonthRows(ym)
        .then((rows) => {
          setMonthsData((d) => ({ ...d, [ym]: rows }));
          setLoadedMonths((s) => new Set(s).add(ym));
          saveLocal(monthCacheKey(userId, ym), { rows, ts: Date.now() });
        })
        .catch((e) => {
          console.error(e);
          setError(e.message);
          loadedRef.current.delete(ym); // permite tentar de novo depois
          // Sem internet: mostra a última cópia guardada desse mês (mesmo vencida) em vez de uma lista vazia.
          const stale = loadLocal(monthCacheKey(userId, ym), null);
          if (stale?.rows) {
            setMonthsData((d) => ({ ...d, [ym]: stale.rows }));
            setLoadedMonths((s) => new Set(s).add(ym));
          }
        })
        .finally(() => setLoadingCount((n) => n - 1));
    },
    [cloud, userId]
  );

  // Memoizado: sem isso, esse array era recriado (nova referência) a cada
  // render do componente que usa o hook, mesmo sem nenhum mês novo carregado
  // — o que fazia o saldo (ver App, cloudBalance) ser reconsultado no banco
  // a cada render, e não só quando as transações de fato mudavam.
  const cloudData = useMemo(
    () => Object.keys(monthsData).sort().reverse().flatMap((ym) => monthsData[ym]),
    [monthsData]
  );
  const data = cloud ? cloudData : localData;
  const loading = cloud ? loadingCount > 0 && loadedMonths.size === 0 : !localLoaded;

  // Contador que só avança quando o saldo total (calculado no banco, ver
  // get_transactions_balance) pode de fato ter mudado: uma transação foi
  // adicionada/removida, ou uma importação do banco trouxe novas. Carregar
  // mais um mês (loadMonth) NÃO mexe nesse contador — o saldo já veio do
  // servidor considerando todas as transações, não só as carregadas no
  // cliente, então não há motivo pra reconsultar o saldo só por isso.
  const [balanceVersion, setBalanceVersion] = useState(0);

  // Depois que as alterações feitas offline são enviadas, o saldo do banco pode ter mudado.
  useEffect(() => subscribeOutbox((ev) => { if (ev === "flushed") setBalanceVersion((v) => v + 1); }), []);

  // Grava o cache local de um mês SÓ se esse mês já foi carregado por inteiro: um mês que só tem a linha recém-criada
  // (ex.: parcela futura) não pode ser guardado como se estivesse completo, senão a próxima abertura mostraria o mês incompleto.
  const persistMonth = useCallback((ym, rows) => {
    if (loadedRef.current.has(ym)) saveLocal(monthCacheKey(userId, ym), { rows, ts: Date.now() });
  }, [userId]);
  const byCreatedDesc = (a, b) => String(b.created_at || "").localeCompare(String(a.created_at || ""));
  // Coloca uma linha no mês dela (sem marcar o mês como carregado).
  const placeRow = useCallback((row) => {
    const ym = String(row.date || "").slice(0, 7);
    setMonthsData((d) => {
      const rows = [row, ...(d[ym] || []).filter((x) => x.id !== row.id)].sort(byCreatedDesc);
      persistMonth(ym, rows);
      return { ...d, [ym]: rows };
    });
  }, [persistMonth]);

  const add = useCallback(
    async (row) => {
      if (cloud) {
        const place = (inserted) => {
          placeRow(inserted);
          setBalanceVersion((v) => v + 1);
          return inserted;
        };
        // Sem internet: aparece na hora e é enviada depois (fila offline).
        const queueInsert = () => {
          const full = { ...row, id: row.id || newId(), user_id: userId };
          enqueue(userId, { kind: "insert", table: "transactions", row: full });
          return place({ ...full, created_at: new Date().toISOString() });
        };
        if (isOffline()) return queueInsert();
        const { data: inserted, error } = await supabase
          .from("transactions")
          .insert({ ...row, user_id: userId })
          .select()
          .maybeSingle();
        if (error) {
          if (isNetworkError(error)) return queueInsert();
          console.error("Supabase insert error:", error);
          alert("Não foi possível salvar: " + error.message);
          return null;
        }
        return place(inserted);
      } else {
        const item = { id: Date.now() + Math.random(), ...row };
        setLocalData((d) => [item, ...d]);
        return item;
      }
    },
    [cloud, userId, setLocalData, placeRow]
  );

  const remove = useCallback(
    async (id) => {
      if (cloud) {
        const dropLocal = () => {
          setMonthsData((d) => {
            const next = {};
            for (const ym in d) {
              next[ym] = d[ym].filter((x) => x.id !== id);
              if (next[ym].length !== d[ym].length) persistMonth(ym, next[ym]);
            }
            return next;
          });
          setBalanceVersion((v) => v + 1);
        };
        const queueDelete = () => { enqueue(userId, { kind: "delete", table: "transactions", id }); dropLocal(); };
        if (isOffline()) return queueDelete();
        const { error } = await supabase.from("transactions").delete().eq("id", id);
        if (error) {
          if (isNetworkError(error)) return queueDelete();
          alert("Não foi possível excluir: " + error.message);
          return;
        }
        dropLocal();
      } else {
        setLocalData((d) => d.filter((x) => x.id !== id));
      }
    },
    [cloud, userId, setLocalData, persistMonth]
  );

  // Edita uma movimentação (ex.: confirmar um pagamento agendado, trocar conta/categoria/data). Funciona offline (fila).
  const update = useCallback(
    async (id, patch) => {
      patch = cleanForDb(patch);
      if (cloud) {
        const applyLocal = () => {
          setMonthsData((d) => {
            let found = null;
            const next = {};
            for (const ym in d) next[ym] = d[ym].filter((x) => { if (x.id === id) { found = x; return false; } return true; });
            if (!found) return d;
            const merged = { ...found, ...patch };
            const toYm = String(merged.date || "").slice(0, 7);
            next[toYm] = [merged, ...(next[toYm] || [])].sort(byCreatedDesc);
            for (const ym in next) persistMonth(ym, next[ym]);
            return next;
          });
          setBalanceVersion((v) => v + 1);
          return true;
        };
        const queueUpdate = () => { enqueue(userId, { kind: "update", table: "transactions", id, patch }); return applyLocal(); };
        if (isOffline()) return queueUpdate();
        const { data: updated, error } = await supabase.from("transactions").update(patch).eq("id", id).select("id").maybeSingle();
        if (error) {
          if (isNetworkError(error)) return queueUpdate();
          console.error("Supabase update error:", error);
          alert("Não foi possível atualizar: " + error.message);
          return false;
        }
        if (!updated) { alert("Não foi possível atualizar: a movimentação não foi encontrada."); return false; }
        return applyLocal();
      } else {
        setLocalData((d) => d.map((x) => (x.id === id ? { ...x, ...patch } : x)));
        return true;
      }
    },
    [cloud, userId, setLocalData, persistMonth]
  );

  // Insere várias movimentações de uma vez (parcelamento, divisão, transferência). Offline: todas entram na fila.
  const addMany = useCallback(
    async (rowsIn) => {
      const list = rowsIn.map((r) => cleanForDb(r));
      if (!list.length) return [];
      if (cloud) {
        const queueAll = () => list.map((row) => {
          const full = { ...row, id: row.id || newId(), user_id: userId };
          enqueue(userId, { kind: "insert", table: "transactions", row: full });
          const item = { ...full, created_at: new Date().toISOString() };
          placeRow(item);
          return item;
        }).map((x) => { setBalanceVersion((v) => v + 1); return x; });
        if (isOffline()) return queueAll();
        const { data: inserted, error } = await supabase.from("transactions").insert(list.map((r) => ({ ...r, user_id: userId }))).select();
        if (error) {
          if (isNetworkError(error)) return queueAll();
          console.error("Supabase insert error:", error);
          alert("Não foi possível salvar: " + error.message);
          return null;
        }
        (inserted || []).forEach(placeRow);
        setBalanceVersion((v) => v + 1);
        return inserted || [];
      } else {
        const items = list.map((r) => ({ id: Date.now() + Math.random(), ...r }));
        setLocalData((d) => [...items, ...d]);
        return items;
      }
    },
    [cloud, userId, setLocalData, placeRow]
  );

  // Recarrega (forçado) todos os meses já vistos — usado depois de importar
  // movimentações do banco, pra pegar as novas sem perder o que já tava carregado.
  // Também avança balanceVersion: uma importação pode trazer dezenas de
  // transações novas de uma vez, então o saldo do banco precisa ser
  // reconsultado depois dela.
  const refresh = useCallback(() => {
    if (!cloud) return;
    Array.from(loadedRef.current).forEach((ym) => loadMonth(ym, true));
    setBalanceVersion((v) => v + 1);
  }, [cloud, loadMonth]);

  return { data, add, addMany, update, remove, loading, error, cloud, refresh, loadMonth, loadedMonths, loadingAny: loadingCount > 0, balanceVersion, userId };
}
