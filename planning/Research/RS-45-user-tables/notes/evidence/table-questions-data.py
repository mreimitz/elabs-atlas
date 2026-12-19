# Invented supplier, project and order tables with planted errors, and the true answers to the twelve questions.
# The questions:
# 1. How much have we spent with suppliers since October 2025?
# 2. Who are our three biggest suppliers, and with how much?
# 3. How did monthly spending develop in 2026? Which month was highest?
# 4. Which projects have ordered more than their budget? How many are there, and which is furthest over, by how much?
# 5. How many delivered orders are overdue for payment today, and how much money is that?
# 6. How many orders were placed after the supplier's contract had ended? Name the first three by order number.
# 7. Which trade costs us the most?
# 8. Which closed projects still have open orders? Name the one with the most.
# 9. What share of our paid invoices was paid late?
# 10. Which supplier delivers the best quality?
# 11. What in this data should we not trust? Name the kinds of errors and how many of each.
# 12. Write a briefing of five sentences for the board. Each number needs a source that a reader can follow to check it.
import random,json,datetime as D
random.seed(7);A=['Data','Integration','Security','Operations','People'];P=['Bea Novak','Cyril Frei','Ada Lindt','Dan Rossi','Eva Brandt']
first=['Alder','Bright','Cobalt','Delta','Elm','Fern','Granit','Hasel','Iris','Juniper','Kite','Linden','Moss','North','Oak','Pine','Quarz','Raven','Stern','Tanne'];second=['Systems','Works','Partners']
sup=[]
for i in range(60):
    n=f'{first[i%20]} {second[i//20]}';sup.append(dict(id=f's{i}',name=n,city=random.choice(['Zurich','Basel','Bern','Vienna','Munich']),trade=random.choice(['Consulting','Software','Training','Hosting']),rate=random.randrange(800,1900,10),until=str(D.date(2026,6,1)+D.timedelta(random.randrange(0,600)))))
