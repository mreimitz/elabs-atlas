import re,json,subprocess,os,posixpath,collections,glob
R='../../../../../../../'
sh=lambda *a:subprocess.run(a,cwd=R,capture_output=True,text=True,check=True).stdout
M='server/managed/';W='src/managed/'
# part: [(id,name,row 0 screen 1 rules 2 server,what it is,path regex or None = not built yet,open items)]
B={
'tab':[('page','Table page',0,'The sheet people see: rows, columns, views and the board.',W+'tables/',[]),
 ('forms','Forms and polls',0,'Collect rows from people through a simple form.',None,[590]),
 ('place','Tables in other content',0,'Show a live table inside a document, story or whiteboard.',None,[593]),
 ('calc','Formulas',1,'The language for calculated columns and its solver.','src/(spec/formula/|spec/table-formula|editor/formula/)|'+M+'formula',[]),
 ('cols','Columns and links',1,'What a column can hold, and how tables connect.','src/spec/table-|'+M+'(table-define|table-keys)',[]),
 ('books','Workbooks and templates',1,'Several tables kept together and started from a template.',None,[587]),
 ('rows','Rows and storage',2,'Where rows are saved, sorted, filtered and counted.',M+'(table-row|repositories/table|routes/table(-rows)?\\.)',[]),
 ('hist','History and recovery',2,'Every change can be seen and undone.',M+'(table-|routes/table-history)',[]),
 ('inout','Import, export, publish',2,'Excel in, files out, and approved versions of a table.',None,[588,591,592])],
'pro':[('page','Project page',0,'The page a project opens on.',W+'project/',[636]),
 ('plan','Plan view',0,'Releases, items and milestones in one view.',None,[641]),
 ('rev','Review view',0,'Accept or send back finished work.',None,[642]),
 ('side','Projects in the sidebar',0,'Your projects, one click away.',None,[638]),
 ('file','Project file',1,'What Atlas stores about a project.',M+'project-|'+M+'(routes|repositories)/project',[630]),
 ('tpl','Templates and plan rules',1,'What a new project starts with, and the rules its plan must follow.',M+'(starter-|template-)|'+M+'routes/template',[637,639,640]),
 ('copy','Folders, copies and pins',2,'Copy a whole folder and keep the approved version.',M+'(folder-|move-|public-copies|(routes|repositories)/(folder|copies|moves))|'+W+'(folder-|copy-|move-|.*folder-dialog)',[631,632]),
 ('io','Import and open export',2,'Bring a planning folder in, take everything out.',M+'(markdown-import|import-|file-import|operator-export|zip-|routes/(file|markdown)-import)|'+W+'(import-|file-import|markdown-import)',[633,634]),
 ('repo','Repository link',2,'Connects the project to its code.',None,[644])],
'dia':[('edit','Diagram editor',0,'Select, move, connect and edit on the canvas.','src/(interaction|editor|state|panes|workspace)/|'+W+'authoring/',[164]),
 ('cat','Parts catalog',0,'Ready-made parts to place in a diagram.','src/(catalog|explorer|galleries)/|catalog/|server/catalog|'+M+'(catalog-|.*official-catalog|component-|product-|curated)|'+W+'(product|component)',[29,63]),
 ('view','Published view',0,'The interactive page others open, and its exports.','src/(viewer|io|stats)/',[33,40]),
 ('draw','Layout and drawing',1,'Places the boxes and draws the lines.','src/(layout|nodes(?!/illustration)|edges|geography|ground|particles)/',[]),
 ('look','Looks',1,'The technical and the visual look of one diagram.','src/(visual|style|icons)/',[39]),
 ('lang','The written format',1,'Text is the source; every diagram is built from it.','src/spec/(dialect|compile|compose|flow-spec|override|pack-lay|semver|check)|schema/',[])],
'ill':[('live','Illustration editor',0,'Draw and change a figure.','src/illustration/(live|authoring)/',[]),
 ('use','In other content',0,'Figures inside documents, stories and diagrams.','src/illustration/(inline|runtime)/|src/nodes/illustration',[]),
 ('fig','Figure engine',1,'Shapes, text and motion of a figure.','src/illustration/',[]),
 ('srv','Building figures',2,'Checks and builds a figure on the server.',M+'(illustration-|svg-|diagram-render|diagram-picture)',[])],
'doc':[('edit','Document editor',0,'Write a page as it will look.','src/document-editor/|'+W+'(markdown-|section-|visual-editor|document-(formula|guidance|placeholders|highlight|footnotes))',[148]),
 ('read','Reading page',0,'How a finished document reads.',W+'document-(?!export|web)|src/documentation/',[]),
 ('place','Placed content',0,'Diagrams, charts and blocks shown in the page.',W+'(figures|blocks|block-|reference-picker|embed)',[]),
 ('web','Web and Word export',1,'Documents as files and web pages.',W+'document-(export|web)/',[]),
 ('srv','Documents on the server',2,'Sections, references and checks.',M+'(document-|block-|routes/(documents|blocks|references))',[])],
'sto':[('studio','Story studio',0,'Where stories are put together.','src/(story-studio|story-editor|story)/|'+W+'(story-|studio-)',[]),
 ('player','Player',0,'How people move through a story.','src/story-player/(?!present|print|slide|page|export)',[]),
 ('present','Presenting',0,'The presenter window and a phone as remote.','src/story-player/present/',[32,455]),
 ('print','Slides and print',1,'A story as slides, page or paper.','src/story-player/(print|slide|page|export)|'+W+'hosted-slide',[]),
 ('fmt','Story format',1,'Scenes, routes and stages as text.','src/spec/story-|src/spec/story',[]),
 ('srv','Stories on the server',2,'Resolves, checks and renders stories.',M+'(story-|routes/(story|stories))',[])],
'cha':[('forms','Chart forms',0,'Bars, lines, maps, trees and the rest.','src/chart/',[]),
 ('place','Charts in content',0,'Charts inside pages and stories.',W+'charts/',[]),
 ('fmt','Chart format',1,'What a chart says, as text.','src/spec/chart-',[]),
 ('srv','Charts on the server',2,'Checks, pictures and publishing.',M+'(chart-(?!conversion|formula)|owned-chart)',[]),
 ('old','Converting old charts',2,'Moves charts from the old format to the new one.',M+'chart-(conversion|formula)',[557])],
'whi':[('board','Board editor',0,'Sketch, write and arrange.','src/whiteboard(/editor|-study)/',[]),
 ('ink','Pen and tablet',0,'Drawing by hand.','src/whiteboard/ink/|src/spec/whiteboard-ink',[532]),
 ('tiles','Placed content',0,'Other Atlas content, live on the board.','src/whiteboard/tiles/',[]),
 ('fmt','Board format',1,'Notes, lines and steps as text.','src/spec/whiteboard-|src/whiteboard/',[]),
 ('srv','Combining and storage',2,'Joins two people’s changes and saves the board.',M+'(whiteboard-|routes/whiteboard)|'+W+'whiteboard-',[])],
'des':[('edit','Design editor',0,'Change colours, type and layouts and see the effect.','src/design/|'+W+'design-(edit|draft|block|prop)',[608]),
 ('over','Overview and health',0,'Where each design system is used and what is off.','src/settings/|'+M+'design-(impact|diagnostics|decisions)|'+W+'design-(count|notice)',[607,625]),
 ('start','Start and export',1,'Begin from a brand guide or a copy, and take it out again.',M+'design-(import|start|bundle|export|transfer|package|md)',[609,628,629]),
 ('apply','Where a design applies',1,'Which design a folder or page follows.',M+'(design-(default|resolution|fold|names)|folder-design|brand-|listing-designs)|'+W+'(design-|folder-design)',[610,611]),
 ('look','Colours, type and logos',1,'The values themselves.','src/(themes|spec/(theme|typeface|colour|artwork|design)|fonts|pack)|pack/|'+M+'theme|server/organization-pack',[]),
 ('srv','Design systems on the server',2,'Versions, roles and files.',M+'design-',[])],
'sea':[('home','Home',0,'What needs you and what changed.','src/home/|'+W+'home',[]),
 ('find','Search window',0,'One box to find anything.','src/shell/search-modal/',[]),
 ('nav','Sidebar and shell',0,'The frame around every page.','src/(shell|routes|chrome)/|'+W+'(nav|page|tabs|recent|menu|library)',[]),
 ('hsrv','Home on the server',2,'Collects what each person should see.',M+'(home-|routes/home)',[]),
 ('index','Search index',2,'Makes words findable quickly.',M+'(search-|.*search|natural)|src/spec/(search|markdown-search|natural)',[624])],
'tog':[('com','Comments',0,'Talk on the exact spot.','src/comments/|'+M+'(comment-|routes/comments)',[]),
 ('rev','Review and approval',0,'Propose, compare and approve.','src/reviews/|'+M+'(review-|proposal|reconcile|routes/proposals)|'+W+'(review|proposal|template-)',[]),
 ('share','Sharing',0,'Who may see or change something.',W+'(access-|share|people|person|public)|'+M+'(sharing|invitation|public-)',[]),
 ('hist','History',1,'Compare any two versions.','src/history/|'+M+'(history-|revision-|line-diff|routes/history)|'+W+'history',[]),
 ('live','Editing together',2,'See each other and edit at the same time.','src/presence/|'+W+'(editing/|change-stream|tab-change)|'+M+'(event-|lock-|three-way|routes/(events|locks))',[530]),
 ('off','Working offline',2,'Keep editing without a connection for longer.',None,[627]),
 ('note','Inbox and mail',2,'Tells people what needs them.',M+'(notification|mail|atlas-email|routes/inbox)|'+W+'inbox',[])],
'mcp':[('tools','Tools for assistants',2,'Everything an assistant can do in Atlas.',M+'(mcp(?!/(.*guide|skill))|routes/mcp)',[]),
 ('guide','Guides and skills',1,'Teaches an assistant how Atlas works.','mcp/|'+M+'mcp/(.*guide|skill)|server/authoring-guidance|'+W+'mcp-skills',[]),
 ('keys','Personal keys',0,'A person creates a key; the assistant acts as them.',M+'(api-keys|routes/api-keys)|'+W+'api-keys/',[635]),
 ('brief','Agent brief and actions',1,'What an agent must know before it works on a project.',None,[643])],
'srv':[('sign','Sign-in and setup',0,'Who you are, and the first start.',M+'(identity|sign-in|session|sso|setup|directory|dev-identity|routes/(auth|session))|'+W+'(sign-in|setup|session)',[]),
 ('admin','Administration',0,'Settings and numbers for the people who run Atlas.',W+'(admin|profile)/|'+M+'(admin|stats|profile|feedback|announcement|routes/(admin|stats|profile|feedback|ann))|src/feedback/',[]),
 ('api','Web API and permissions',1,'Every request is checked here first.',M+'(routes/|http|app\\.|policy|request|acting|precond|service-context|start|call-scope|content-|.*contract)|schema/managed-',[]),
 ('files','Files and pictures',2,'Uploads, images and rendering.',M+'(asset|media|byte|image|render|ooxml|convert)|services/|'+W+'(asset|media|upload|image)',[]),
 ('db','Database',2,'Everything Atlas stores.',M+'(repositories/|migrations/|postgres|store|schema|db-)|infra/azure/sql/',[]),
 ('del','Deletion and backup',2,'Trash, permanent deletion and getting things back.',M+'(deletion|trash|.*trash|restore|backup|daily|schedul|.*prune|archived|routes/deleted)|'+W+'trash',[125])],
'ops':[('test','Tests',0,'Proves that nothing broke.','test-kit/|scripts/(test-|gate|proof|run-|integration|walk|managed-)',[597]),
 ('build','Build and publish',1,'Turns the code into images people can install.','scripts/(release|build|publish)|services/|Dockerfile',[578]),
 ('ed','Company editions',1,'Atlas with an organisation’s own look and settings.','edition-template/|scripts/edition',[394,529]),
 ('dep','Deploy and upgrade',2,'Runs Atlas on a server and moves it to a new version.','infra/|deploy/|scripts/deploy',[404,531])]}
