import { useState, useEffect, useCallback } from "react";
import { supabase, cloudConfigured } from "./supabaseClient";
import { cleanForDb } from "./cleanForDb";
import { loadLocal, saveLocal } from "./storage";
import { useIdbPersistentState } from "./idbStorage";
import { isOffline, isNetworkError, enqueue, newId } from "./offlineQueue";

const uid = () => Date.now() + Math.random();

// Cache local (localStorage) do último resultado de cada tabela — evita
// rebuscar tudo do Supabase toda vez que o PWA é reaberto (fechar e abrir de
// novo é muito comum em app instalado no celular). Se o cache ainda estiver
// "fresco" (dentro do TTL), a tela usa ele direto e nenhuma requisição sai.
// Passado o TTL, a próxima abertura busca do servidor de novo normalmente.
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutos (era 5 — reabrir o app várias vezes ao longo do dia gerava refetch completo de novo a cada reabertura)
const cacheKey = (table, userId) => `cache:${table}:${userId}`;

// table: nome da tabela no Supabase (e também a chave usada no localStorage)
// initialData: dados de exemplo usados apenas no modo local, na primeira vez
// session: sessão atual do Supabase (null se deslogado)
// order: "asc" | "desc" — em que ordem os itens novos entram na lista
// opts.listSelect: colunas buscadas na listagem inicial (fetchCloud). Por
// padrão "*" (todas). Passe uma lista enxuta (ex.: sem campos de texto/JSON
// grandes como anotações e desenhos) pra tabelas com colunas pesadas que só
// são necessárias quando o item é aberto — combine com fetchFull(id) pra
// buscar a linha inteira nesse momento, sem pesar a listagem.
export function useEntity(table, initialData, session, order = "asc", opts = {}) {
  const { orderable = false, listSelect = "*", enabled = true, ttlMs = CACHE_TTL_MS, gteColumn = null, gteValue = null, orFilter = null } = opts;
  // gteColumn/gteValue e orFilter: filtro opcional de "janela" aplicado na
  // busca da nuvem — pra tabelas de histórico que crescem sem limite (ex.:
  // um log por dia, um registro por conclusão) mas cuja tela só mostra os
  // últimos N dias. Sem isso, cada reabertura baixaria anos de linhas que
  // nunca aparecem na UI. Mesmo problema que "transactions" já resolvia com
  // paginação por mês (ver useTransactions.js) — aqui, como não há "carregar
  // mês anterior" nessas telas, um corte fixo (gte) já resolve.
  // gteColumn/gteValue vira "coluna >= valor" (ex.: date >= corte); orFilter
  // é uma string de filtro OR do PostgREST já pronta (ex.: pra manter todo
  // item pendente inteiro, mas só os concluídos dentro da janela). Use um ou
  // outro conforme a tabela precisar — nunca os dois ao mesmo tempo aqui.
  // enabled=false adia a PRIMEIRA busca na nuvem (ex.: tabela de uma aba que
  // ainda não foi aberta nesta sessão) — nenhuma requisição sai até virar
  // true. Note que isso não muda o modo (cloud continua cloud): inserções,
  // remoções etc. feitas antes de "enabled" virar true (o que não deveria
  // acontecer, já que a aba que as dispara só renderiza depois) continuam
  // indo para o Supabase normalmente — só o fetch da listagem é adiado.
  const cloud = cloudConfigured && !!session;
  const userId = session?.user?.id || null;
  const [localData, setLocalData, localLoaded] = useIdbPersistentState(table, initialData);

  // Estado inicial já tenta ler o cache local — assim a tela mostra algo na
  // hora, em vez de ficar em branco até a primeira resposta da rede.
  const [cloudData, setCloudDataRaw] = useState(() => {
    if (!cloudConfigured || !userId) return [];
    return loadLocal(cacheKey(table, userId), null)?.data || [];
  });
  const [cloudLoading, setCloudLoading] = useState(cloud && enabled && cloudData.length === 0);
  const [error, setError] = useState(null);

  // Toda vez que os dados em memória mudam (por fetch OU por add/update/
  // remove/reorder), grava também no cache local — assim uma mutação feita
  // agora já fica disponível pro cache na próxima reabertura do PWA, mesmo
  // que o TTL do fetch original ainda não tenha vencido.
  const setCloudData = useCallback(
    (updater) => {
      setCloudDataRaw((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (cloudConfigured && userId) saveLocal(cacheKey(table, userId), { data: next, ts: Date.now() });
        return next;
      });
    },
    [table, userId]
  );

  const fetchCloud = useCallback(
    async (force = false) => {
      if (!cloud || (!enabled && !force)) {
        // Aba ainda não visitada nesta sessão: não gasta egress buscando uma
        // lista que talvez nunca seja vista. refresh() (force=true) ainda
        // funciona normalmente se for chamado explicitamente.
        setCloudLoading(false);
        return;
      }
      if (!force) {
        const cached = loadLocal(cacheKey(table, userId), null);
        if (cached && Date.now() - cached.ts < ttlMs) {
          // Cache ainda fresco — usa direto, sem gastar egress nenhum.
          setCloudDataRaw(cached.data);
          setCloudLoading(false);
          return;
        }
      }
      setCloudLoading(true);
      let query = supabase.from(table).select(listSelect);
      if (gteColumn && gteValue) query = query.gte(gteColumn, gteValue);
      if (orFilter) query = query.or(orFilter);
      query = orderable
        ? query.order("sort_order", { ascending: true, nullsFirst: false }).order("created_at", { ascending: order === "asc" })
        : query.order("created_at", { ascending: order === "asc" });
      const { data, error } = await query;
      if (error) {
        console.error(error);
        setError(error.message);
      } else {
        setCloudData(data || []);
      }
      setCloudLoading(false);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [cloud, enabled, table, order, orderable, listSelect, ttlMs, userId, setCloudData, gteColumn, gteValue, orFilter]
  );

  useEffect(() => {
    let active = true;
    fetchCloud().catch((e) => {
      if (active) console.error(e);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloud, enabled, table, userId]);

  const data = cloud ? cloudData : localData;
  // No modo nuvem, "carregando" é o fetch do Supabase; no modo local, é só
  // o instante inicial (bem curto) até o IndexedDB responder — evita mostrar
  // os dados de exemplo (initialData) antes do dado real do usuário chegar.
  const loading = cloud ? cloudLoading : !localLoaded;

  const add = useCallback(
    async (row) => {
      row = cleanForDb(row);
      if (cloud) {
        // Sem internet: grava na tela/cache agora e envia depois (fila offline, ver offlineQueue.js).
        const queueInsert = () => {
          const full = { ...row, id: row.id || newId(), user_id: session.user.id };
          enqueue(session.user.id, { kind: "insert", table, row: full });
          const item = { ...full, created_at: new Date().toISOString() };
          setCloudData((d) => (order === "desc" ? [item, ...d] : [...d, item]));
          return item;
        };
        if (isOffline()) return queueInsert();
        const { data: inserted, error } = await supabase
          .from(table)
          .insert({ ...row, user_id: session.user.id })
          .select()
          .maybeSingle();
        if (error) {
          if (isNetworkError(error)) return queueInsert();
          console.error("Supabase insert error:", error);
          alert("Não foi possível salvar: " + error.message);
          return null;
        }
        setCloudData((d) => (order === "desc" ? [inserted, ...d] : [...d, inserted]));
        return inserted;
      } else {
        const item = { id: uid(), ...row };
        setLocalData((d) => (order === "desc" ? [item, ...d] : [...d, item]));
      }
    },
    [cloud, table, session, order, setLocalData, setCloudData]
  );

  const remove = useCallback(
    async (id) => {
      if (cloud) {
        const queueDelete = () => {
          enqueue(userId, { kind: "delete", table, id });
          setCloudData((d) => d.filter((x) => x.id !== id));
        };
        if (isOffline()) return queueDelete();
        const { error } = await supabase.from(table).delete().eq("id", id);
        if (error) {
          if (isNetworkError(error)) return queueDelete();
          alert("Não foi possível excluir: " + error.message);
          return;
        }
        setCloudData((d) => d.filter((x) => x.id !== id));
      } else {
        setLocalData((d) => d.filter((x) => x.id !== id));
      }
    },
    [cloud, table, userId, setLocalData]
  );

  const update = useCallback(
    async (id, patch) => {
      patch = cleanForDb(patch);
      if (cloud) {
        const applyLocal = () => {
          let merged = null;
          setCloudData((d) => d.map((x) => { if (x.id !== id) return x; merged = { ...x, ...patch }; return merged; }));
          return merged;
        };
        const queueUpdate = () => { enqueue(userId, { kind: "update", table, id, patch }); return applyLocal(); };
        if (isOffline()) return queueUpdate();
        // Pede de volta só o "id" (não a linha inteira) — o cliente já tem
        // os dados que acabou de enviar em `patch`, então baixar tudo de
        // novo (capa em base64, drawings, etc.) a cada troca de página, nota
        // digitada ou favorito marcado seria egress desperdiçado. O "id" só
        // serve pra confirmar que a linha existe; os dados vêm do merge local.
        const { data: updated, error } = await supabase
          .from(table)
          .update(patch)
          .eq("id", id)
          .select("id")
          .maybeSingle();
        if (error) {
          if (isNetworkError(error)) return queueUpdate();
          console.error("Supabase update error:", error);
          alert("Não foi possível atualizar: " + error.message);
          return null;
        }
        if (!updated) {
          console.error("Supabase update returned no row for id:", id);
          alert("Não foi possível atualizar: o item não foi encontrado no banco de dados.");
          return null;
        }
        return applyLocal();
      } else {
        setLocalData((d) => d.map((x) => (x.id === id ? { ...x, ...patch } : x)));
      }
    },
    [cloud, table, userId, setLocalData]
  );

  const reorder = useCallback(
    async (newList) => {
      if (cloud) {
        setCloudData(newList);
        try {
          await Promise.all(
            newList.map((item, idx) =>
              supabase.from(table).update({ sort_order: idx }).eq("id", item.id)
            )
          );
        } catch (e) {
          console.error(e);
        }
      } else {
        setLocalData(newList);
      }
    },
    [cloud, table, setLocalData]
  );

  // Busca a linha inteira (todas as colunas) de um único item — usado pra
  // completar, no momento de abrir, as colunas pesadas que a listagem (com
  // listSelect enxuto) deixou de fora. Devolve o item já mesclado com o que
  // já estava em memória, e atualiza o cloudData pra não buscar de novo.
  // opts.heavyKey: nome da coluna pesada (ex.: "content"). Se ela já está em memória (item aberto antes nesta sessão) e o
  // servidor continua com o mesmo updated_at (consulta minúscula), devolve o que já se tem em vez de baixar tudo de novo.
  const fetchFull = useCallback(
    async (id, opts = {}) => {
      if (!cloud) return localData.find((x) => x.id === id) || null;
      const mem = cloudData.find((x) => x.id === id);
      if (opts.heavyKey && mem && mem[opts.heavyKey] != null && mem.updated_at) {
        const { data: head, error: headErr } = await supabase.from(table).select("updated_at").eq("id", id).maybeSingle();
        if (!headErr && head?.updated_at && Date.parse(head.updated_at) === Date.parse(mem.updated_at)) return mem;
      }
      const { data: row, error } = await supabase.from(table).select("*").eq("id", id).maybeSingle();
      if (error) {
        console.error("Supabase fetchFull error:", error);
        return cloudData.find((x) => x.id === id) || null;
      }
      if (!row) return cloudData.find((x) => x.id === id) || null;
      setCloudData((d) => d.map((x) => (x.id === id ? { ...x, ...row } : x)));
      return row;
    },
    [cloud, table, cloudData, localData]
  );

  const refresh = useCallback(() => fetchCloud(true), [fetchCloud]);

  return { data, add, remove, update, reorder, loading, error, cloud, refresh, fetchFull };
}
