import json,re,glob,datetime as D,collections as C
o=json.load(open('all.json'));X=o['X'];T=o['T'];R='../../../../../../../planning/'
d=lambda s:(D.date.fromisoformat(s[:10])-D.date(2026,10,1)).days if s else None
tt=lambda f:re.sub(r'[`*]','',json.loads((re.search(r'^title: (.*)$',open(f).read(),re.M) or [0,'""'])[1]))
T3={};DX={}
for p in glob.glob(R+'Research/RS-*/topic.md'):
    n=int(re.search(r'RS-(\d+)',p)[1]);b=p[:-8];L=[]
    for k in('outputs','notes','sources'):
        for f in sorted(glob.glob(b+k+'/*.md')):
            if f.endswith(('index.md','log.md')):continue
            m=re.search(r'(\d{4}-\d\d-\d\d)',f.split('/')[-1]);DX[(n,k+'/'+f.split('/')[-1])]=len(L);L.append([tt(f) or f.split('/')[-1][:-3].replace('-',' '),'ons'.index(k[0]),d(m[1]) if m else None])
    t=T[str(n)];T3[n]=dict(t=t['t'],x=t['x'],c=d(t['c']),k=L)
X3={}
miss=0
for f in glob.glob(R+'Roadmap/**/DG-*/item.md',recursive=True):
    n=str(int(re.search(r'DG-(\d+)',f)[1]))
    if n not in X:continue
    x=X[n];cs=set()
    for t,p in re.findall(r'Research/RS-(\d+)[^/)\s]*/((?:outputs|notes|sources)/[\w.-]+?\.md)',open(f).read()):
        q=DX.get((int(t),p));miss+=q is None
        if q is not None:cs.add((int(t),q))
    desc=x['x'];desc=re.sub(r'[`*]','',desc);desc=desc if len(desc)<150 else desc[:150].rsplit(' ',1)[0]+'…'
    c,ff,e=d(x['c']),d(x['f']),d(x['e']);X3[n]=[x['t'],x['a'],c,ff,e,x['d'],[r for r in x['r'] if r in T3],sorted(cs),desc]
print(len(X3),len(T3),'dangling doc links',miss,'e<f',sum(1 for x in X3.values() if x[4] is not None and x[3] is not None and x[4]<x[3]),'done without e',sum(1 for n,x in X3.items() if x[4] is None),'unknown deps',sum(1 for x in X3.values() for q in x[5] if str(q) not in X3))
print('topics with any cited doc',len({t for x in X3.values() for t,_ in x[7]}),'docs',sum(len(t['k']) for t in T3.values()),'cited',len({tuple(q) for x in X3.values() for q in x[7]}))
al=[n for n in T3 if not any(n in x[6] for x in X3.values())];print('uncited',al,[T3[n]['t'][:50] for n in al])
s='const XX='+json.dumps(X3,ensure_ascii=False,separators=(',',':'))+',TT='+json.dumps(T3,ensure_ascii=False,separators=(',',':'))+';\n';open('data3.js','w').write(s);print(len(s))
