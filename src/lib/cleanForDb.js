// O Postgres (texto/jsonb) recusa o caractere nulo (\u0000) e surrogates Unicode soltos — comuns em texto copiado de PDF.
// Sem isso o Supabase responde "unsupported Unicode escape sequence" ao salvar uma citação/nota. Limpa strings em qualquer
// profundidade de objetos simples e arrays; o resto (Blob, Date, números…) passa intacto.
function cleanString(s) {
  if (s.indexOf("\u0000") >= 0) s = s.replace(/\u0000/g, "");
  if (!/[\uD800-\uDFFF]/.test(s)) return s;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xDC00 && d <= 0xDFFF) { out += s[i] + s[i + 1]; i++; }
    } else if (c < 0xDC00 || c > 0xDFFF) out += s[i];
  }
  return out;
}

export function cleanForDb(v) {
  if (typeof v === "string") return cleanString(v);
  if (Array.isArray(v)) return v.map(cleanForDb);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = {};
    for (const k in v) o[k] = cleanForDb(v[k]);
    return o;
  }
  return v;
}