WHOLE={'tab':[595],'pro':[645],'des':[619],'srv':[62],'ops':[456]}
src=open('data.js').read();AI=json.loads(re.search(r'const AI=(.*?),AA=',src).group(1));AA=json.loads(re.search(r',AA=(.*?),AD=',src).group(1))
for k,l in AA.items():
    got=[x for b in B[k] for x in b[5]]+WHOLE.get(k,[]);assert sorted(got)==sorted(l),(k,set(got)^set(l))
RX=[(k+'/'+b[0],re.compile('(?:'+b[4]+')')) for k in ['tab','cha','whi','ill','sto','dia','des','doc','mcp','sea','tog','pro','ops','srv'] for b in B[k] if b[4]]
def blk(f):
    if re.search(r'(^|/)(tests?|spikes|fixtures|history-checks)/|\.test\.|\.css\.d',f) and not f.startswith('test-kit'):return None
    # most specific = longest match wins; ties by order
    best=None;n=0
    for k,r in RX:
        m=r.match(f)
        if m and m.end()>n:best,n=k,m.end()
    return best
files=[f for f in sh('git','ls-files').split('\n') if re.match(r'(src|server|mcp|pack|catalog|schema|infra|deploy|services|edition-template|test-kit|scripts)/',f)]
own={f:blk(f) for f in files};app=[f for f in files if re.match(r'(src|server)/',f) and not re.search('/fixtures/|\\.test\\.|/tests?/',f)]
cov=sum(1 for f in app if own[f]);print('app files',len(app),'placed',cov,round(cov/len(app)*100));print([f for f in app if not own[f]][:400] if os.environ.get('V') else '')
cnt=collections.Counter(own.values())
fs=set(files);E=collections.Counter()
for f in app:
    if not own[f] or not re.search(r'\.(ts|tsx|mjs|js)$',f) or f.endswith('.d.mts'):continue
    for s in re.findall(r'(?:from|import)\s*\(?\s*["\'](\.[^"\']+|@/[^"\']+)["\']',open(R+f).read()):
        p=posixpath.normpath(posixpath.join(posixpath.dirname(f),s)) if s[0]=='.' else 'src/'+s[2:]
        for x in(p,p+'.ts',p+'.tsx',p+'.mjs',p.replace('.js','.ts'),p.replace('.js','.tsx'),p+'/index.ts',p+'/index.tsx',p+'/index.mjs'):
            if x in fs:
                if own.get(x) and own[x]!=own[f]:E[(own[f],own[x])]+=1
                break
