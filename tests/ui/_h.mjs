// Harness de teste de interface: jsdom + esbuild (sem rede, modo local do app).
import { JSDOM } from "jsdom";
import { build } from "esbuild";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fs from "node:fs";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/", pretendToBeVisual: true });
const g = globalThis;
g.window = dom.window; g.document = dom.window.document;
Object.defineProperty(g, "navigator", { value: dom.window.navigator, configurable: true });
for (const k of ["HTMLElement", "Node", "Event", "MouseEvent", "KeyboardEvent", "getComputedStyle", "localStorage", "requestAnimationFrame", "cancelAnimationFrame", "Image", "HTMLInputElement", "MutationObserver"]) { try { g[k] = dom.window[k]; } catch {} }
g.IS_REACT_ACT_ENVIRONMENT = true;
g.confirm = () => true; g.alert = (m) => { g.__alerts = (g.__alerts || []).concat(String(m)); };
dom.window.confirm = g.confirm; dom.window.alert = g.alert;
dom.window.open = () => null;

export async function load(rel) {
  const entry = path.resolve(rel);
  const out = path.resolve("tests/ui/.build", path.basename(entry) + ".mjs");
  fs.mkdirSync("tests/ui/.build", { recursive: true });
  await build({
    entryPoints: [entry], bundle: true, platform: "node", format: "esm", outfile: out, jsx: "automatic", logLevel: "error",
    loader: { ".css": "empty" }, external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client"],
    define: { "import.meta.env.VITE_SUPABASE_URL": "undefined", "import.meta.env.VITE_SUPABASE_ANON_KEY": "undefined", "import.meta.env": "{}" },
    banner: { js: "import {createRequire as __cr} from 'module'; const require = __cr(import.meta.url);" },
  });
  return import(pathToFileURL(out).href + "?t=" + Date.now());
}
// acha o campo (input/select/textarea) dentro de um <label> cujo texto começa com `text`
export function field(root, text) {
  const l = Array.from(root.querySelectorAll("label")).find((x) => (x.childNodes[0]?.textContent || "").trim().startsWith(text));
  if (!l) throw new Error("campo não encontrado: " + text);
  return l.querySelector("input,select,textarea");
}
export const btn = (root, text) => {
  const b = Array.from(root.querySelectorAll("button")).find((x) => (x.textContent || "").trim().includes(text) || x.getAttribute("title") === text || x.getAttribute("aria-label") === text);
  if (!b) throw new Error("botão não encontrado: " + text);
  return b;
};
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let n = 0, failed = 0;
export const test = async (name, fn) => { try { await fn(); n++; console.log("ok -", name); } catch (e) { failed++; console.log("FALHOU -", name, "\n   ", e.stack?.split("\n").slice(0, 4).join("\n    ")); } };
export const done = () => { console.log(`\n${n} ok, ${failed} falhas`); process.exit(failed ? 1 : 0); };
