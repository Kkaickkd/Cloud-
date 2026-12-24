"""python build_models.py <rawOut> [name ...]  — writes raw GLBs + meta.json"""
import sys,os,json,time
from multiprocessing import Pool
from buildings import *
out=sys.argv[1];os.makedirs(out,exist_ok=True)
def one(job):
    name,fn,t,l=job;m=M(l,seed=hash(name)%1000 if False else sum(map(ord,name)));fn(m,t);g=finish(m,rays=[64,40,28][l],R=20)
    if l<2:pass
    return name,t,l,g
def jobs_for(sets):
    J=[]
    for f,items in sets.items():
        for name,fn,ts in items:
            for t in ts:
                for l in(0,1,2):J.append((name,fn,t,l))
    return J
if __name__=='__main__':
    only=set(sys.argv[2:]);packs={}
    for n,f in GAME.items():
        for t in(1,2,3):packs[f'b_{n}{t}']=[(n,f,(t,))]   # one file per upgrade tier: a client downloads only what it shows
    fl=list(FILL.items());packs['fill_city']=[(n,f,(1,)) for n,f in fl if n.startswith(('of_','res_','ap_','mid_'))]
    packs['fill_misc']=[(n,f,(1,)) for n,f in fl if not n.startswith(('of_','res_','ap_','mid_'))]
    packs['civic']=[(n,f,(1,)) for n,f in CIVIC.items()]
    if only:packs={k:v for k,v in packs.items() if k in only}
    mp=os.path.join(out,'meta.json');meta=json.load(open(mp)) if os.path.exists(mp) else {}
    t0=time.time();import functools
    G={**GAME,**FILL,**CIVIC}
    global run
    J=[(p,n,t,l) for p,it in packs.items() for n,f,ts in it for t in ts for l in(0,1,2)]
    def nothing():pass
    from runjob import run
    with Pool(2) as pool:R=pool.map(run,J,chunksize=1)
    byp={}
    for (p,n,t,l),g in zip(J,R):
        key=f'{n}{t}' if n in GAME else n;mk=g.pop('marks');byp.setdefault(p,{})[f'{key}@{l}']=g
        if l==0:
            P=g['P'];mn,mx=P.min(0),P.max(0);meta[key]=dict(pack=p,w=round(float(max(abs(mn[0]),abs(mx[0]))*2),1),d=round(float(max(abs(mn[2]),abs(mx[2]))*2),1),h=round(float(mx[1]),1),r=round(float(np.hypot(P[:,0],P[:,2]).max()),1),marks=mk)
        meta[key].setdefault('tris',[0,0,0])[l]=len(g['I'])
    for p,nodes in byp.items():write_glb(f'{out}/{p}.glb',nodes)
    json.dump(meta,open(mp,'w'))
    for k in meta:
        if meta[k]['pack'] in packs:print(k,meta[k]['w'],meta[k]['d'],meta[k]['h'],meta[k]['tris'])
    print('time',round(time.time()-t0,1))