log=sh('git','log','0.1.0-rc.5..HEAD' if '0.1.0-rc.5' in sh('git','tag').split() else '--since=2026-12-08','--no-merges','--name-only','--date=short','--format=\x01%h\x02%ad\x02%s')
C=collections.defaultdict(list);PC=collections.Counter();tot=placed=named=0;T=collections.defaultdict(collections.Counter)
for c in log.split('\x01')[1:]:
    h,d,rest=c.split('\x02');s,*fl=rest.split('\n');tot+=1;dg=re.findall(r'DG-(\d+)',s);named+=bool(dg)
    bs=collections.Counter(b for b in map(blk,filter(None,fl)) if b)
    placed+=bool(bs)
    for q in {b.split('/')[0] for b in bs}:PC[q]+=1
    for b in bs:C[b].append((d,re.sub(r'^\w+(\([^)]*\))?!?:\s*','',s),int(dg[0]) if dg else 0,h))
    for n in set(dg):
        if n in AI:
            for b in bs:T[n][b]+=1
print('commits',tot,'placed',placed,'named',named)
OUT={}
for k,l in B.items():
    for b in l:
        i=k+'/'+b[0];c=C[i];days=[0]*15
        for d,*_ in c:
            q=int(d[8:])-8
            if d[:7]=='2026-12' and 0<=q<15:days[q]+=1
        out=sorted([(x,n) for (a,x),n in E.items() if a==i and n>1],key=lambda x:-x[1]);inn=sorted([(a,n) for (a,x),n in E.items() if x==i and n>1],key=lambda x:-x[1])
        seen=[];[seen.append(x) for x in c if x[1] not in [y[1] for y in seen]]
        OUT[i]=dict(n=b[1],r=b[2],t=b[3],i=b[5],f=cnt[i],new=b[4] is None,c=len(c),d=days,l=[list(x) for x in seen[:6]],u=[x[0] for x in out],o=[x[0] for x in inn][:6],g=len({x[2] for x in c}-{0}))
        assert OUT[i]['new'] or cnt[i],i
