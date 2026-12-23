import re,glob,json,collections,io,contextlib
with contextlib.redirect_stdout(io.StringIO()):exec(open('gen2.py').read())
P=R+'planning/'
add={};comp={};rs={};d=None
for l in open('data/ad.txt'):
    if l[0]=='@':d=l.split()[1][:10];continue
    m=re.match(r'A\t(.*/(DG-(\d+))[^/]*/.*)',l)
    if m and '/completed/' in m[1]:comp.setdefault(int(m[3]),d)
FC={};CP=collections.defaultdict(collections.Counter);NC=collections.Counter()
al=sh('git','log','--reverse','--no-merges','--name-only','--date=short','--format=\x01%ad\x02%s')
for c in al.split('\x01')[1:]:
    a,rest=c.split('\x02');s,*fl=rest.split('\n');ns=set(map(int,re.findall(r'DG-(\d+)',s)))
    bs=collections.Counter(b.split('/')[0] for b in map(blk,filter(None,fl)) if b)
    for n in ns:
        if not s.startswith('chore'):FC.setdefault(n,a)
        NC[n]+=1
        if len(ns)<3:
            for b,k in bs.items():CP[n][b]+=min(k,6)*(0.45 if b in('srv','ops') else 1)
KW=[('ill','illustration|figure engine|inkwell'),('des','theme|brand|design system|typeface|colour|color|logo|artwork|token|stylesheet|style'),('whi','whiteboard|ink'),('cha','chart'),('tab','table|formula|spreadsheet'),('mcp','mcp|agent|skill|assistant|api key'),('sto','story|stories|slide|deck|present|scene|stage|narrat|timeline'),('doc','document|markdown|word|docx|page grid|writing|reader|section'),('tog','comment|review|sharing|share|invite|history|collab|presence|notification|mail|lock|proposal|approval'),('sea','home|search|sidebar|explorer|navigation|tabs|shell|menu|library|palette|dialog|modal|toast'),('pro','project|folder|import|copy|template'),('ops','release|deploy|azure|vercel|docker|image|gate|test|ci|build|edition|repo|open.source|licen|upgrade|package'),('srv','sign-in|auth|sso|permission|database|postgres|storage|delete|deletion|trash|backup|server|hosted|api|security|admin|session|entra|audit|load|event'),('dia','diagram|canvas|layout|edge|node|zone|yaml|catalog|component|export|viewer|lens|visual|icon|editor|dialect|flow|kind|legend|connector|arrow|vendor|geograph|map|animation|motion')]
g=lambda t,k:json.loads((re.search(rf'^{k}: (.*)$',t,re.M) or [0,'""'])[1])
cl=lambda s:re.sub(r'[`*]','',s)
X={};how=collections.Counter()
AD0={n:k for k,l in __import__('ast').literal_eval(re.search(r'^D=dict\((.*)\)$',open('gen.py').read(),re.M)[1].join(['{','}']).replace('=',"':").replace('{',"{'",1).replace('],',"],'")).items() for n in l}
for p in glob.glob(P+'Roadmap/DG-*/item.md')+glob.glob(P+'Roadmap/completed/DG-*/item.md'):
    n=int(re.search(r'DG-(\d+)',p)[1]);t=open(p).read();lg=open(p.replace('item.md','log.md')).read();ds=sorted(re.findall(r'^## (\d{4}-\d\d-\d\d)',lg,re.M))
    st=g(t,'status');done=st=='done'
    e=None
    if done:
        e=ds[-1]
        if n in comp and comp[n]>'2026-11-15':e=comp[n]
        elif g(t,'timestamp')[:10]<e:e=max(ds[0],g(t,'timestamp')[:10])
    fc=FC.get(n)
    if fc and e and fc>e:fc=e
    title=cl(g(t,'title'))
    if str(n) in AI:a=AI[str(n)]['a'];how['open']+=1
    elif n in AD0:a=AD0[n];how['hand']+=1
    else:
        sc=collections.Counter()
        for k,r in KW:
            if re.search(rf'\b(?:{r})',title,re.I):sc[k]+=5-0.01*len(sc)
        if n in CP:sc.update(CP[n])
        else:
            fl=re.findall(r'\]\((?:\.\./)+((?:src|server|scripts|mcp|infra|catalog|schema)/[^)#]+)',t);
            for f in fl:
                b=blk(f)
                if b:sc[b.split('/')[0]]+=.8 if not b.startswith(('srv','ops')) else .4
        if not sc:
            ds_=g(t,'description')
            for k,r in KW:
                c=len(re.findall(rf'\b(?:{r})',ds_,re.I));sc[k]+=c
        a=sc.most_common(1)[0][0] if sc and sc.most_common(1)[0][1]>0 else 'srv';how['derived' if sc else 'none']+=1
    dep=[int(x) for x in re.findall(r'DG-(\d+)',(re.search(r'^depends_on: (.*)$',t,re.M) or ['',''])[1])]
    r=sorted({int(x) for x in re.findall(r'Research/RS-(\d+)',t)}|{int(x) for x in re.findall(r'\bRS-(\d+)',t)})
    X[n]=dict(t=title,a=a,c=ds[0],f=fc,e=e,s=st,d=dep,r=r,x=(g(t,'description')[:170]))
T={}
for p in glob.glob(P+'Research/RS-*/topic.md'):
    n=int(re.search(r'RS-(\d+)',p)[1]);t=open(p).read();D=p[:-8];lg=open(D+'log.md').read();ds=sorted(re.findall(r'^## (\d{4}-\d\d-\d\d)',lg,re.M))
    docs=[[cl(g(open(f).read(),'title')),k] for k in('outputs','notes') for f in sorted(glob.glob(D+k+'/*.md')) if not f.endswith('index.md')]
    ref=set()
    for f in [p]+glob.glob(D+'outputs/*.md'):ref|=set(map(int,re.findall(r'DG-(\d+)',open(f).read())))
    T[n]=dict(t=cl(g(t,'title')),x=cl(g(t,'description')),s=g(t,'status'),c=ds[0] if ds else g(t,'timestamp')[:10],e=ds[-1] if ds else None,docs=docs,src=len([f for f in glob.glob(D+'sources/**',recursive=True) if '.' in f.split('/')[-1] and not f.endswith('index.md')]),ref=sorted(ref))
print(how,collections.Counter(x['a'] for x in X.values()))
for n in sorted(T):
    it=[i for i,x in X.items() if n in x['r']];t=T[n];print(n,t['t'][:70],'|',t['s'],t['c'],t['e'],'items',len(it),'ref only',len(set(t['ref'])-set(it)),'docs',len(t['docs']),t['src'],collections.Counter(X[i]['a'] for i in it).most_common(3))
print('no research',sum(not x['r'] for x in X.values()),'start range',min(x['c'] for x in X.values()))
json.dump(dict(X=X,T=T),open('all.json','w'),ensure_ascii=False)
import random;random.seed(3)
for n in random.sample([n for n in X if n not in AD0 and str(n) not in AI],45):print(n,X[n]['a'],X[n]['t'][:75])
