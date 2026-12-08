// Testes 1, 2 e 3 da validação: DOCX externo (editar início/meio/fim e reexportar), documento extenso e elementos complexos.
import puppeteer from 'puppeteer-core'; import chromium from '@sparticuz/chromium'; import fs from 'fs';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const FIX=process.env.FIX||'/home/claude/work/tests/editor-real/fixtures/complexo.docx';
const URL=process.env.URL||'http://localhost:8765/index.html';
const b64=fs.readFileSync(FIX).toString('base64');
const b = await puppeteer.launch({ args: chromium.args.concat(['--no-sandbox']), executablePath: await chromium.executablePath(), headless: 'shell' });
const p=await b.newPage(); await p.setViewport({width:1400,height:1000}); p.on('pageerror',e=>console.log('PAGEERR',e.message.slice(0,200)));
await p.goto(URL); await sleep(600);
// utilitários no navegador
await p.evaluate(()=>{
  window.__imp=async(b64)=>{const bin=atob(b64); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); const wf=await import('/src/lib/wordFormats.js'); return wf.importWordFile(new File([u],'x.docx'));};
  window.__exp=async(doc)=>{const we=await import('/src/lib/wordExport.js'); let blob=null; const o=URL.createObjectURL; URL.createObjectURL=(x)=>{blob=x;return 'blob:x';}; HTMLAnchorElement.prototype.click=function(){}; await we.downloadWordDocx(doc); URL.createObjectURL=o; const buf=new Uint8Array(await blob.arrayBuffer()); let s=''; for(let i=0;i<buf.length;i+=8192) s+=String.fromCharCode(...buf.subarray(i,i+8192)); return btoa(s);};
  window.__reimp=async(b64)=>{const r=await window.__imp(b64); return r;};
});
const out={};
const mount=(imp)=>p.evaluate((imp)=>{document.getElementById('__wordtest')?.remove(); window.__mountWord({id:'e5',title:'E5',content:imp.html,page_size:imp.page_size,orientation:imp.orientation,margins:imp.margins,margin_left:imp.margin_left,margin_right:imp.margin_right});},imp);
const curDoc=(imp)=>p.evaluate((imp)=>({title:'rt',content:document.querySelector('.wordRichBody').innerHTML,page_size:imp.page_size,orientation:imp.orientation,margins:imp.margins,margin_left:imp.margin_left,margin_right:imp.margin_right}),imp);
const caretAt=(sel,end=true)=>p.evaluate((sel,end)=>{const el=document.querySelector(sel); el.scrollIntoView({block:'center'}); const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT); let t,last=null; while((t=w.nextNode())) {last=t; if(!end) break;} const r=document.createRange(); r.setStart(last,end?last.nodeValue.length:0); r.collapse(true); const s=getSelection(); document.querySelector('.wordRichBody').focus(); s.removeAllRanges(); s.addRange(r);},sel,end);
const struct=(html)=>p.evaluate((h)=>{const d=document.createElement('div'); d.innerHTML=h; const q=(s)=>d.querySelectorAll(s).length; return {h1:q('h1'),p:q('p'),li:q('li'),tr:q('tr'),td:q('td'),colspan:q('td[colspan]'),rowspan:q('td[rowspan]'),img:q('img'),fn:q('.word-footnote-ref'),cm:q('.word-comment-anchor'),ins:q('.word-ins'),del:q('.word-del'),hdr:q('.word-header-band'),ftr:q('.word-footer-band'),cols:q('.word-columns'),bold:q('b'),link:q('a[href^=http]'),text:d.textContent.length};},html);