for n in AI:
    AI[n]['b']=next((k+'/'+b[0] for k,l in B.items() for b in l if int(n) in b[5]),None)
    AI[n]['c']=[x[0] for x in T[n].most_common(3)];AI[n]['cn']=sum(1 for c in log.split('\x01')[1:] if re.search(rf'DG-{n}\b',c.split('\x02')[2].split('\n')[0]))
    p=glob.glob(R+f'planning/Roadmap/DG-{n}-*/item.md')[0];t=open(p).read();m=re.search(r'^#+ Milestones.*?\n(.*?)(?=^#+ |\Z)',t,re.S|re.M)
    ms=re.findall(r'^- \[( |x)\] (.*)',m.group(1),re.M) if m else []
    cl=lambda s:re.sub(r'[`*]','',re.sub(r'\[([^\]]*)\]\([^)]*\)',r'\1',s))
    AI[n]['ml']=[] if n=='456' else [[int(a=='x'),(lambda s:s if len(s)<150 else s[:140].rsplit(' ',1)[0]+'…')(re.split(r' Proof: ',cl(s))[0])] for a,s in ms]
if os.environ.get('W'):
    q=collections.defaultdict(collections.Counter)
    for c in log.split('\x01')[1:]:
        for f in c.split('\n')[1:]:
            b=f and blk(f)
            if b in('dia/lang','sea/index','ops/dep','tab/rows','des/apply','srv/db','tab/hist'):q[b][f]+=1
    for b in q:print(b,q[b].most_common(6))
print({n:(AI[n]['cn'],AI[n]['b'],AI[n]['c']) for n in ('587','629','164','530','62')});0 and print({n:(AI[n]['b'],AI[n]['c']) for n in AI if AI[n]['c']})
for k in B:print(k,[(OUT[k+'/'+b[0]]['n'],OUT[k+'/'+b[0]]['f'],OUT[k+'/'+b[0]]['c'],[u.split('/')[1] for u in OUT[k+'/'+b[0]]['u'] if u.startswith(k+'/')]) for b in B[k]])
j=lambda x:json.dumps(x,ensure_ascii=False).replace('</','<\\/')
AD=re.search(r',AD=(.*);\s*$',src,re.S).group(1)
open('data2.js','w').write('const AI='+j(AI)+',AA='+j(AA)+',AD='+AD+',AB='+j(OUT)+',AW='+j(WHOLE)+',AF='+j(dict(tot=tot,placed=placed,named=named,cov=round(cov/len(app)*100),pc=dict(PC)))+';\n')
