import puppeteer from 'puppeteer-core'; import chromium from '@sparticuz/chromium';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const words="lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt".split(" ");
let seed=11; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
const para=(n)=>Array.from({length:n},()=>words[Math.floor(rnd()*words.length)]).join(" ");
const img=(w,h)=>{ const c=`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><rect width='100%' height='100%' fill='#9cf'/></svg>`; return `<img src="data:image/svg+xml;utf8,${encodeURIComponent(c)}" style="width:${w}px;height:${h}px">`; };
const docs={
 texto:()=>Array.from({length:60},(_,i)=>(i%10===0?`<h1>Cap ${i/10}</h1>`:'')+`<p>${para([20,60,120][i%3])}</p>`).join(''),
 imagens:()=>Array.from({length:12},(_,i)=>`<p>${para(30)}</p><p>${img(500,[300,700,900][i%3])}</p>`).join(''),
 tabela:()=>`<p>Antes</p><table><tbody>${Array.from({length:80},(_,i)=>`<tr><td>l${i}</td><td>${para(10)}</td></tr>`).join('')}</tbody></table><p>Depois</p>`,
 quebras:()=>`<p>a</p><div class="word-page-break"></div><p>b</p><div class="word-page-break"></div><div class="word-page-break"></div><p>c ${para(400)}</p>`,
 fonte:()=>Array.from({length:30},()=>`<p style="font-size:22pt;line-height:2">${para(40)}</p>`).join(''),
};
const b = await puppeteer.launch({ args: chromium.args.concat(['--no-sandbox']), executablePath: await chromium.executablePath(), headless: 'shell' });
const URL=process.env.URL||'http://localhost:8765/index.html';
const res={};
for(const engine of ['classic','model']) for(const [name,mk] of Object.entries(docs)){
  const p=await b.newPage(); await p.setViewport({width:1400,height:900}); p.on('pageerror',e=>console.log('PAGEERR',e.message.slice(0,160)));
  await p.goto(URL); await sleep(500);
  await p.evaluate((e)=>localStorage.setItem('libano.word.pageEngine',e),engine);
  await p.goto(URL); await sleep(500);
  await p.evaluate((h)=>window.__mountWord({id:'t',title:'T',content:h,page_size:'a4',orientation:'retrato',margins:'normal'}),mk()); await sleep(2500);
  res[engine+'/'+name]=await p.evaluate(()=>{
    const body=document.querySelector('.wordRichBody'); const gaps=[...document.querySelectorAll('.wg-gap')].map(g=>g.getBoundingClientRect()).filter(r=>r.height>0);
    let overlap=0, empties=0; const rects=[];
    const blocks=[...body.querySelectorAll(':scope > p, :scope > h1, :scope > h2, :scope > div:not(.word-page-break):not(.word-page-meta):not(.wordGapLayer), td, li')];
    for(const el of blocks){ const r=document.createRange(); r.selectNodeContents(el); for(const q of r.getClientRects()){ if(q.height<2||q.width<2) continue; for(const g of gaps){ if(q.bottom>g.top+3 && q.top<g.bottom-3) overlap++; } } }
    const imgs=[...body.querySelectorAll('img')]; let imgCut=0; for(const im of imgs){ const q=im.getBoundingClientRect(); for(const g of gaps) if(q.bottom>g.top+3&&q.top<g.bottom-3) imgCut++; }
    return {pages:gaps.length+1, overlapLines:overlap, imgCut, why:body.__pageWhy||'', model:!!body.__pageModel};
  });
  await p.close();
}
console.log(JSON.stringify(res,null,1)); await b.close(); process.exit(0);
