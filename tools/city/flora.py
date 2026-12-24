"""Trees and shrubs: leaf-cluster cards on modelled trunks. uv addresses city/flora.webp"""
from kit import *
R={'a':(8,8,504,504),'b':(520,8,1016,504),'palm':(8,520,1016,764),'shrub':(4,772,252,1020),'bark':(264,776,504,1016),'pbark':(520,776,760,1016),'fl':(772,772,1020,1020)}
def uvr(n):x0,y0,x1,y1=R[n];return x0/1024,y0/1024,x1/1024,y1/1024
class T:
    def __init__(s,seed):s.P=[];s.N=[];s.U=[];s.C=[];s.A=[];s.I=[];s.n=0;s.r=np.random.default_rng(seed)
    def add(s,P,N,U,I,c=(1,1,1),ao=1.):
        P=np.asarray(P,float);k=len(P);s.P.append(P);N=np.asarray(N,float);s.N.append(N/np.linalg.norm(N,axis=1,keepdims=True));s.U.append(np.asarray(U,float));s.C.append(np.tile(c,(k,1)));s.A.append(np.broadcast_to(np.asarray(ao,float),(k,)).copy());s.I.append(np.asarray(I)+s.n);s.n+=k
    def limb(s,pts,rad,tex='bark',seg=6,ao=.75,c=(1,1,1)):
        u0,v0,u1,v1=uvr(tex);pts=np.asarray(pts,float);n=len(pts);P=[];N=[];U=[]
        for i in range(n):
            d=pts[min(n-1,i+1)]-pts[max(0,i-1)];d/=np.linalg.norm(d);u=np.cross(d,[0,0,1.] if abs(d[2])<.9 else [1.,0,0]);u/=np.linalg.norm(u);v=np.cross(d,u);t=np.linspace(0,2*np.pi,seg+1);q=np.cos(t)[:,None]*u+np.sin(t)[:,None]*v
            P.append(pts[i]+q*rad[i]);N.append(q);U.append(np.stack([u0+(u1-u0)*np.linspace(0,1,seg+1),np.full(seg+1,v0+(v1-v0)*(i%2 if n>3 else i/(n-1)))],1))
        W=seg+1;i=(np.arange(n-1)[:,None]*W+np.arange(seg)[None]).ravel();s.add(np.concatenate(P),np.concatenate(N),np.concatenate(U),np.concatenate([np.stack([i,i+1,i+W+1],1),np.stack([i,i+W+1,i+W],1)]),c,ao)
    def card(s,c,sz,tex,nrm,ctr,tint,ao,flat=None):
        r=s.r;u0,v0,u1,v1=uvr(tex);a=np.asarray(nrm,float);a/=np.linalg.norm(a);a=a+.95*(r.random(3)-.5);a/=np.linalg.norm(a);u=np.cross(a,[0,1.,.01]);u/=np.linalg.norm(u);v=np.cross(a,u);t=r.random()*6.28;x=u*math.cos(t)+v*math.sin(t);y=np.cross(a,x);h=sz/2
        P=np.array([c-x*h-y*h,c+x*h-y*h,c+x*h+y*h,c-x*h+y*h]);N=P-ctr;N=N/np.linalg.norm(N,axis=1,keepdims=True)+[0,.35,0]
        s.add(P,N,[[u0,v1],[u1,v1],[u1,v0],[u0,v0]],[[0,1,2],[0,2,3]],tint,ao)
    def fin(s):
        P,N,U,C,A,I=[np.concatenate(q) for q in(s.P,s.N,s.U,s.C,s.A,s.I)];c=np.clip(C/1.6,0,1)**(1/2.2)
        return dict(P=P.astype(np.float32),N=N.astype(np.float32),U=U.astype(np.float32),C=(np.concatenate([c,A[:,None]],1)*255+.5).clip(0,255).astype(np.uint8),X=np.zeros((len(P),4),np.uint8),I=I.astype(np.uint32))
def broad(lod,h=9.5,r=4.2,tex='a',seed=1,tint=(1.0,1.,.95),asp=.82,trunk=.30,lobes=6):
    """irregular crown built from several leaf lobes around a branching trunk"""
    t=T(seed);q=np.random.default_rng(seed*13);hc=h-r*asp;ctr=np.array([0,hc,0]);LB=[(np.array([0,hc+r*asp*.38,0]),r*.62)]
    for i in range(lobes):a=i*2*np.pi/lobes+q.random()*.7;d=.46+.16*q.random();LB.append((np.array([math.cos(a)*r*d,hc+r*asp*(q.random()*.75-.42),math.sin(a)*r*d]),r*(.40+.17*q.random())))
    t.limb([(0,-.3,0),(.12,h*.22,.05),(.02,h*.45,-.05)],[trunk,trunk*.72,trunk*.6],seg=[7,5,3][lod])
    if lod<2:
        for i,(c,_) in enumerate(LB[1:][:[6,3][lod]]):t.limb([(0,h*.34+i*.1,0),c*[.5,1,.5]-[0,r*.28,0],c],[trunk*.5,trunk*.3,.05],seg=4)
    n=[11,4,1][lod];r2=np.random.default_rng(seed+99)
    for k,(c,lr) in enumerate(LB):
        lv=.84+.30*q.random()
        for i in range(n):
            g=(i+.5)/n;y=1-1.55*g;a=i*2.39996+k;s_=math.sqrt(max(0,1-y*y));d=np.array([s_*math.cos(a),y,s_*math.sin(a)])
            if lod==2:d=(c-ctr)/r+[0,.45,0];d/=np.linalg.norm(d);p=c+d*lr*.25;sz=lr*2.5
            else:p=c+d*lr*(.72+.28*r2.random());sz=lr*([1.12,1.7][lod])*(.8+.4*r2.random())
            ao=np.clip(.40+.50*((p[1]-hc)/(r*asp)*.5+.5)+.12*r2.random(),.22,1);v=lv*(.88+.24*r2.random());t.card(p,sz,tex,d,ctr*.5+c*.5-[0,r*.35,0],(tint[0]*v,tint[1]*v,tint[2]*v),ao)
    return t.fin()