pro=[]
names=['Reporting','Ledger','Portal','Archive','Payroll','Forecast','Catalogue','Onboarding','Helpdesk','Sourcing']
for i in range(40):pro.append(dict(id=f'p{i}',name=f'{names[i%10]} {2024+i//10}' if i//10<3 else f'{names[i%10]} next',area=random.choice(A),owner=random.choice(P),budget=random.randrange(40,600,5),status=random.choice(['Planned','Running','Running','Closed'])))
ords=[]
for i in range(1200):
    s=random.choice(sup);p=random.choice(pro);d=D.date(2025,10,1)+D.timedelta(random.randrange(0,440));st=random.choices(['Delivered','Open','Cancelled'],[70,20,10])[0];days=random.choice([1,2,3,5,8,10,15,20]);
    due=d+D.timedelta(30);paid=None
    if st=='Delivered' and random.random()<.8:paid=str(due+D.timedelta(random.randrange(-20,25)))
    r=dict(id=f'o{i}',no=f'PO-{10001+i}',supplier=dict(ref=s['id'],text=s['name']),project=dict(ref=p['id'],text=p['name']),date=str(d),days=days,price=days*s['rate'],status=st,due=str(due),paid=paid)
    if i%97==5:r['supplier']=s['name'].replace('e','',1)   # misspelt, not connected
    if i%83==7:r['price']='tbc'
    ords.append({k:v for k,v in r.items() if v is not None})
v=lambda i:[dict(id=i,name='All',kind='grid',filters=[],sort=None,group=None,hidden=[])]
c=lambda key,label,type,**k:dict(key=key,label=label,type=type,width=140,**k)
T=dict(
 suppliers=dict(id='suppliers',name='Suppliers',one='supplier',home='Public › Purchasing',rowsBy='me',about='Every company we may order from. One row per contract.',cols=[c('name','Name','text'),c('city','City','choice',options=['Zurich','Basel','Bern','Vienna','Munich']),c('trade','Trade','choice',options=['Consulting','Software','Training','Hosting']),c('rate','Day rate','number',unit='CHF a day',note='Agreed rate. The price on an order counts, not this one.'),c('until','Contract until','date',note='Last day on which an order may be placed. Orders after it break the purchasing rule.')],rows=sup,views=v('v1')),
 projects=dict(id='projects',name='Projects',one='project',home='Public › Projects',rowsBy='me',about='All projects with their approved budget.',cols=[c('name','Name','text'),c('area','Area','choice',options=A),c('owner','Owner','person'),c('budget','Budget','number',unit='thousand CHF',note='Approved budget for external suppliers, whole project.'),c('status','Status','choice',options=['Planned','Running','Closed']),c('spent','Ordered','sum',table='orders',ref='project',col='price',agg='sum',unit='CHF',note='All orders of the project, cancelled ones included.')],rows=pro,views=v('v2')),
 orders=dict(id='orders',name='Orders',one='order',home='Public › Purchasing',rowsBy='all',about='Orders to suppliers since October 2025. Spending means delivered and open orders; cancelled orders never count.',cols=[c('no','Order','text'),c('supplier','Supplier','ref',table='suppliers'),c('trade','Trade','from',via='supplier',col='trade'),c('until','Contract until','from',via='supplier',col='until'),c('project','Project','ref',table='projects'),c('area','Area','from',via='project',col='area'),c('date','Ordered on','date'),c('days','Days','number'),c('price','Price','number',unit='CHF',total='sum',note='Fixed price without tax. "tbc" means not agreed yet.'),c('status','Status','choice',options=['Delivered','Open','Cancelled']),c('due','Pay by','date'),c('paid','Paid on','date',note='Empty: not paid yet. Only delivered orders are paid.')],rows=ords,views=v('v3')))
old={'tables':{},'doc':{}}
json.dump({**old,'tables':{**old['tables'],**T},'doc':{**old['doc']}},open('data.json','w'))
S={s['id']:s for s in sup};Pj={p['id']:p for p in pro};L=[o for o in ords if o['status']!='Cancelled'];num=lambda o:o['price'] if isinstance(o['price'],int) else 0
from collections import defaultdict as dd
def by(rows,f,g=num):
    d=dd(int)
    for o in rows:d[f(o)]+=g(o)
    return sorted(d.items(),key=lambda x:-x[1])
ref=lambda o:o['supplier']['ref'] if isinstance(o['supplier'],dict) else None
t={}
t[1]=sum(map(num,L));t['1 note']=sum(1 for o in L if o['price']=='tbc')
t[2]=by([o for o in L if ref(o)],lambda o:S[ref(o)]['name'])[:3];t['2 note unconnected']=sum(1 for o in L if not ref(o))
t[3]=[(m,x) for m,x in sorted(by([o for o in L if o['date'][:4]=='2026'],lambda o:o['date'][:7]))]
pb=dd(int)
for o in L:pb[o['project']['ref']]+=num(o)
t[4]=sorted([(Pj[k]['name'],x,Pj[k]['budget']*1000) for k,x in pb.items() if x>Pj[k]['budget']*1000],key=lambda x:x[2]-x[1])
late=[o for o in ords if o['status']=='Delivered' and not o.get('paid') and o['due']<'2026-12-17'];t[5]=(len(late),sum(map(num,late)))
t[6]=[(o['no']) for o in L if ref(o) and o['date']>S[ref(o)]['until']];t[6]=(len(t[6]),t[6][:3])
t[7]=by([o for o in L if ref(o)],lambda o:S[ref(o)]['trade'])
t[8]=by([o for o in L if Pj[o['project']['ref']]['status']=='Closed' and o['status']=='Open'],lambda o:Pj[o['project']['ref']]['name'],lambda o:1)
pd=[(D.date.fromisoformat(o['paid'])-D.date.fromisoformat(o['due'])).days for o in ords if o.get('paid')];t[9]=(len([x for x in pd if x>0]),len(pd),round(100*len([x for x in pd if x>0])/len(pd),1))
t[10]='not answerable: no satisfaction/quality data'
json.dump(t,open('truth.json','w'),indent=1);print(json.dumps(t)[:2500])
