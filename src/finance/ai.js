import { supabase } from "../lib/supabaseClient";

// Chama a mesma função de IA já existente (ai-insights). `legacy` leva os campos antigos: se a função do servidor
// ainda não tiver sido atualizada, ela ignora o tópico e responde como antes, sem quebrar.
export async function askFinanceAI({ topic, data, legacy }) {
  const { data: res, error } = await supabase.functions.invoke("ai-insights", { body: { ...legacy, topic, data } });
  if (error) throw error;
  if (res?.error) throw new Error(res.error);
  if (!res?.insight) throw new Error("A IA não retornou uma resposta.");
  return res.insight;
}
