// Edge Function: pluggy-sync
// Depois que o usuário conecta o banco pelo widget Pluggy Connect (que devolve
// um itemId), esta função busca as contas e as transações desse item na API
// da Pluggy e grava/atualiza tudo nas tabelas do Libano (bank_connections,
// bank_accounts — saldos, cartões e investimentos — e transactions), evitando duplicar movimentações já importadas.
//
// Deploy: supabase functions deploy pluggy-sync
// Usa os mesmos segredos da pluggy-connect-token:
//   PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET

import { createClient } from "jsr:@supabase/supabase-js@2";

const PLUGGY_CLIENT_ID = Deno.env.get("PLUGGY_CLIENT_ID");
const PLUGGY_CLIENT_SECRET = Deno.env.get("PLUGGY_CLIENT_SECRET");
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
// Endereço que a Pluggy chama quando um item é atualizado (função pluggy-webhook). Só existe se o segredo estiver configurado.
const PLUGGY_WEBHOOK_URL = Deno.env.get("PLUGGY_WEBHOOK_SECRET") && SUPABASE_URL
  ? `${SUPABASE_URL}/functions/v1/pluggy-webhook?token=${Deno.env.get("PLUGGY_WEBHOOK_SECRET")}`
  : null;

// Histórico buscado na primeira sincronização (a Pluggy guarda até 12 meses) e janela
// das sincronizações seguintes (só o recente, com folga pra movimentações que mudam de status).
const DAYS_BACK_FULL = 365;
const DAYS_BACK_INCREMENTAL = 30;
// Espera (máx.) a Pluggy terminar de ler o banco logo após conectar
const ITEM_POLL_MAX_MS = 60_000;
const ITEM_POLL_EVERY_MS = 3_000;
const INSERT_CHUNK = 200;
// Limite de segurança de páginas de transações por conta (500 por página)
const MAX_PAGES_PER_ACCOUNT = 10;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isoDaysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const day = (d: unknown) => (d ? String(d).slice(0, 10) : null);
const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
// Taxas dos empréstimos costumam vir em fração (0,0199 = 1,99%); se o número já vier em % (>= 1), mantém.
const pctRate = (v: unknown): number | null => {
  const n = num(v);
  if (n == null || n <= 0) return null;
  return Math.round((n < 1 ? n * 100 : n) * 100) / 100;
};
// soma k meses a uma data AAAA-MM-DD (mantém o dia, ajustando fim de mês)
const addMonthsDay = (iso: string, k: number): string => {
  const [y, m, d] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + k, Math.min(d, last))).toISOString().slice(0, 10);
};
// "110% do CDI", "12,5% a.a.", "IPCA + 6%" a partir do que a Pluggy manda (só monta o texto se houver taxa).
const rateLabel = (inv: any): string | null => {
  const rate = num(inv.rate) ?? num(inv.fixedAnnualRate);
  if (rate == null) return null;
  const f = String(rate).replace(".", ",");
  const t = String(inv.rateType || "").toUpperCase();
  if (t.includes("CDI")) return `${f}% do CDI`;
  if (t.includes("SELIC")) return `${f}% da Selic`;
  if (t.includes("IPCA")) return `IPCA + ${f}%`;
  if (t.includes("PRE") || t.includes("FIXED")) return `${f}% a.a.`;
  return `${f}%`;
};
// Tira da descrição o "PARC 03/10" / "03/10" que os bancos põem no fim (a parcela já vai em colunas separadas).
const cleanInstallmentName = (d: string) =>
  d.replace(/\s*\(?\bparc(?:ela)?\.?\s*\d+\s*(?:\/|de)\s*\d+\)?/gi, "").replace(/\s*\b\d{1,2}\s*\/\s*\d{1,2}\s*$/, "").trim() || d;
