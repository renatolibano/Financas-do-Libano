// Uso: node tests/ui/run.mjs tests/ui/arquivo.test.jsx
import { build } from "esbuild";
import path from "node:path";
import { pathToFileURL } from "node:url";
const harness = pathToFileURL(path.resolve("tests/ui/_h.mjs")).href;
await import(harness); // prepara jsdom ANTES de qualquer import de React/Testing Library
const file = path.resolve(process.argv[2]);
const out = path.resolve("tests/ui/.build", path.basename(file) + ".mjs");
await build({
  entryPoints: [file], bundle: true, platform: "node", format: "esm", outfile: out, jsx: "automatic", logLevel: "error",
  external: ["react", "react-dom", "react/jsx-runtime", "@testing-library/react", "@testing-library/dom", "jsdom", "esbuild"],
  plugins: [{ name: "h", setup(b) {
    b.onResolve({ filter: /^ui-harness$/ }, () => ({ path: harness, external: true }));
    // testes do modo nuvem: troca o cliente do Supabase por um de mentira em memória
    if (process.env.FAKE_SUPABASE) b.onResolve({ filter: /supabaseClient$/ }, () => ({ path: path.resolve("tests/ui/fake-supabase.js") }));
  } }],
});
await import(pathToFileURL(out).href);
