// Edge Function: ai-insights
// Recebe um resumo financeiro do app Libano (saldo, receitas, despesas, fixos,
// dívidas, fatura do cartão, categorias do cartão e últimas movimentações) e
// devolve uma análise gerada pela API do Gemini (Google). A chave da API fica só
// aqui no servidor — nunca é exposta ao navegador.
//
// Deploy: supabase functions deploy ai-insights
// Segredo (uma vez):
//   supabase secrets set GEMINI_API_KEY=AIza...

import { createClient } from "jsr:@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_API_KEY");
const GEMINI_MODEL = "gemini-3.6-flash";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    if (!GEMINI_API_KEY) {
      return new Response(
        JSON.stringify({ error: "GEMINI_API_KEY não configurada no projeto Supabase." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Confirma que quem está chamando é um usuário autenticado (não qualquer um na internet)
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Não autenticado." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const {
      data: { user },
      error: userError,
    } = await supabaseClient.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Sessão inválida." }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const s = await req.json();
    const brl = (v: unknown) => `R$ ${(Number(v) || 0).toFixed(2).replace(".", ",")}`;

    const legacyPrompt = `Aqui está um resumo financeiro de um usuário do app Libano:

- Saldo atual: ${brl(s.balance)}
- Receitas do período: ${brl(s.income)}
- Despesas do período: ${brl(s.expense)}
- Total de pagamentos fixos: ${brl(s.fixedTotal)}
- Dívidas restantes: ${brl(s.debtRemaining)}
- Fatura atual do cartão: ${brl(s.cardBill)}
- Compras no cartão por categoria: ${JSON.stringify(s.cardCategories || [])}
- Últimas movimentações: ${JSON.stringify(s.recentTransactions || [])}

Escreva uma análise curta (no máximo 3 parágrafos curtos, em português do Brasil, tom direto e acolhedor) sobre a situação financeira: destaque padrões de gasto, o peso dos fixos, dívidas e cartão em relação às receitas, e uma sugestão prática pros próximos dias. Não invente valores, categorias ou movimentações que não foram fornecidos. Não use markdown, apenas texto corrido.`;

    // Modo "análise" (central financeira): o app manda um tópico e um resumo de números REAIS do usuário.
    // Se vier sem tópico, continua exatamente como antes (resumo curto do dashboard).
    const TOPICS: Record<string, string> = {
      gastos: "Resuma os gastos do mês: onde o dinheiro foi, quais categorias pesam mais e o resultado do mês.",
      habitos: "Compare o mês com o anterior: aponte categorias que aumentaram ou diminuíram e o que mudou nos hábitos, sem julgar.",
      comparar: "Compare os meses informados (receitas, despesas, resultado e categorias) e descreva a tendência.",
      situacao: "Explique a situação financeira atual em linguagem simples: saldo, resultado do mês, dívidas e patrimônio. Destaque pontos de atenção.",
      dividas: "Resuma as dívidas: total, parcelas mensais, quais têm juros mais altos e uma ordem possível de prioridade (como opção, não ordem).",
      patrimonio: "Analise a evolução do patrimônio líquido, o que o compõe e o que mudou entre os meses informados.",
      projecoes: "Explique o que as projeções do cenário significam, deixando claro que são hipóteses com taxas informadas pelo usuário e não garantias.",
    };
    let analysisPrompt: string | null = null;
    if (typeof s.topic === "string" && TOPICS[s.topic]) {
      const data = JSON.stringify(s.data ?? {}).slice(0, 12000);
      analysisPrompt = `Dados reais do usuário no app Libano (JSON, valores em reais):\n${data}\n\nTarefa: ${TOPICS[s.topic]}\n\nRegras: use SOMENTE os dados acima; se faltar informação, diga que não há dados; não invente movimentações, saldos, cotações nem rentabilidades; projeções são hipóteses, nunca garantias; no máximo 4 parágrafos curtos, em português do Brasil, tom direto e acolhedor.`;
    }
    const prompt = analysisPrompt ?? legacyPrompt;

    const aiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          systemInstruction: {
            parts: [
              {
                text: "Você é um assistente de finanças pessoais dentro do app Libano. Seja objetivo, gentil e nunca prescritivo — ofereça observações e opções, não ordens. Nunca invente números que não foram passados a você.",
              },
            ],
          },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            maxOutputTokens: 4096,
            thinkingConfig: { thinkingLevel: "minimal" },
          },
        }),
      }
    );

    if (!aiRes.ok) {
      const errText = await aiRes.text();
      console.error("Gemini API error:", errText);
      return new Response(JSON.stringify({ error: "Falha ao consultar a IA." }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const aiData = await aiRes.json();
    const candidate = aiData.candidates?.[0];
    const text = (candidate?.content?.parts || [])
      .filter((p: { text?: string }) => typeof p.text === "string")
      .map((p: { text: string }) => p.text)
      .join("\n")
      .trim();

    if (candidate?.finishReason === "MAX_TOKENS") {
      console.error("Gemini cortou a resposta por MAX_TOKENS:", JSON.stringify(aiData.usageMetadata || {}));
    }

    if (!text) {
      console.error("Gemini retornou sem texto:", JSON.stringify(aiData));
      return new Response(JSON.stringify({ error: "A IA não retornou uma resposta." }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ insight: text }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: "Erro inesperado no servidor." }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
