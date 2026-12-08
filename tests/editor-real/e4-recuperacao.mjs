import puppeteer from 'puppeteer-core'; import chromium from '@sparticuz/chromium';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const b = await puppeteer.launch({ args: chromium.args.concat(['--no-sandbox']), executablePath: await chromium.executablePath(), headless: 'shell' });
const URL=process.env.URL||'http://localhost:8765/index.html';
const doc=(extra={})=>({id:'rec1',title:'Rec',content:'<p>texto original</p>',updated_at:'2020-01-01T00:00:00Z',page_size:'a4',orientation:'retrato',margins:'normal',...extra});
const state=(p)=>p.evaluate(()=>document.querySelector('.wordSaveState')?.textContent);
const out={};
{ // 1) salvamento normal: dirty -> salvo e rascunho apagado
  const p=await b.newPage(); await p.setViewport({width:1300,height:900}); p.on('pageerror',e=>console.log('PAGEERR',e.message.slice(0,160)));
  await p.goto(URL); await sleep(600); await p.evaluate(()=>localStorage.clear());
  await p.evaluate((d)=>window.__mountWord(d),doc()); await sleep(1500);
  out.inicial=await state(p);
  await p.evaluate(()=>{const el=document.querySelector('.wordRichBody p'); const r=document.createRange(); r.selectNodeContents(el); r.collapse(false); const s=getSelection(); document.querySelector('.wordRichBody').focus(); s.removeAllRanges(); s.addRange(r);});
  await p.keyboard.type(' NOVO',{delay:10}); await sleep(150);
  out.depoisDigitar=await state(p); out.draftAntes=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('word.draft')).length);
  await sleep(2500);
  out.salvo=await state(p); out.saves=await p.evaluate(()=>window.__wordSaves.length); out.draftDepois=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('word.draft')).length);
  await p.close();
}
{ // 2) falha ao salvar -> erro + rascunho fica; reabrir oferece recuperar
  const p=await b.newPage(); await p.setViewport({width:1300,height:900});
  await p.goto(URL); await sleep(600); await p.evaluate(()=>localStorage.clear());
  await p.evaluate((d)=>window.__mountWord(d,{onSave:()=>null}),doc()); await sleep(1500);
  await p.evaluate(()=>{const el=document.querySelector('.wordRichBody p'); const r=document.createRange(); r.selectNodeContents(el); r.collapse(false); const s=getSelection(); document.querySelector('.wordRichBody').focus(); s.removeAllRanges(); s.addRange(r);});
  await p.keyboard.type(' ALTERACAO PERDIDA',{delay:10}); await sleep(2500);
  out.erro=await state(p); out.draftFicou=await p.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('word.draft')).length);
  await p.close();
  const q=await b.newPage(); await q.setViewport({width:1300,height:900});
  await q.goto(URL); await sleep(600);
  await q.evaluate((d)=>window.__mountWord(d),doc()); await sleep(2200);
  out.banner=await q.evaluate(()=>document.querySelector('.wordRecoverBar')?.textContent||null);
  await q.evaluate(()=>[...document.querySelectorAll('.wordRecoverBar button')].find(x=>x.textContent==='Recuperar').click()); await sleep(800);
  out.recuperado=await q.evaluate(()=>document.querySelector('.wordRichBody').textContent);
  await q.keyboard.down('Control'); await q.keyboard.press('z'); await q.keyboard.up('Control'); await sleep(400);
  out.aposDesfazer=await q.evaluate(()=>document.querySelector('.wordRichBody').textContent);
  out.bannerDepois=await q.evaluate(()=>!!document.querySelector('.wordRecoverBar'));
  await q.close();
}
console.log(JSON.stringify(out,null,1)); await b.close(); process.exit(0);
