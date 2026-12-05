// Edge Function: pluggy-webhook
// A Pluggy chama esta função sozinha quando o banco de um item é atualizado (ex.: a atualização automática diária).
// Ela descobre de quem é o item e manda a função pluggy-sync atualizar saldos, cartões, investimentos e movimentações —
// assim o app já abre com os dados novos, sem apertar "Atualizar saldos".
//
// Deploy (sem verificação de JWT, porque quem chama é a Pluggy, não um usuário):
//   supabase functions deploy pluggy-webhook --no-verify-jwt
// Segredo (uma vez só; use um texto longo e aleatório, ex.: openssl rand -hex 24):
//   supabase secrets set PLUGGY_WEBHOOK_SECRET=seu-segredo
// Depois publique de novo as funções pluggy-sync e pluggy-connect-token: elas passam a registrar este endereço na Pluggy.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const WEBHOOK_SECRET = Deno.env.get("PLUGGY_WEBHOOK_SECRET");

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// compara sem vazar, pelo tempo de resposta, quantos caracteres do segredo estavam certos
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function syncItem(itemId: string) {
  const admin = createClient(SUPABASE_URL!, SERVICE_ROLE!);
  const { data: conn, error } = await admin.from("bank_connections").select("user_id").eq("item_id", itemId).maybeSingle();
  if (error || !conn?.user_id) {
    console.error("pluggy-webhook: conexão não encontrada para o item", itemId, error);
    return;
  }
  const res = await fetch(`${SUPABASE_URL}/functions/v1/pluggy-sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE}`, apikey: SERVICE_ROLE! },
    body: JSON.stringify({ itemId, userId: conn.user_id, refresh: false }),
  });
  if (!res.ok) console.error("pluggy-webhook: pluggy-sync respondeu", res.status, await res.text());
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return reply({ error: "Método não permitido." }, 405);
  if (!WEBHOOK_SECRET || !SERVICE_ROLE || !SUPABASE_URL) return reply({ error: "Webhook não configurado." }, 500);

  const token = new URL(req.url).searchParams.get("token") || "";
  if (!safeEqual(token, WEBHOOK_SECRET)) return reply({ error: "Não autorizado." }, 401);

  const body = await req.json().catch(() => null);
  if (!body || body.event !== "item/updated" || !body.itemId) return reply({ ok: true, ignored: true });
  // Atualizações pedidas pelo próprio app ("CLIENT": botão Atualizar saldos) ou feitas pelo usuário no widget ("USER")
  // já são sincronizadas pelo app — só reage às automáticas, pra não ler o banco duas vezes.
  const by = String(body.triggeredBy || "").toUpperCase();
  if (by === "CLIENT" || by === "USER") return reply({ ok: true, ignored: true });

  // Responde logo (a Pluggy espera uma resposta rápida) e sincroniza em segundo plano.
  const work = syncItem(String(body.itemId)).catch((err) => console.error("pluggy-webhook erro:", err));
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work);
  else await work;
  return reply({ ok: true, queued: true });
});
