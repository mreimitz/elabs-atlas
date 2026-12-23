import re
s=open('app.js').read()
def r(a,b,n=1):
    global s
    assert s.count(a)==n,(a,s.count(a));s=s.replace(a,b)
r("let last=innerWidth;",open('data2.js').read()+open('data3.js').read()+open('place.js').read()+open('map.js').read()+open('views.js').read()+open('study.js').read()+"\nlet lastW=innerWidth;")
r("if(last>760!==innerWidth>760)draw();else{fit();links()}last=innerWidth","if(lastW>760!==innerWidth>760)draw();else if(MW!==mapW()&&/^(atlas|study|any)$/.test(R)){MW=mapW();draw()}else{fit();links();wire()}lastW=innerWidth")
r("document.fonts?.ready.then(()=>{fit();links()})","document.fonts?.ready.then(()=>{fit();links();wire()})")
r("function go(){const h=location.hash.slice(1);const n=V[h]?h:'home';if(n!==R)scrollTo(0,0);R=n;","function go(){const [h,...pp]=(location.hash.slice(1)||'atlas').split('/');S.pp=pp;const n=V[h]?h:'atlas',was=R,from=S.at||[];if(n==='atlas'){where(pp);if(was==='atlas'&&from.join()!==S.at.join()){zoom(from,()=>{draw();$('.dock')&&($('.dock').scrollTop=0);$('.map').scrollTop=0});if(!wide())scrollTo(0,0);document.title=($('h1')?.textContent||'Atlas')+' – Projects as a living map';return}}if(n!==R)scrollTo(0,0);R=n;")
r("<span>Concept, sample data</span>'+Object.entries(CHROME)","<span>'+(R==='atlas'||R==='study'?'Concept, real data of 22 Dec':R==='any'?'Concept, type anything':'Concept, sample project')+'</span>'+Object.entries({atlas:'A software project',study:'A research project',any:'Any project',...CHROME,research:null}).filter(x=>x[1])")
r("const k=Math.min((f.clientWidth-40)/W,(f.clientHeight-30)/H,1.35);s.style.transform=`scale(${k}) translate(-50%,-50%)`","const kw=(f.clientWidth-40)/W,kh=(f.clientHeight-30)/H,ns=/^(atlas|study|any)$/.test(R);let k=Math.min(kw,kh,ns?1.12:1.35);const sc=ns&&kh<kw&&kh<.92;f.classList.toggle('scr',sc);if(sc)k=Math.min(kw,.92);s.style.transform=`scale(${k}) translate(-50%,${sc?0:'-50%'})`")
i=s.index("function draw(){");j=s.index("\n",s.index("fit();",i)) if "fit();" in s[i:i+3000] else None
s=s[:j].rstrip()+s[j:]
s=s.replace("function draw(){","function draw(){draw0();wire()}\nfunction draw0(){",1)
css=open('style.css').read()+open('map.css').read()+open('views.css').read()
h=open('head.txt').read();head=h[h.index('<!DOCTYPE'):h.index('\nH\n')]
head=re.sub(r'<meta name="claude:search" content="[^"]*">','<meta name="claude:search" content="A clickable product design concept for project pages in an architecture tool. A software project is shown as its own architecture: open a part, then a building block, then a work item, and see what is changing, planned and waiting at each level. Drawn from the real roadmap and code history of Atlas. Also includes an earlier sample project with a plan board, review screen and guided tour.">',head)
open('index.html','w').write(head+'\n'+css+'</style></head><body><nav id="jump" aria-label="Concept screens"></nav><div id="app"></div><nav id="tab" aria-label="Project views"></nav><script>'+s+'</script></body></html>')
open('all.js','w').write(s)
