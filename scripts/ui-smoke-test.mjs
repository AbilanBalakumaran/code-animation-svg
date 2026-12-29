import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const name=process.env.BROWSER||'chromium';
const type={chromium,firefox,webkit}[name];
if(!type) throw new Error('Unknown browser '+name);
const mime={'.html':'text/html','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
  try{
    const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);
    const file=path.resolve(root,pathname==='/'?'index.html':pathname.slice(1));
    if(!file.startsWith(root+path.sep)) throw new Error('bad path');
    res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});
    res.end(await readFile(file));
  }catch{res.writeHead(404);res.end('Not found');}
});
await new Promise(r=>server.listen(4173,'127.0.0.1',r));
await mkdir('test-results/'+name,{recursive:true});
const browser=await type.launch({headless:true});
const failures=[],passed=[],reports=[];
const viewports=[
  {name:'phone-320',width:320,height:640},{name:'phone-375',width:375,height:667},
  {name:'phone-390',width:390,height:844},{name:'phone-430',width:430,height:932},
  {name:'phone-landscape-640',width:640,height:360},{name:'phone-landscape-667',width:667,height:375},
  {name:'tablet-768',width:768,height:1024},{name:'tablet-1024',width:1024,height:768},
  {name:'desktop-1366',width:1366,height:768},{name:'desktop-1920',width:1920,height:1080}
];
const assert=(ok,msg)=>{if(!ok)throw new Error(msg);};
const overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
async function installMockBackend(context,{generation=false}={}){
  await context.addInitScript(({generationEnabled})=>{
    const nativeFetch=window.fetch.bind(window);
    window.__nexusMockCalls={health:0,generate:0};
    const json=(data)=>new Response(JSON.stringify(data),{
      status:200,headers:{'Content-Type':'application/json'}
    });
    window.fetch=async(input,init={})=>{
      const url=typeof input==='string'?input:input instanceof URL?input.href:input?.url||String(input);
      if(url.endsWith('/health')){
        window.__nexusMockCalls.health++;
        return json({ok:true,configuredProviders:['test-provider']});
      }
      if(generationEnabled&&url.endsWith('/api/generate')){
        window.__nexusMockCalls.generate++;
        const raw=init.body??(input instanceof Request?await input.clone().text():'{}');
        const payload=JSON.parse(typeof raw==='string'?raw:'{}');
        const response=()=>json({
          svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><circle id="generated-circle" cx="100" cy="100" r="48" fill="#059FFE"/></svg>',
          code:"tl.to(svgRoot.querySelector('#generated-circle'), { rotation: 360, duration: 1 });",
          title:'Nexus test animation',provider:'Mock IA'
        });
        if(payload.prompt==='Test Nexus slow generation'){
          const signal=init.signal||(input instanceof Request?input.signal:null);
          return new Promise((resolve,reject)=>{
            if(signal?.aborted){reject(new DOMException('Aborted','AbortError'));return;}
            const timer=setTimeout(()=>resolve(response()),1200);
            signal?.addEventListener('abort',()=>{
              clearTimeout(timer);
              reject(new DOMException('Aborted','AbortError'));
            },{once:true});
          });
        }
        return response();
      }
      return nativeFetch(input,init);
    };
  },{generationEnabled:generation});
}
async function test(label,fn){
  try{await fn();passed.push(label);console.log('PASS '+label);}
  catch(e){failures.push({label,error:String(e.stack||e)});console.error('FAIL '+label+' '+e.message);}
}
async function metrics(page,vp){
  const m=await page.evaluate(()=>{
    const r=s=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x,y:b.y,left:b.left,top:b.top,right:b.right,bottom:b.bottom,width:b.width,height:b.height};};
    const buttons=[...document.querySelectorAll('button:not([hidden])')].filter(e=>getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden').map(e=>{const b=e.getBoundingClientRect();return {text:e.getAttribute('aria-label')||e.textContent.trim().slice(0,30),left:b.left,right:b.right,width:b.width,height:b.height};});
    return {docWidth:document.documentElement.scrollWidth,app:r('#app'),main:r('#chat-main'),sidebar:r('#app-sidebar'),menu:r('#btn-mobile-menu'),composer:r('.composer-card'),prompt:r('#ai-prompt'),attach:r('#btn-import'),send:r('#btn-generate'),fileHint:r('.composer-file-hint'),buttons,htmlClass:document.documentElement.className};
  });
  assert(m.docWidth<=vp.width+1,'horizontal overflow '+m.docWidth+'>'+vp.width);
  for(const b of m.buttons) if(b.width>0&&b.height>0) assert(b.left>=-1&&b.right<=vp.width+1,'button outside viewport '+JSON.stringify(b));
  if(m.prompt&&m.attach&&m.send){
    assert(!overlap(m.prompt,m.attach),'attach overlaps prompt');
    assert(!overlap(m.prompt,m.send),'send overlaps prompt');
    assert(m.attach.width>=36&&m.send.width>=36,'composer button touch target too small');
    assert(Math.abs(m.attach.top-m.send.top)<=6,'attach and send buttons are not on the same row');
    if(m.fileHint&&m.fileHint.height>0){
      assert(m.fileHint.height<=22,'desktop file hint wraps vertically: '+JSON.stringify(m.fileHint));
      assert(Math.abs((m.fileHint.top+m.fileHint.height/2)-(m.attach.top+m.attach.height/2))<=8,'desktop file hint is not vertically centered with attach button: hint='+JSON.stringify(m.fileHint)+' attach='+JSON.stringify(m.attach));
    }
  }
  return m;
}
for(const vp of viewports){
  const mobile=vp.width<768;
  const context=await browser.newContext({viewport:{width:vp.width,height:vp.height},deviceScaleFactor:mobile?2:1,isMobile:mobile&&name!=='firefox',hasTouch:mobile&&name!=='firefox',serviceWorkers:'allow'});
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(15000);
  const jsErrors=[],consoleErrors=[];
  page.on('pageerror',e=>jsErrors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text());});
  await installMockBackend(context);
  try{
    await page.goto('http://127.0.0.1:4173/',{waitUntil:'networkidle'});
    await page.locator('#ai-prompt').waitFor({state:'visible'});
    await page.evaluate(()=>document.fonts.ready);
    await test(name+'/'+vp.name+' boot sans erreur JS',async()=>assert(jsErrors.length===0,jsErrors.join(' | ')));
    await test(name+'/'+vp.name+' alignement et débordement',async()=>{
      const m=await metrics(page,vp);
      assert(m.app&&m.app.width>0&&m.app.height>0,'app has no dimensions');
      assert(m.composer&&m.composer.height>0,'composer invisible');
    });
    if(mobile){
      await test(name+'/'+vp.name+' hamburger ouvre le menu',async()=>{
        const b=await page.locator('#btn-mobile-menu').boundingBox();
        assert(b&&b.width>=40&&b.height>=40,'hamburger absent ou trop petit');
        if(name==='firefox') await page.locator('#btn-mobile-menu').click();
        else await page.locator('#btn-mobile-menu').tap();
        await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
        const side=await page.locator('#app-sidebar').boundingBox();
        assert(side&&side.x>=-1&&side.width<=301&&side.x+side.width<=vp.width+1,'sidebar shifted '+JSON.stringify(side));
        const header=await page.locator('.chat-topbar').boundingBox();
        const appBox=await page.locator('#app').boundingBox();
        assert(side&&header&&appBox&&Math.abs(side.y-header.y)<=1&&Math.abs(side.y+side.height-(appBox.y+appBox.height))<=1,'sidebar top/bottom not aligned with app header and viewport '+JSON.stringify({side,header,appBox}));
        assert(await page.locator('#app-sidebar').evaluate(e=>e.parentElement===document.body),'sidebar portal not attached to body');
        await page.screenshot({path:'test-results/'+name+'/'+vp.name+'-menu-open.png'});
      });
      await test(name+'/'+vp.name+' paramètres et test connexion',async()=>{
        await page.locator('#btn-settings').click();
        await page.locator('#modal-settings').waitFor({state:'visible'});
        const d=await page.locator('.modal-dialog').boundingBox();
        assert(d&&d.x>=-1&&d.x+d.width<=vp.width+1,'settings dialog outside viewport '+JSON.stringify(d));
        await page.locator('#cloudflare-api-url').fill('https://nexus-api.mangateamz2.workers.dev');
        await page.locator('#btn-test-cloudflare').click();
        await page.waitForFunction(()=>{
          const text=document.querySelector('#cloudflare-connection-status')?.textContent||'';
          return text.includes('Connecté')||text.includes('Connexion impossible');
        },{timeout:5000});
        const connectionText=await page.locator('#cloudflare-connection-status').textContent();
        assert(connectionText.includes('Connecté'),'health endpoint test failed: '+connectionText);
        await page.locator('#btn-save-settings').click();
        await page.locator('#modal-settings').waitFor({state:'hidden'});
        const savedUrl=await page.evaluate(()=>JSON.parse(localStorage.getItem('nexus_ai_settings')||'{}').apiBaseUrl);
        assert(savedUrl==='https://nexus-api.mangateamz2.workers.dev','Worker URL was not saved');
      });
      await test(name+'/'+vp.name+' voile et bouton interne ferment le menu',async()=>{
        await page.locator('#btn-mobile-menu').click();
        await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
        await page.locator('#sidebar-backdrop').click({position:{x:vp.width-12,y:80}});
        await page.waitForFunction(()=>!document.querySelector('#app').classList.contains('mobile-sidebar-open'));
        await page.locator('#btn-mobile-menu').click();
        await page.locator('#btn-sidebar-toggle').click();
        await page.waitForFunction(()=>!document.querySelector('#app').classList.contains('mobile-sidebar-open'));
        assert(await page.locator('#app-sidebar').evaluate(e=>e.parentElement.id==='app'),'sidebar not restored');
      });
    }else{
      await test(name+'/'+vp.name+' sidebar desktop se replie et se déploie',async()=>{
        const side=page.locator('#app-sidebar');
        assert((await side.boundingBox()).width>=250,'sidebar desktop absent');
        await page.locator('#btn-sidebar-toggle').click();
        await page.waitForFunction(()=>document.querySelector('#app').classList.contains('sidebar-collapsed')&&document.querySelector('#app-sidebar').getBoundingClientRect().width<=60);
        assert((await side.boundingBox()).width<=60,'sidebar not collapsed');
        await page.locator('#btn-sidebar-toggle').click();
        await page.waitForFunction(()=>!document.querySelector('#app').classList.contains('sidebar-collapsed')&&document.querySelector('#app-sidebar').getBoundingClientRect().width>=250);
        assert((await side.boundingBox()).width>=250,'sidebar did not expand');
      });
      await test(name+'/'+vp.name+' paramètres desktop',async()=>{
        await page.locator('#btn-settings').click();
        await page.locator('#modal-settings').waitFor({state:'visible'});
        await page.locator('#btn-save-settings').click();
        await page.locator('#modal-settings').waitFor({state:'hidden'});
        const savedUrl=await page.evaluate(()=>JSON.parse(localStorage.getItem('nexus_ai_settings')||'{}').apiBaseUrl);
        assert(savedUrl==='https://nexus-api.mangateamz2.workers.dev','Worker URL was not saved');
      });
    }
    await test(name+'/'+vp.name+' thème et suggestions',async()=>{
      const before=await page.locator('html').getAttribute('data-theme');
      if(mobile){
        await page.locator('#btn-mobile-menu').click();
        await page.locator('#btn-theme').click();
        await page.locator('#btn-sidebar-toggle').click();
      }else{
        await page.locator('#btn-theme').click();
      }
      assert(await page.locator('html').getAttribute('data-theme')!==before,'theme button does nothing');
      await page.locator('.suggestion').first().click();
      assert((await page.locator('#ai-prompt').inputValue()).length>10,'suggestion did not populate prompt');
      assert(await page.locator('#btn-generate').isEnabled(),'send button remains disabled');
      await page.locator('#ai-prompt').fill('');
    });
    await test(name+'/'+vp.name+' import SVG, preview, clear',async()=>{
      await page.locator('#file-input').setInputFiles({name:'nexus-check.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle id="c" cx="50" cy="50" r="30" fill="#059FFE"/></svg>')});
      await page.locator('#svg-chip').waitFor({state:'visible',timeout:5000});
      await page.frameLocator('iframe.svg-preview-frame').locator('svg').waitFor({state:'visible',timeout:5000});
      await page.locator('#toast').waitFor({state:'visible'});
      if(mobile){
        const toastBox=await page.locator('#toast').boundingBox();
        assert(toastBox&&toastBox.width<vp.width-40,'mobile toast is still stretched across the screen: '+JSON.stringify(toastBox));
        assert(await page.locator('#toast').evaluate(e=>getComputedStyle(e).pointerEvents==='none'),'toast blocks touch input');
      }
      const chipBox=await page.locator('#svg-chip').boundingBox();
      const composerBox=await page.locator('.composer-card').boundingBox();
      assert(chipBox&&composerBox&&chipBox.y+chipBox.height<=composerBox.y+1,
        'SVG attachment chip overlaps the composer: chip='+JSON.stringify(chipBox)+' composer='+JSON.stringify(composerBox));
      await page.locator('#svg-chip-clear').click();
      await page.locator('#svg-chip').waitFor({state:'hidden'});
    });
    await test(name+'/'+vp.name+' état hors ligne',async()=>{
      await context.setOffline(true);
      await page.waitForTimeout(100);
      assert(await page.locator('#network-status').isVisible(),'offline badge missing');
      assert(await page.locator('#btn-generate').isDisabled(),'generate enabled offline');
      await context.setOffline(false);
      await page.waitForTimeout(100);
      assert(await page.locator('#network-status').isHidden(),'offline badge not cleared');
    });
    const m=await metrics(page,vp);
    reports.push({viewport:vp,metrics:m,jsErrors,consoleErrors});
    await page.screenshot({path:'test-results/'+name+'/'+vp.name+'.png'});
    if(jsErrors.length)failures.push({label:name+'/'+vp.name+' JavaScript',error:jsErrors.join(' | ')});
  }catch(e){
    failures.push({label:name+'/'+vp.name+' scenario',error:String(e.stack||e)});
    console.error('FATAL '+vp.name+' '+e.message);
    try{await page.screenshot({path:'test-results/'+name+'/'+vp.name+'-failure.png'});}catch{}
  }finally{await context.close();}
}
{
  const context=await browser.newContext({
    viewport:{width:390,height:844},deviceScaleFactor:2,
    isMobile:name!=='firefox',hasTouch:name!=='firefox'
  });
  const page=await context.newPage();
  page.setDefaultTimeout(7000);
  page.setDefaultNavigationTimeout(15000);
  await installMockBackend(context,{generation:true});
  await page.goto('http://127.0.0.1:4173/',{waitUntil:'networkidle'});
  await page.locator('#ai-prompt').fill('Test Nexus animation');
  await test(name+'/workflow : génération, aperçu, commandes et exports',async()=>{
    await page.locator('#btn-generate').click();
    await page.locator('.chat-msg.bot .preview-actions').waitFor({state:'visible'});
    await page.frameLocator('iframe.svg-preview-frame').locator('#generated-circle').waitFor({state:'visible'});
    const controls=page.locator('.chat-msg.bot .preview-actions button');
    await controls.nth(0).click();
    await controls.nth(1).click();
    await page.locator('.chat-msg.bot .code-details summary').click();
    assert(await page.locator('.chat-msg.bot .code-details').evaluate(e=>e.open),'generated code panel did not open');
    const svgDownloadPromise=page.waitForEvent('download');
    await controls.nth(3).click();
    const svgDownload=await svgDownloadPromise;
    assert(/\.svg$/i.test(svgDownload.suggestedFilename()),'SVG export has wrong extension');
    const htmlDownloadPromise=page.waitForEvent('download');
    await controls.nth(4).click();
    const htmlDownload=await htmlDownloadPromise;
    assert(/\.html$/i.test(htmlDownload.suggestedFilename()),'HTML export has wrong extension');
    await page.waitForFunction(()=>document.querySelector('#recent-list').children.length>0);
    assert(await page.evaluate(()=>window.__nexusMockCalls.generate===1),'unexpected generation request count '+JSON.stringify(await page.evaluate(()=>window.__nexusMockCalls)));
  });
  await test(name+'/workflow : arrêter une génération',async()=>{
    await page.locator('#ai-prompt').fill('Test Nexus slow generation');
    await page.locator('#btn-generate').click();
    await page.locator('#btn-stop').waitFor({state:'visible'});
    await page.locator('#btn-stop').click();
    await page.locator('.chat-msg.bot .message-text').filter({hasText:'Génération arrêtée'}).waitFor({state:'visible'});
    assert(await page.locator('#chat-typing').isHidden(),'typing state remained visible after stop');
    assert(await page.locator('#btn-generate').isVisible(),'send button did not return after stop');
  });
  await test(name+'/workflow : nouvelle discussion, historique, renommage et suppression',async()=>{
    if(name!=='firefox') await page.locator('#btn-mobile-menu').tap();
    else await page.locator('#btn-mobile-menu').click();
    await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#btn-new-chat').click();
    await page.locator('#empty-state').waitFor({state:'visible'});
    await page.waitForFunction(()=>document.querySelector('#recent-list').children.length>0);
    if(name!=='firefox') await page.locator('#btn-mobile-menu').tap();
    else await page.locator('#btn-mobile-menu').click();
    await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
    await page.locator('#recent-list .recent-open').first().click();
    await page.locator('.chat-msg.bot .preview-actions').waitFor({state:'visible'});
    assert(await page.locator('#app').evaluate(e=>!e.classList.contains('mobile-sidebar-open')),'sidebar did not close after opening a conversation');
    if(name!=='firefox') await page.locator('#btn-mobile-menu').tap();
    else await page.locator('#btn-mobile-menu').click();
    await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
    page.once('dialog',dialog=>dialog.accept('Nexus test renommée'));
    await page.locator('#recent-list .recent-action[aria-label^="Renommer"]').first().click();
    await page.locator('#recent-list .recent-open').filter({hasText:'Nexus test renommée'}).waitFor({state:'visible'});
    page.once('dialog',dialog=>dialog.accept());
    await page.locator('#recent-list .recent-action[aria-label^="Supprimer"]').first().click();
    await page.waitForFunction(()=>document.querySelector('#recent-list').children.length===0);
    await page.locator('#empty-state').waitFor({state:'visible'});
  });
  await page.screenshot({path:'test-results/'+name+'/workflow-mobile-final.png'});
  await context.close();
}