def palm(lod,h=9.,seed=1,L=4.3,tint=(1.25,1.22,1.05)):
    t=T(seed);q=t.r;b=(q.random()-.5)*1.1;pts=[(b*(f**2),h*f-.2,0.3*b*f**2) for f in np.linspace(0,1,[7,4,2][lod])];rad=[.34*(1-.30*f)+(.10 if f==0 else 0) for f in np.linspace(0,1,len(pts))];t.limb(pts,rad,'pbark',[8,6,4][lod],.86,(1.25,1.2,1.1));top=np.array(pts[-1])
    u0,v0,u1,v1=uvr('palm');n=[26,15,8][lod];sg=[5,3,2][lod];w=[1.55,1.9,2.6][lod]
    if lod==0:t.limb([top-[0,.7,0],top+[0,.35,0]],[.42,.16],'pbark',7,.6,(1.,.85,.5))
    for i in range(n):
        a=i*2.39996;f=i/(n-1);el=1.25-1.62*f**.9;LL=L*(.86+.24*q.random());d=np.array([math.cos(a),0,math.sin(a)]);sd=np.array([-math.sin(a),0,math.cos(a)]);p=top+[0,.1,0];an=el;P=[];N=[];U=[]
        for k in range(sg+1):
            g=k/sg;up=np.array([0,1.,0])*math.cos(an)-d*math.sin(an);wd=w/2*(1 if k<sg else .55);dr=.20*w
            for s_ in(-1,1) if lod==2 else(-1,0,1):P.append(p+sd*s_*wd-up*abs(s_)*dr);N.append(up*.75+sd*s_*.35+[0,.55,0]);U.append([u0+(u1-u0)*g,(v0+v1)/2+(v1-v0)/2*s_])
            stp=LL/sg;p=p+(d*math.cos(an)+np.array([0,1.,0])*math.sin(an))*stp;an-=1.55/sg*(1+.35*g)
        W=2 if lod==2 else 3;I=[]
        for k in range(sg):
            for j in range(W-1):o=k*W+j;I+=[[o,o+W,o+W+1],[o,o+W+1,o+1]]
        v=.78+.34*q.random()-.18*f;t.add(P,N,U,I,(tint[0]*v,tint[1]*v,tint[2]*v*(.95 if f<.8 else .7)),np.clip(1.-.45*f,.4,1))
    return t.fin()
def shrub(lod,r=1.1,tex='shrub',seed=1,tint=(1.1,1.08,1.)):
    t=T(seed);n=[9,5,3][lod];ctr=np.array([0,.45*r,0])
    for i in range(n):a=i*2.4;y=.15+.8*(i+.5)/n;d=np.array([math.cos(a)*math.sqrt(1-y*y*.8),y,math.sin(a)*math.sqrt(1-y*y*.8)]);t.card(ctr+d*[r*.5,r*.5,r*.5],r*[1.35,1.6,1.9][lod],tex,d,ctr-[0,r,0],tint,.55+.45*y)
    return t.fin()
def hedge(lod,L=6.,h=1.1,w=1.1,tex='b',seed=3):
    t=T(seed);n=[11,6,3][lod]
    for i in range(n):x=-L/2+(i+.5)*L/n;s_=(i%2)*2-1;d=np.array([.15*(t.r.random()-.5),.8,.6*s_]);t.card(np.array([x,h*.58,.18*s_*w]),[1.6,2.1,3.][lod],tex,d,np.array([x,-1.,0]),(.95,1.,.9),.8)
    return t.fin()
SET={'tree_a':lambda l:broad(l,9.5,4.2,'a',1),'tree_b':lambda l:broad(l,7.5,3.6,'b',2,(1.05,1.03,1.),.72),'tree_c':lambda l:broad(l,12.5,4.8,'a',5,(.86,.92,.85),1.02,.36),'tree_d':lambda l:broad(l,6.2,2.7,'b',7,(1.12,1.12,1.05),.9,.2),
 'palm_a':lambda l:palm(l,9.6,1,5.0),'palm_b':lambda l:palm(l,7.2,4,4.5),'shrub_a':lambda l:shrub(l),'shrub_b':lambda l:shrub(l,.85,'fl',4),'hedge':hedge}
if __name__=='__main__':
    import sys,json;out=sys.argv[1];nodes={};mp=f'{out}/meta.json';meta=json.load(open(mp))
    for n,f in SET.items():
        for l in(0,1,2):
            g=f(l);nodes[f'{n}@{l}']=g
            if l==0:P=g['P'];meta[n]=dict(pack='flora',w=round(float(np.abs(P[:,0]).max()*2),1),d=round(float(np.abs(P[:,2]).max()*2),1),h=round(float(P[:,1].max()),1),r=round(float(np.hypot(P[:,0],P[:,2]).max()),1),tris=[0,0,0])
            meta[n]['tris'][l]=len(g['I'])
        print(n,meta[n])
    write_glb(f'{out}/flora.glb',nodes);json.dump(meta,open(mp,'w'))
