import {createRequire} from 'module';const q=createRequire(new URL('../../../../../../../package.json',import.meta.url));const {chromium}=q('@playwright/test');
const b=await chromium.launch(),out=[],u='file://'+process.cwd()+'/index.html#';
const run=async(n,w,h,f)=>{const p=await b.newPage({viewport:{width:w,height:h}});p.setDefaultTimeout(8000);p.on('pageerror',e=>out.push(n+' ERR '+e.message));try{await f(p);out.push(n+' ok')}catch(e){out.push(n+' FAIL '+e.message.slice(0,200))}finally{await p.close()}};
const has=(p,t)=>p.waitForFunction(t=>document.querySelector('#app').innerText.includes(t),t,{timeout:4000});
const wait=(p,ms=700)=>p.waitForTimeout(ms);
try{await Promise.all([
run('dark',1440,900,async p=>{await p.goto(u+'home');await p.click('[data-theme-t]');await wait(p);await p.screenshot({path:'f_dark.png'})}),
run('review all',1440,900,async p=>{await p.goto(u+'review');if(!await p.isDisabled('[data-do=dec]'))throw Error('decide enabled');await p.click('[data-pick=one]');await p.click('[data-do=dec]');await p.click('[data-mv=n]');await p.click('[data-ask]');if(!await p.isDisabled('[data-send]'))throw Error('send enabled');await p.fill('#cm','Shorter');await p.click('[data-send]');await has(p,'Change asked');await p.click('[data-mv=n]');await p.click('[data-do=retry]');await p.click('[data-mv=n]');await p.click('[data-do=spec]');await p.click('text=Back home');await has(p,'Nothing waits for you');await p.click('.seg >> text=Plan');await has(p,'v0.4 is clear to start, planned for 6 Feb');await wait(p,300);await p.screenshot({path:'f_planok.png'})}),
run('tour',1440,900,async p=>{await p.goto(u+'visit');for(let i=0;i<5;i++)await p.click('[data-tour="1"]');await has(p,'Waiting for you')}),
run('play',1440,900,async p=>{await p.goto(u+'home');await p.click('[data-play]');await wait(p,3600);await has(p,'Card numbers leave your app')}),
run('people+panel',1440,900,async p=>{await p.goto(u+'plan');await p.click('[data-by=who]');await p.click('.it[data-node=vault]');await wait(p,300);await p.screenshot({path:'f_people.png'})}),
run('create',1440,900,async p=>{await p.goto(u+'create');await p.click('[data-tpl=res]');await p.fill('#nm','Why now <b>?');await p.click('text=Create >> nth=-1');await has(p,'Why now <b>?')}),
run('720',720,900,async p=>{await p.goto(u+'home');await wait(p);await p.screenshot({path:'f_w720.png'})}),
run('1000',1000,800,async p=>{for(const r of ['plan','home']){await p.goto(u+r);await wait(p,400);const o=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);if(o>0)throw Error(r+' overflow '+o)}await p.screenshot({path:'f_w1000.png'})})])}finally{await b.close()}
console.log(out.join('\n'))
