import puppeteer from 'puppeteer-core'; import chromium from '@sparticuz/chromium';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const words="lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua".split(" ");
let seed=7; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const para=(n)=>Array.from({length:n},()=>words[Math.floor(rnd()*words.length)]).join(" ");
const longDoc=(n)=>Array.from({length:n},(_,i)=>`<p>P${i} ${para(60)}</p>`).join("");
const b = await puppeteer.launch({ args: chromium.args.concat(['--no-sandbox']), executablePath: await chromium.executablePath(), headless: 'shell' });
const URL=process.env.URL||'http://localhost:8765/index.html';
async function open(html){ const p=await b.newPage(); await p.setViewport({width:1400,height:900}); p.on('pageerror',e=>console.log('PAGEERR',e.message.slice(0,160)));
  await p.goto(URL); await sleep(800);
  await p.evaluate((h)=>window.__mountWord({id:'t',title:'T',content:h,page_size:'a4',orientation:'retrato',margins:'normal'}),html); await sleep(1800); return p; }
const caretIn=(p)=>p.evaluate(()=>{const s=getSelection(); if(!s.rangeCount) return null; const n=s.anchorNode; const el=n.nodeType===1?n:n.parentElement; const blk=el.closest('.wordRichBody > *'); return {blk:blk?.textContent.slice(0,6), off:s.anchorOffset, inBody:!!el.closest('.wordRichBody')};});
const place=(p,idx,off)=>p.evaluate((idx,off)=>{const body=document.querySelector('.wordRichBody'); const el=[...body.children].filter(e=>!e.classList.contains('word-page-meta'))[idx]; const t=el.firstChild; const r=document.createRange(); r.setStart(t,off); r.collapse(true); body.focus(); const s=getSelection(); s.removeAllRanges(); s.addRange(r);},idx,off);
const out={};
// T1: digitar no meio de documento extenso
{ const p=await open(longDoc(80)); await place(p,40,10); const st0=await p.evaluate(()=>document.querySelector('.wordPageArea')?.scrollTop);
  await p.keyboard.type('ZZZ',{delay:20}); await sleep(900);
  out.T1=await p.evaluate(()=>{const body=document.querySelector('.wordRichBody'); const kids=[...body.children].filter(e=>!e.classList.contains('word-page-meta')); return {where:kids.findIndex(k=>k.textContent.includes('ZZZ')), pages:document.querySelectorAll('.wg-gap').length+1, scroll:document.querySelector('.wordPageArea')?.scrollTop};}); out.T1.scroll0=st0; await p.close(); }
// T2: Enter / Backspace perto de quebra de página
{ const p=await open(longDoc(30)); const idx=await p.evaluate(()=>{const body=document.querySelector('.wordRichBody'); const kids=[...body.children].filter(e=>!e.classList.contains('word-page-meta')); const g=document.querySelector('.wg-gap'); const gy=g.getBoundingClientRect().top; return kids.findIndex(k=>k.getBoundingClientRect().bottom>gy-2)-1;});
  await place(p,idx,5); await p.keyboard.press('Enter'); await sleep(200); await p.keyboard.type('NOVO'); await sleep(700);
  out.T2a=await p.evaluate(()=>{const kids=[...document.querySelectorAll('.wordRichBody > *')].filter(e=>!e.classList.contains('word-page-meta')); return kids.map(k=>k.textContent.slice(0,6)).filter((t,i)=>t.startsWith('NOVO')||t.startsWith('P')).length;});
  for(let i=0;i<4;i++){ await p.keyboard.press('Backspace'); await sleep(80);} await sleep(500);
  out.T2b=await p.evaluate(()=>[...document.querySelectorAll('.wordRichBody > *')].filter(e=>!e.classList.contains('word-page-meta')).length); out.T2idx=idx;
  out.T2caret=await caretIn(p); await p.close(); }
// T3: colar texto grande (texto simples e HTML estruturado)
{ const p=await open('<p>inicio</p>'); const big=Array.from({length:1500},(_,i)=>`linha ${i} ${para(25)}`).join('\n');
  await place(p,0,3);
  const t=await p.evaluate((big)=>{const dt=new DataTransfer(); dt.setData('text/plain',big); const t0=performance.now(); document.querySelector('.wordRichBody').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true})); return performance.now()-t0;},big);
  await sleep(1500);
  out.T3={ms:Math.round(t), blocks:await p.evaluate(()=>[...document.querySelectorAll('.wordRichBody > *')].filter(e=>!e.classList.contains('word-page-meta')).length), caret:await caretIn(p), pages:await p.evaluate(()=>document.querySelectorAll('.wg-gap').length+1)};
  const h='<h1 style="color:#c00">Titulo</h1><p style="font-size:18pt;color:#00f">azul <b>negrito</b></p><table><tr><td>a</td><td>b</td></tr></table><ul><li>x</li></ul><span style="mso-foo:1;color:red">z</span>';
  await place(p,0,0);
  await p.evaluate((h)=>{const dt=new DataTransfer(); dt.setData('text/html','<!--StartFragment-->'+h+'<!--EndFragment-->'); dt.setData('text/plain','Titulo'); document.querySelector('.wordRichBody').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}));},h); await sleep(600);
  out.T3html=await p.evaluate(()=>{const b=document.querySelector('.wordRichBody'); return {h1:!!b.querySelector('h1[style*="color"]'),table:!!b.querySelector('table'),ul:!!b.querySelector('ul'),blue:!!b.querySelector('p[style*="font-size"]'),mso:b.innerHTML.includes('mso-')};}); await p.close(); }
// T4: desfazer/refazer restaura seleção
{ const p=await open('<p>aaa bbb ccc</p><p>ddd eee fff</p>'); await place(p,1,4); await p.keyboard.type('XX'); await sleep(900);
  await place(p,0,0); await p.keyboard.type('YY'); await sleep(900);
  await p.keyboard.down('Control'); await p.keyboard.press('z'); await p.keyboard.up('Control'); await sleep(300);
  out.T4undo=await p.evaluate(()=>[...document.querySelectorAll('.wordRichBody > *')].filter(e=>!e.classList.contains('word-page-meta')).map(e=>e.textContent)); out.T4c1=await caretIn(p);
  await p.keyboard.type('Q'); await sleep(200);
  out.T4typed=await p.evaluate(()=>[...document.querySelectorAll('.wordRichBody > *')].filter(e=>!e.classList.contains('word-page-meta')).map(e=>e.textContent)); await p.close(); }
console.log(JSON.stringify(out,null,1)); await b.close();