if(name==='chromium'||name==='webkit'){
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,serviceWorkers:'allow'});
  await context.addInitScript(()=>{
    const native=window.matchMedia.bind(window);
    window.matchMedia=q=>q==='(display-mode: standalone)'?{matches:true,media:q,onchange:null,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return false;}}:native(q);
    try{Object.defineProperty(navigator,'standalone',{configurable:true,value:true});}catch{}
  });
  const page=await context.newPage();
  page.setDefaultTimeout(5000);
  page.setDefaultNavigationTimeout(15000);
  await page.goto('http://127.0.0.1:4173/',{waitUntil:'networkidle'});
  await page.waitForFunction(()=>document.documentElement.classList.contains('pwa-standalone'));
  await test(name+'/PWA standalone : composer et hamburger',async()=>{
    const c=await page.locator('.composer-card').boundingBox();
    assert(c&&c.y>=0&&c.y+c.height<=844+1,'composer clipped '+JSON.stringify(c));
    await page.locator('#btn-mobile-menu').click();
    await page.waitForFunction(()=>document.querySelector('#app').classList.contains('mobile-sidebar-open'));
    const s=await page.locator('#app-sidebar').boundingBox();
    assert(s&&s.x>=-1&&s.x+s.width<=390+1,'sidebar PWA shifted '+JSON.stringify(s));
    const header=await page.locator('.chat-topbar').boundingBox();
    const appBox=await page.locator('#app').boundingBox();
    assert(s&&header&&appBox&&Math.abs(s.y-header.y)<=1&&Math.abs(s.y+s.height-(appBox.y+appBox.height))<=1,'sidebar PWA top/bottom not aligned with app header and viewport '+JSON.stringify({s,header,appBox}));
    await page.screenshot({path:'test-results/'+name+'/pwa-standalone-menu-open.png'});
  });
  await page.screenshot({path:'test-results/'+name+'/pwa-standalone-phone.png'});
  await context.close();
}
await browser.close();
await new Promise(r=>server.close(r));
const summary={browser:name,passed:passed.length,failed:failures.length,failures,reports};
await writeFile('test-results/'+name+'-report.json',JSON.stringify(summary,null,2));
console.log(JSON.stringify({browser:name,passed:passed.length,failed:failures.length,failures},null,2));
if(failures.length)process.exitCode=1;
