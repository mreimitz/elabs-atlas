import re,glob,json
R='../../../../../../../planning/Roadmap/'
N={29:'Drag parts from the catalog',33:'Live status on diagrams',39:'Vendor looks',40:'Editable PowerPoint export',63:'Shared drawing library',164:'Full diagram toolbar',
148:'Write documents as they look',32:'Presenter window, second version',455:'Phone remote and follower',557:'Convert old charts',532:'Test drawing on a real tablet',
587:'Workbooks and templates',588:'Publish tables',590:'Forms and polls',591:'Download tables',592:'Excel import',593:'Tables in other content',595:'Tables launch check',
630:'Project file, version two',631:'Copy a whole folder',632:'Keep the approved version',633:'Take everything out',634:'Import a planning folder',636:'Project page and Home',637:'Research and Empty',638:'Your projects in the sidebar',639:'Template updates',640:'Plan rules, Software delivery',641:'Plan view and item page',642:'Review view',644:'Repository link',645:'Projects launch check',
607:'Usage, health and export',608:'Live design editor',609:'Start from a brand guide',610:'On brand by default',611:'Design systems in folders',619:'Refresh design tests',625:'Faster design overview',628:'More export formats',629:'Remember the copy source',
635:'Agents named on keys',643:'Agent brief and actions',624:'Search under 20 ms',530:'Edit together live',627:'Long offline editing',62:'Load and speed budgets',125:'Permanent deletion',
394:'First edition on a release',404:'Vercel test',456:'Live acceptance',529:'Edition test kit',531:'Upgrade across releases',578:'Import service in releases',597:'Faster test runs'}
A=dict(dia=[29,33,39,40,63,164],ill=[],doc=[148],sto=[32,455],cha=[557],whi=[532],tab=[587,588,590,591,592,593,595],pro=[630,631,632,633,634,636,637,638,639,640,641,642,644,645],des=[607,608,609,610,611,619,625,628,629],mcp=[635,643],sea=[624],tog=[530,627],srv=[62,125],ops=[394,404,456,529,531,578,597])
D=dict(dia=[225,577],ill=[305,473,475,476],doc=[626],sto=[291,293,294,295,612,613,620,622],cha=[561,563,564,565,566],whi=[536,538,539,540,541,542,543,544,567],tab=[583,584,585,586,589,594,596,602,615],pro=[],des=[324,326,547,548,549,550,551,552,569,570,573,581,598,599,600,603,604,605,606,618,623],mcp=[227,343],sea=[491,503,527,601,614,616],tog=[150,229],srv=[339,400,572,582,617,621],ops=[])
num=lambda p:int(re.search(r'DG-(\d+)',p).group(1))
O={num(p):open(p).read() for p in glob.glob(R+'DG-*/item.md')};C={num(p):open(p).read() for p in glob.glob(R+'completed/DG-*/item.md')}
b='./'
new=({586,589}|set(map(num,open(b+'new.txt').read().split())))-set(map(num,open(b+'old.txt').read().split()))
allo=[x for v in A.values() for x in v];alld=[x for v in D.values() for x in v]
assert sorted(allo)==sorted(O)==sorted(N),(set(O)^set(allo));assert sorted(alld)==sorted(new),(set(alld)^new);assert len(C)==570
g=lambda t,k:json.loads(re.search(rf'^{k}: (.*)$',t,re.M).group(1))
I={}
for n,t in O.items():
    m=re.search(r'^#+ Milestones.*?\n(.*?)(?=^#+ |\Z)',t,re.S|re.M);ms=re.findall(r'^- \[( |x)\]',m.group(1),re.M) if m else []
    dep=[int(x) for x in re.findall(r'DG-(\d+)',(re.search(r'^depends_on: (.*)$',t,re.M) or ['',''])[1])]
    d=re.split(r'(?<=[.;:]) ',g(t,'description'));s=d[0]
    if len(s)<45 and len(d)>1:s+=' '+d[1]
    I[n]=dict(n=N[n],s=g(t,'status')[0],d=[x for x in dep if x in O],m=[ms.count('x'),len(ms)],t=re.sub(r'[;:]$','.',s) if len(s)<230 else s[:220].rsplit(' ',1)[0]+'…',a=next(k for k,v in A.items() if n in v))
def up(n,seen):
    for d in I[n]['d']:
        if d not in seen:seen.add(d);up(d,seen)
    return seen
hold={n:sum(n in up(x,set()) for x in I) for n in I}
for n in I:I[n]['h']=hold[n]
print(sorted(hold.items(),key=lambda x:-x[1])[:8]);print('tables needs',len(up(595,set()))+1,'projects needs',len(up(645,set()))+1,sorted(up(645,set())));print('ready',sum(1 for i in I.values() if i['s']=='p' and not i['d']),'active',sum(i['s']=='a' for i in I.values()))
title={n:g(C[n],'title') for n in alld}
open('data.js','w').write('const AI='+json.dumps(I,ensure_ascii=False)+',AA='+json.dumps(A)+',AD='+json.dumps({k:[title[n] for n in v] for k,v in D.items()},ensure_ascii=False).replace('</','<\\/')+';\n')