// ===== Teste 1: DOCX externo =====
{
  const imp=await p.evaluate((x)=>window.__imp(x),b64);
  const before=await struct(imp.html);
  await mount(imp); await sleep(2000);
  await caretAt('.wordRichBody h1.word-title',true); await p.keyboard.type(' [EDIT-INICIO]'); await sleep(200);
  await caretAt('.wordRichBody li',true); await p.keyboard.type(' [EDIT-MEIO]'); await sleep(200);
  // conteúdo novo no fim: dentro do bloco de colunas há texto; acrescenta parágrafo no último bloco editável
  await p.evaluate(()=>{const body=document.querySelector('.wordRichBody'); const ps=[...body.querySelectorAll('p')].filter(x=>x.closest('.word-columns')||true); const last=[...body.children].reverse().find(x=>x.tagName==='P'||x.classList.contains('word-columns')); const target=last.classList?.contains('word-columns')?[...last.querySelectorAll('p')].pop():last; const n=document.createElement('p'); n.textContent='Parágrafo novo no final. [EDIT-FIM]'; target.after(n); body.dispatchEvent(new InputEvent('input',{bubbles:true}));});
  await sleep(500);
  const doc=await curDoc(imp);
  const rt=await p.evaluate(async(doc)=>{const b=await window.__exp(doc); return b;},doc);
  const imp2=await p.evaluate((x)=>window.__imp(x),rt);
  const after=await struct(imp2.html);
  out.teste1={antes:before,depois:after,edicoes:['[EDIT-INICIO]','[EDIT-MEIO]','[EDIT-FIM]'].map(t=>imp2.html.includes(t)),margens:[imp2.margin_left,imp2.margin_right,imp2.page_size]};
}
// ===== Teste 2: documento extenso =====
{
  const words="lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt".split(' ');
  const html=Array.from({length:240},(_,i)=>(i%25===0?`<h2>Capítulo ${i/25+1}</h2>`:'')+`<p>P${i} ${Array.from({length:60},(_,k)=>words[(i+k)%words.length]).join(' ')}</p>`).join('');
  await mount({html,page_size:'a4',orientation:'retrato',margins:'normal'}); await sleep(3500);
  const metrics=()=>p.evaluate(()=>{const body=document.querySelector('.wordRichBody'); const gaps=[...document.querySelectorAll('.wg-gap')].map(g=>g.getBoundingClientRect()).filter(r=>r.height>0); let ov=0; for(const el of body.querySelectorAll(':scope > p, :scope > h2')){const r=document.createRange(); r.selectNodeContents(el); for(const q of r.getClientRects()){ if(q.height<2) continue; for(const g of gaps) if(q.bottom>g.top+3&&q.top<g.bottom-3) ov++; }} return {pages:gaps.length+1,overlap:ov,blocks:body.children.length};});
  out.teste2={inicial:await metrics()};
  await caretAt(`.wordRichBody > p:nth-of-type(120)`,true);
  for(let i=0;i<60;i++){ await p.keyboard.press('Enter'); await p.keyboard.type('linha nova '+i); }
  await sleep(1500); out.teste2.aposInserir=await metrics();
  await p.evaluate(()=>{const ps=[...document.querySelectorAll('.wordRichBody > p')]; ps.slice(40,100).forEach(x=>x.remove()); document.querySelector('.wordRichBody').dispatchEvent(new InputEvent('input',{bubbles:true}));}); await sleep(1500);
  out.teste2.aposRemover=await metrics();
  await p.evaluate(()=>{document.querySelectorAll('.wordRichBody > p').forEach(x=>{x.style.fontSize='15pt'; x.style.lineHeight='1.8';}); document.querySelector('.wordRichBody').dispatchEvent(new InputEvent('input',{bubbles:true}));}); await sleep(3000);
  out.teste2.aposFonte=await metrics();
}
// ===== Teste 3: elementos complexos =====
{
  const imp=await p.evaluate((x)=>window.__imp(x),b64);
  await mount(imp); await sleep(2000);
  await caretAt('.wordRichBody td:nth-of-type(2)',true); await p.keyboard.type(' [CELULA]'); await sleep(200);
  await p.evaluate(()=>{const im=document.querySelector('.wordRichBody img'); im.style.width='320px'; im.style.height='auto'; document.querySelector('.wordRichBody').dispatchEvent(new InputEvent('input',{bubbles:true}));});
  await caretAt('.wordRichBody .word-header-band p',true); await p.keyboard.type(' [CAB]'); await sleep(300);
  const doc=await curDoc(imp);
  const rt=await p.evaluate(async(doc)=>window.__exp(doc),doc);
  const imp2=await p.evaluate((x)=>window.__imp(x),rt);
  out.teste3=await p.evaluate((h)=>{const d=document.createElement('div'); d.innerHTML=h; const im=d.querySelector('img'); return {celula:h.includes('[CELULA]'),cab:!!d.querySelector('.word-header-band')?.textContent.includes('[CAB]'),imgWidth:im?.style.width,colspan:d.querySelectorAll('td[colspan]').length,rowspan:d.querySelectorAll('td[rowspan]').length,footer:!!d.querySelector('.word-footer-band .word-pagenum')};},imp2.html);
}
console.log(JSON.stringify(out,null,1)); await b.close(); process.exit(0);