// dd/mm do vencimento (formato usado no campo "next" das dívidas)
const ddmm = (d: unknown) => {
  const v = day(d);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v.slice(8, 10)}/${v.slice(5, 7)}` : "—";
};

// Busca todas as páginas de uma listagem da Pluggy (results + next).
// Registra, na conta da Pluggy, o aviso "item/updated" apontando pra função pluggy-webhook. Conexões como o MeuPluggy não aceitam
// webhook por item nem pedido de atualização pela API, então é esse aviso da conta que traz os dados novos quando a Pluggy atualiza.
// Só faz algo se o segredo do webhook estiver configurado; qualquer falha é só registrada (nunca derruba a sincronização).
async function ensureAccountWebhook(headers: Record<string, string>) {
  if (!PLUGGY_WEBHOOK_URL) return;
  try {
    const list = await fetch("https://api.pluggy.ai/webhooks", { headers });
    if (list.ok) {
      const j = await list.json().catch(() => null);
      const arr = Array.isArray(j) ? j : j?.results;
      if (Array.isArray(arr) && arr.some((w: any) => w?.url === PLUGGY_WEBHOOK_URL)) return;
    }
    const res = await fetch("https://api.pluggy.ai/webhooks", {
      method: "POST",
      headers,
      body: JSON.stringify({ event: "item/updated", url: PLUGGY_WEBHOOK_URL }),
    });
    if (!res.ok) console.error("Pluggy webhook register error:", res.status, await res.text());
  } catch (err) {
    console.error("Pluggy webhook register error:", err);
  }
}

async function fetchAll(url: string, headers: Record<string, string>, maxPages = 10) {
  const out: any[] = [];
  let next: string | null = url;
  let page = 0;
  while (next && page < maxPages) {
    const res = await fetch(next, { headers });
    if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
    const data = await res.json();
    out.push(...(data.results || []));
    const base = next.split("?")[0];
    next = data.next ? (String(data.next).startsWith("http") ? data.next : `${base}${data.next}`) : null;
    page++;
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET) {
      return json({ error: "PLUGGY_CLIENT_ID / PLUGGY_CLIENT_SECRET não configurados no projeto Supabase." }, 500);
    }

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Não autenticado." }, 401);
    const body = await req.json().catch(() => ({}));

    // Dois jeitos de chamar: (a) o app, com a sessão do usuário — o RLS garante que só mexe nos próprios dados;
    // (b) a função pluggy-webhook, com a chave de serviço e o userId que ela achou no banco (atualização automática).
    let supabaseClient: any;
    let user: any;
    if (SUPABASE_SERVICE_ROLE_KEY && authHeader === `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`) {
      if (!body.userId) return json({ error: "userId é obrigatório." }, 400);
      supabaseClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
      user = { id: String(body.userId) };
    } else {
      supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: authHeader } },
      });
      const {
        data: { user: authUser },
        error: userError,
      } = await supabaseClient.auth.getUser();
      if (userError || !authUser) return json({ error: "Sessão inválida." }, 401);
      user = authUser;
    }

    const { itemId, refresh } = body; // refresh: true = pede à Pluggy pra consultar o banco de novo (botão "Atualizar saldos")
    if (!itemId) return json({ error: "itemId é obrigatório." }, 400);

    // 1) Autentica na Pluggy
    const authRes = await fetch("https://api.pluggy.ai/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: PLUGGY_CLIENT_ID, clientSecret: PLUGGY_CLIENT_SECRET }),
    });
    if (!authRes.ok) {
      console.error("Pluggy auth error:", await authRes.text());
      return json({ error: "Falha ao autenticar com a Pluggy." }, 502);
    }
    const { apiKey } = await authRes.json();
    const pluggyHeaders = { "content-type": "application/json", "X-API-KEY": apiKey };

    // 2) Busca os dados do item (nome do banco, status da conexão). Logo após conectar, a Pluggy
    // ainda está lendo o banco (UPDATING) e as movimentações chegam vazias — espera terminar.
    const getItem = async () => {
      const r = await fetch(`https://api.pluggy.ai/items/${itemId}`, { headers: pluggyHeaders });
      if (!r.ok) {
        console.error("Pluggy item error:", await r.text());
        return null;
      }
      return await r.json();
    };
    let item = await getItem();
    if (!item) return json({ error: "Não foi possível encontrar essa conexão bancária." }, 502);
    // 2.1) Atualização sob demanda: sem isso a gente só relê o que a Pluggy já tinha guardado (que pode estar velho).
    // PATCH /items/{id} manda a Pluggy buscar dados novos no banco; logo abaixo esperamos ela terminar.
    let refreshState: "none" | "requested" | "failed" | "unsupported" = "none";
    let refreshError: string | null = null; // motivo devolvido pela Pluggy quando o pedido de atualização é recusado
    if (refresh === true) await ensureAccountWebhook(pluggyHeaders);
    if (refresh === true && !["UPDATING", "LOGIN_IN_PROGRESS"].includes(item.status)) {
      try {
        const patchItem = (payload: Record<string, unknown>) =>
          fetch(`https://api.pluggy.ai/items/${itemId}`, { method: "PATCH", headers: pluggyHeaders, body: JSON.stringify(payload) });
        let pr = await patchItem(PLUGGY_WEBHOOK_URL ? { webhookUrl: PLUGGY_WEBHOOK_URL } : {});
        // se a Pluggy recusou por causa do endereço do webhook, tenta de novo só pedindo a atualização
        if (!pr.ok && PLUGGY_WEBHOOK_URL) pr = await patchItem({});
        if (pr.ok) {
          const upd = await pr.json().catch(() => null);
          if (upd?.id) item = upd;
          refreshState = "requested";
          await sleep(1500); // a Pluggy leva um instante pra marcar o item como UPDATING
          item = (await getItem()) || item;
        } else {
          const raw = await pr.text();
          console.error("Pluggy item refresh error:", pr.status, raw);
          let msg = raw;
          try { const j = JSON.parse(raw); msg = j.message || j.error || j.code || raw; } catch { /* texto puro */ }
          if (pr.status === 409 || /updating|already|em andamento/i.test(String(msg))) {
            refreshState = "requested"; // a Pluggy já está atualizando esse item: só espera terminar
            item = (await getItem()) || item;
          } else if (/meupluggy|cant be updated|can't be updated|cannot be updated/i.test(String(msg))) {
            refreshState = "unsupported"; // MeuPluggy: a atualização é feita pela própria Pluggy; só lemos o que ela já tem
          } else {
            refreshState = "failed"; // segue com os dados que a Pluggy já tem
            refreshError = `${pr.status}: ${String(msg).slice(0, 240)}`;
          }
        }
      } catch (err) {
        console.error("Pluggy item refresh error:", err);
        refreshState = "failed";
        refreshError = String((err as Error)?.message || err).slice(0, 240);
      }
    }
    const pollStart = Date.now();
    while (["UPDATING", "LOGIN_IN_PROGRESS"].includes(item.status) && Date.now() - pollStart < ITEM_POLL_MAX_MS) {
      await sleep(ITEM_POLL_EVERY_MS);
      item = (await getItem()) || item;
    }
    if (item.status === "LOGIN_ERROR" || item.status === "OUTDATED") {
      return json({ error: "O banco recusou o acesso. Reconecte o banco para renovar a autorização." }, 422);
    }
    if (item.status === "WAITING_USER_INPUT" || item.status === "WAITING_USER_ACTION") {
      return json({ error: "O banco pediu uma confirmação sua (autorização ou código). Toque em Conectar banco para renovar." }, 422);
    }
    const stillUpdating = ["UPDATING", "LOGIN_IN_PROGRESS"].includes(item.status);
    const institutionName = item?.connector?.name || "Banco conectado";

    // 3) Salva/atualiza a conexão em bank_connections
    const { data: prevConn } = await supabaseClient
      .from("bank_connections")
      .select("history_synced")
      .eq("item_id", itemId)
      .maybeSingle();
    const fullSync = !prevConn?.history_synced;
    const { data: connection, error: connError } = await supabaseClient
      .from("bank_connections")
      .upsert(
        {
          user_id: user.id,
          item_id: itemId,
          institution_name: institutionName,
          status: item?.executionStatus || "UNKNOWN",
          last_synced_at: new Date().toISOString(),
        },
        { onConflict: "item_id" }
      )
      .select()
      .single();
    if (connError) {
      console.error("Erro ao salvar bank_connections:", connError);
      return json({ error: "Falha ao salvar a conexão bancária." }, 500);
    }

    // 4) Busca as contas desse item
    const accountsRes = await fetch(`https://api.pluggy.ai/accounts?itemId=${itemId}`, { headers: pluggyHeaders });
    if (!accountsRes.ok) {
      console.error("Pluggy accounts error:", await accountsRes.text());
      return json({ error: "Falha ao buscar as contas do banco." }, 502);
    }
    const { results: accounts } = await accountsRes.json();

    // 4.1) Saldos: guarda cada conta (corrente/poupança), cartão (fatura, limite, vencimento)
    // e investimento em bank_accounts — é isso que alimenta saldo atual, cartões e investimentos no app.
    const nowIso = new Date().toISOString();
    const accountRows: Record<string, unknown>[] = (accounts || []).map((a: any) => ({
      user_id: user.id,
      bank_connection_id: connection.id,
      pluggy_account_id: a.id,
      institution_name: institutionName,
      name: a.marketingName || a.name || null,
      type: a.type || null,
      subtype: a.subtype || null,
      balance: a.balance ?? null,
      credit_limit: a.creditData?.creditLimit ?? null,
      available_credit: a.creditData?.availableCreditLimit ?? null,
      bill_due_date: a.creditData?.balanceDueDate ? String(a.creditData.balanceDueDate).slice(0, 10) : null,
      minimum_payment: a.creditData?.minimumPayment ?? null,
      updated_at: nowIso,
    }));
    const invDetailRows: Record<string, unknown>[] = []; // detalhes de cada investimento → investment_details
    let invOk = false; // só limpa investment_details se a lista de investimentos veio de verdade
    try {
      const invRes = await fetch(`https://api.pluggy.ai/investments?itemId=${itemId}&pageSize=500`, { headers: pluggyHeaders });
      if (invRes.ok) {
        const { results: investments } = await invRes.json();
        invOk = true;
        for (const inv of investments || []) {
          const invBalance = num(inv.balance), invOriginal = num(inv.amountOriginal);
          invDetailRows.push({
            user_id: user.id,
            bank_connection_id: connection.id,
            pluggy_account_id: inv.id,
            kind: inv.subtype || inv.type || null,
            issuer: inv.issuer || null,
            invested_amount: invOriginal,
            profit: num(inv.amountProfit) ?? (invBalance != null && invOriginal != null ? Math.round((invBalance - invOriginal) * 100) / 100 : null),
            annual_rate: num(inv.annualRate),
            last_month_rate: num(inv.lastMonthRate),
            last_12m_rate: num(inv.lastTwelveMonthsRate),
            rate_label: rateLabel(inv),
            issue_date: day(inv.issueDate),
            due_date: day(inv.dueDate),
            status: inv.status || null,
            updated_at: nowIso,
          });
          accountRows.push({
            user_id: user.id,
            bank_connection_id: connection.id,
            pluggy_account_id: inv.id,
            institution_name: institutionName,
            name: inv.name || "Investimento",
            type: "INVESTMENT",
            subtype: inv.type || null,
            balance: inv.balance ?? null,
            updated_at: nowIso,
          });
        }
      }
    } catch (err) {
      console.error("Pluggy investments error:", err); // investimentos são opcionais: não derruba a sincronização
    }
    let balances = 0;
    if (accountRows.length > 0) {
      const { error: accErr } = await supabaseClient
        .from("bank_accounts")
        .upsert(accountRows, { onConflict: "pluggy_account_id" });
      if (accErr) console.error("Erro ao salvar bank_accounts:", accErr);
      else balances = accountRows.length;
      // Remove contas/investimentos que não vieram mais nesta conexão.
      const keepIds = accountRows.map((r) => r.pluggy_account_id as string);
      await supabaseClient
        .from("bank_accounts")
        .delete()
        .eq("bank_connection_id", connection.id)
        .not("pluggy_account_id", "in", `(${keepIds.join(",")})`);
    }

    // Cheque especial (conta) e fechamento da fatura (cartão). Opcional: se a tabela account_details não existir, só registra o erro.
    {
      const detailRows = (accounts || [])
        .map((a: any) => ({
          user_id: user.id,
          bank_connection_id: connection.id,
          pluggy_account_id: a.id,
          overdraft_limit: num(a.bankData?.overdraftContractedLimit),
          overdraft_used: num(a.bankData?.overdraftUsedLimit),
          overdraft_unarranged: num(a.bankData?.unarrangedOverdraftAmount),
          bill_close_date: day(a.creditData?.balanceCloseDate),
          updated_at: nowIso,
        }))
        .filter((r: any) => r.overdraft_limit != null || r.overdraft_used != null || r.overdraft_unarranged != null || r.bill_close_date);
      const { error: adDelErr } = await supabaseClient.from("account_details").delete().eq("bank_connection_id", connection.id);
      if (adDelErr) console.error("Erro ao limpar account_details:", adDelErr);
      else if (detailRows.length) {
        const { error: adErr } = await supabaseClient.from("account_details").insert(detailRows);
        if (adErr) console.error("Erro ao salvar account_details:", adErr);
      }
    }

    // Detalhes dos investimentos (opcional: se a tabela investment_details ainda não existir, só registra o erro).
    if (invOk) {
      const del = supabaseClient.from("investment_details").delete().eq("bank_connection_id", connection.id);
      const { error: idDelErr } = invDetailRows.length
        ? await del.not("pluggy_account_id", "in", `(${invDetailRows.map((r) => r.pluggy_account_id as string).join(",")})`)
        : await del;
      if (idDelErr) console.error("Erro ao limpar investment_details:", idDelErr);
      if (invDetailRows.length) {
        const { error: idErr } = await supabaseClient.from("investment_details").upsert(invDetailRows, { onConflict: "pluggy_account_id" });
        if (idErr) console.error("Erro ao salvar investment_details:", idErr);
      }
    }

    const fromDate = isoDaysAgo(fullSync ? DAYS_BACK_FULL : DAYS_BACK_INCREMENTAL);

    // Categorias em português (a Pluggy manda em inglês por padrão)
    const catNames = new Map<string, string>();
    try {
      const cats = await fetchAll("https://api.pluggy.ai/categories?pageSize=500", pluggyHeaders, 2);
      for (const c of cats) catNames.set(String(c.id), c.descriptionTranslated || c.description);
    } catch (err) {
      console.error("Pluggy categories error:", err); // opcional: cai pra categoria original
    }
    const catOf = (tx: any): string | null => (tx.categoryId && catNames.get(String(tx.categoryId))) || tx.category || null;

    let imported = 0;
    let skipped = 0;
    let txOk = true;
    let cardOk = true;
    const cardRows: Record<string, unknown>[] = [];
    const newTxs: any[] = []; // movimentações realmente novas desta sincronização (viram aviso "entrou/saiu")
    const detailTxRows: Record<string, unknown>[] = []; // detalhes das movimentações da conta → transaction_details
    const installRows: Record<string, unknown>[] = []; // compras parceladas ativas (parcela da fatura atual) → card_installments
    const billRows: Record<string, unknown>[] = [];
    const billHistory: Record<string, unknown>[] = []; // faturas (atual + anteriores) → tabela card_bills

    // 5) Contas correntes/poupança → movimentações (entradas e saídas), inseridas em lote.
    //    Cartões de crédito → compras da fatura atual por categoria (card_purchases), pra não
    //    contar duas vezes o gasto (compra no cartão + pagamento da fatura na conta).
    for (const account of accounts || []) {
      const isCard = account.type === "CREDIT";
      let txs: any[] = [];
      try {
        txs = await fetchAll(`https://api.pluggy.ai/transactions?accountId=${account.id}&from=${fromDate}&pageSize=500`, pluggyHeaders);
      } catch (err) {
        console.error("Pluggy transactions error:", err);
        if (isCard) cardOk = false; else txOk = false;
        continue;
      }

      if (isCard) {
        // Fatura atual = a de vencimento mais próximo a partir de hoje
        let upcomingId: string | null = null;
        try {
          const bills = await fetchAll(`https://api.pluggy.ai/bills?accountId=${account.id}`, pluggyHeaders, 2);
          const today = isoDaysAgo(0);
          const upcoming = bills.filter((b) => day(b.dueDate) && day(b.dueDate)! >= today).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0];
          upcomingId = upcoming?.id || null;
          // Histórico de faturas do cartão: valor total, vencimento e pagamento mínimo (as 12 mais recentes).
          bills
            .filter((b) => b.id)
            .sort((x, y) => String(y.dueDate || "").localeCompare(String(x.dueDate || "")))
            .slice(0, 12)
            .forEach((b) => billHistory.push({
              user_id: user.id,
              bank_connection_id: connection.id,
              pluggy_bill_id: String(b.id),
              pluggy_account_id: account.id,
              due_date: day(b.dueDate),
              total_amount: b.totalAmount ?? null,
              minimum_payment: b.minimumPaymentAmount ?? null,
              updated_at: nowIso,
            }));
          const idx = accountRows.findIndex((r) => r.pluggy_account_id === account.id);
          if (idx >= 0 && upcoming) {
            if (!accountRows[idx].bill_due_date) accountRows[idx].bill_due_date = day(upcoming.dueDate);
            if (accountRows[idx].minimum_payment == null) accountRows[idx].minimum_payment = upcoming.minimumPaymentAmount ?? null;
            billRows.push(accountRows[idx]);
          }
        } catch (err) {
          console.error("Pluggy bills error:", err); // opcional
        }
        const billIdOf = (t: any) => t.creditCardMetadata?.billId;
        const hasBillIds = txs.some(billIdOf);
        const recentFrom = isoDaysAgo(30);
        for (const t of txs) {
          if (t.type === "CREDIT" || (t.type == null && t.amount > 0)) continue; // pagamentos/estornos não são compras
          const inCurrent = hasBillIds ? !billIdOf(t) || billIdOf(t) === upcomingId : (day(t.date) || "") >= recentFrom;
          if (!inCurrent) continue;
          cardRows.push({ cat: catOf(t) || "Sem categoria", value: Math.abs(t.amount) });
          // Compra parcelada: a parcela desta fatura traz "parcela X de Y" e o valor total da compra.
          const im = t.creditCardMetadata;
          if (im && Number(im.totalInstallments) > 1 && Number(im.installmentNumber) >= 1) {
            const parcel = Math.abs(t.amount), n = Number(im.totalInstallments);
            installRows.push({
              user_id: user.id,
              bank_connection_id: connection.id,
              pluggy_account_id: account.id,
              description: cleanInstallmentName(String(t.description || t.descriptionRaw || "Compra parcelada")),
              category: catOf(t) || null,
              installment_number: Number(im.installmentNumber),
              total_installments: n,
              installment_amount: Math.round(parcel * 100) / 100,
              total_amount: Math.round((Number(im.totalAmount) > 0 ? Number(im.totalAmount) : parcel * n) * 100) / 100,
              purchase_date: day(t.date),
              updated_at: nowIso,
            });
          }
        }
        continue;
      }

      // Detalhes extras de cada movimentação (só as que trazem algo útil ou estão pendentes → tabela transaction_details).
      for (const tx of txs) {
        const isIn = tx.type === "CREDIT" || (tx.type == null && tx.amount > 0);
        const pay = tx.paymentData || {};
        const who = isIn ? pay.payer : pay.receiver;
        const merchant = tx.merchant?.businessName || tx.merchant?.name || null;
        const method = String(pay.paymentMethod || tx.operationType || "").toUpperCase() || null;
        const reason = pay.reason ? String(pay.reason).slice(0, 200) : null;
        const counterparty = who?.name ? String(who.name).slice(0, 120) : null;
        const pending = String(tx.status || "").toUpperCase() === "PENDING";
        if (!pending && !merchant && !method && !counterparty && !reason) continue;
        detailTxRows.push({
          user_id: user.id,
          bank_connection_id: connection.id,
          pluggy_transaction_id: tx.id,
          tx_date: day(tx.date),
          status: pending ? "PENDING" : "POSTED",
          merchant_name: merchant,
          payment_method: method,
          counterparty_name: counterparty,
          reason,
          balance_after: num(tx.balance),
          updated_at: nowIso,
        });
      }

      const rows = txs.map((tx) => {
        const isCredit = tx.type === "CREDIT" || (tx.type == null && tx.amount > 0);
        return {
          user_id: user.id,
          desc: tx.description || tx.descriptionRaw || account.name || "Movimentação",
          cat: catOf(tx),
          value: Math.abs(tx.amount),
          type: isCredit ? "in" : "out",
          // Data completa (AAAA-MM-DD): a Pluggy já manda em ISO, só tira a hora.
          date: day(tx.date),
          source: "pluggy",
          pluggy_transaction_id: tx.id,
          bank_connection_id: connection.id,
        };
      });
      for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
        const chunk = rows.slice(i, i + INSERT_CHUNK);
        const { data: inserted, error: insertError } = await supabaseClient
          .from("transactions")
          .upsert(chunk, { onConflict: "pluggy_transaction_id", ignoreDuplicates: true })
          .select("id, desc, value, type, date");
        if (insertError) {
          console.error("Erro ao inserir transações:", insertError);
          skipped += chunk.length;
          txOk = false;
        } else {
          imported += inserted?.length || 0;
          for (const r of inserted || []) newTxs.push(r);
        }
      }
    }

    // Detalhes das movimentações (opcional: se a tabela transaction_details não existir, só registra o erro).
    // Os "pendentes" são refeitos a cada sincronização: ao serem confirmados pelo banco, deixam de aparecer como pendentes.
    if (txOk) {
      const { error: tdDelErr } = await supabaseClient.from("transaction_details").delete().eq("bank_connection_id", connection.id).eq("status", "PENDING");
      if (tdDelErr) console.error("Erro ao limpar transaction_details:", tdDelErr);
      else {
        for (let i = 0; i < detailTxRows.length; i += INSERT_CHUNK) {
          const { error: tdErr } = await supabaseClient.from("transaction_details").upsert(detailTxRows.slice(i, i + INSERT_CHUNK), { onConflict: "pluggy_transaction_id" });
          if (tdErr) { console.error("Erro ao salvar transaction_details:", tdErr); break; }
        }
      }
    }

    // Avisos de "entrou / saiu dinheiro" (só nas sincronizações seguintes à primeira, pra não avisar o histórico inteiro).
    // Opcional: se a tabela bank_events não existir, só registra o erro.
    if (!fullSync && newTxs.length > 0) {
      const evRows = newTxs.slice(0, 30).map((r) => ({
        user_id: user.id,
        bank_connection_id: connection.id,
        transaction_id: r.id,
        description: r.desc,
        value: r.value,
        type: r.type,
        tx_date: r.date,
      }));
      const { error: evErr } = await supabaseClient.from("bank_events").insert(evRows);
      if (evErr) console.error("Erro ao salvar bank_events:", evErr);
    }

    // Atualiza datas/pagamento mínimo das faturas (preenchidos acima pelas /bills)
    if (billRows.length > 0) {
      const { error: accErr2 } = await supabaseClient.from("bank_accounts").upsert(billRows, { onConflict: "pluggy_account_id" });
      if (accErr2) console.error("Erro ao atualizar bank_accounts (faturas):", accErr2);
    }

    // Faturas do cartão (valor total por mês). Opcional: se a tabela card_bills ainda não existir, só registra o erro.
    if (billHistory.length > 0) {
      const { error: bhErr } = await supabaseClient.from("card_bills").upsert(billHistory, { onConflict: "pluggy_bill_id" });
      if (bhErr) console.error("Erro ao salvar card_bills:", bhErr);
    }

    // 5.1) Compras da fatura atual por categoria → "Fatura por categoria" (substitui as do banco)
    if (cardOk && (accounts || []).some((a: any) => a.type === "CREDIT")) {
      const byCat = new Map<string, number>();
      for (const r of cardRows) byCat.set(r.cat as string, (byCat.get(r.cat as string) || 0) + (r.value as number));
      await supabaseClient.from("card_purchases").delete().eq("bank_connection_id", connection.id);
      const rows = [...byCat.entries()].map(([cat, value]) => ({
        user_id: user.id, cat, value: Math.round(value * 100) / 100, source: "pluggy", bank_connection_id: connection.id,
      }));
      if (rows.length) {
        const { error: cpErr } = await supabaseClient.from("card_purchases").insert(rows);
        if (cpErr) console.error("Erro ao salvar card_purchases:", cpErr);
      }
    }

    // 5.2) Compras parceladas ativas (substitui as do banco). Opcional: se a tabela card_installments não existir, só registra o erro.
    if (cardOk && (accounts || []).some((a: any) => a.type === "CREDIT")) {
      await supabaseClient.from("card_installments").delete().eq("bank_connection_id", connection.id);
      if (installRows.length) {
        const { error: ciErr } = await supabaseClient.from("card_installments").insert(installRows);
        if (ciErr) console.error("Erro ao salvar card_installments:", ciErr);
      }
    }

    // 6) Empréstimos e financiamentos → Dívidas (opcional: nem todo banco expõe)
    let debtsCount = 0;
    try {
      const loans = await fetchAll(`https://api.pluggy.ai/loans?itemId=${itemId}`, pluggyHeaders, 2);
      const debtRows = loans.map((l: any) => {
        const total = Number(l.contractAmount) || 0;
        const remaining = Number(l.payments?.contractOutstandingBalance ?? l.contractOutstandingBalance);
        const paid = Number.isFinite(remaining) && total > 0 ? Math.min(total, Math.max(0, total - remaining)) : 0;
        return {
          user_id: user.id,
          name: l.productName || l.type || "Empréstimo",
          total,
          paid,
          next: ddmm(l.dueDate),
          source: "pluggy",
          pluggy_id: l.id,
          bank_connection_id: connection.id,
        };
      }).filter((r: any) => r.total > 0);
      if (debtRows.length) {
        const { error: dErr } = await supabaseClient.from("debts").upsert(debtRows, { onConflict: "pluggy_id" });
        if (dErr) console.error("Erro ao salvar debts:", dErr);
        else debtsCount = debtRows.length;
      }

      // Detalhes de cada empréstimo (parcelas, juros, CET, saldo). Opcional: se a tabela loan_details não existir, só registra o erro.
      const loanDetailRows = loans.filter((l: any) => Number(l.contractAmount) > 0).map((l: any) => {
        const ins = l.installments || {}, ir = (Array.isArray(l.interestRates) ? l.interestRates[0] : null) || {};
        const paidN = num(ins.paidInstallments);
        const firstDue = day(l.firstInstallmentDueDate);
        const monthly = /MENS|MONTH/i.test(String(l.installmentPeriodicity || ""));
        return {
          user_id: user.id,
          bank_connection_id: connection.id,
          pluggy_id: l.id,
          contract_number: l.contractNumber ? String(l.contractNumber) : null,
          contract_date: day(l.contractDate || l.date),
          first_due_date: firstDue,
          next_due_date: monthly && firstDue && paidN != null ? addMonthsDay(firstDue, paidN) : null,
          end_date: day(l.dueDate),
          installments_total: num(ins.totalNumberOfInstallments),
          installments_paid: paidN,
          installments_remaining: num(ins.contractRemainingNumber ?? ins.dueInstallments),
          installments_overdue: num(ins.pastDueInstallments),
          outstanding_balance: num(l.payments?.contractOutstandingBalance ?? l.contractOutstandingBalance),
          contract_amount: num(l.contractAmount),
          interest_rate: pctRate(ir.preFixedRate ?? ir.postFixedRate ?? ir.rate),
          rate_periodicity: ir.taxPeriodicity ? String(ir.taxPeriodicity).toUpperCase() : null,
          rate_kind: ir.taxType ? String(ir.taxType).toUpperCase() : null,
          cet: pctRate(l.CET),
          periodicity: l.installmentPeriodicity ? String(l.installmentPeriodicity).toUpperCase() : null,
          updated_at: nowIso,
        };
      });
      if (loanDetailRows.length) {
        const { error: ldErr } = await supabaseClient.from("loan_details").upsert(loanDetailRows, { onConflict: "pluggy_id" });
        if (ldErr) console.error("Erro ao salvar loan_details:", ldErr);
      }
    } catch (err) {
      console.error("Pluggy loans error:", err);
    }

    if (txOk && fullSync) {
      await supabaseClient.from("bank_connections").update({ history_synced: true }).eq("id", connection.id);
    }

    // Quando a Pluggy leu o banco pela última vez (item.lastUpdatedAt) x quando nós lemos a Pluggy: mostra no app se o banco está em dia.
    {
      const { error: stErr } = await supabaseClient.from("bank_sync_status").upsert({
        user_id: user.id,
        bank_connection_id: connection.id,
        institution_name: institutionName,
        item_status: item.status || null,
        item_updated_at: item.lastUpdatedAt || null,
        synced_at: nowIso,
      }, { onConflict: "bank_connection_id" });
      if (stErr) console.error("Erro ao salvar bank_sync_status:", stErr);
    }
    const sumNew = (t: string) => newTxs.filter((r) => r.type === t).reduce((a, r) => a + (Number(r.value) || 0), 0);
    return json({ ok: true, institutionName, accounts: (accounts || []).length, balances, imported, skipped, debts: debtsCount, pending: stillUpdating, refresh: refreshState, refreshError, newCount: fullSync ? 0 : newTxs.length, newIn: fullSync ? 0 : sumNew("in"), newOut: fullSync ? 0 : sumNew("out") });
  } catch (err) {
    console.error(err);
    return json({ error: "Erro inesperado no servidor." }, 500);
  }
});
