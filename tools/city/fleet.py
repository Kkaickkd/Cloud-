"""Vehicles, aircraft, ships and street furniture. Nose / heading = +x."""
from parts import *
NAVY=Mt('paint',hexc('#8b979f'),rough=1.35,metal=.12);NAVD=Mt('paint',hexc('#59646b'),rough=1.4,metal=.12);HULLR=Mt('paint',hexc('#7a2f27'),rough=1.4);DECK=Mt('concrete',hexc('#6b7378'));
def loft(m,secs,mt,seg=None,cap=True):
    """super-ellipse loft along x: (x, cy, cz, ry, rz, power)"""
    n=seg or {0:18,1:10,2:6}[m.lod];t=np.linspace(0,2*np.pi,n+1);R=[]
    for x,cy,cz,ry,rz,p in secs:
        c,s=np.cos(t),np.sin(t);R.append(np.stack([np.full(n+1,x),cy+ry*np.sign(s)*np.abs(s)**p,cz+rz*np.sign(c)*np.abs(c)**p],1))
    R=np.array(R);k=len(secs);dx=np.gradient(R,axis=0);dt=np.gradient(R,axis=1);dt[:,0]=dt[:,-1]=(R[:,1]-R[:,-2])/2;N=np.cross(dt,dx);L=np.linalg.norm(N,axis=2,keepdims=True);N=np.where(L>1e-9,N/np.maximum(L,1e-9),[1,0,0]);ctr=np.array([[s[0],s[1],s[2]] for s in secs])[:,None]
    f=((R-ctr)*N).sum(2,keepdims=True);sg=np.sign(np.median(f[1:-1]) if k>2 else np.median(f)) or 1;N=N*sg
    U=np.stack([R[...,0]/mt.scale,np.repeat(t[None],k,0)*1.2/mt.scale*2],2);W=n+1;i=(np.arange(k-1)[:,None]*W+np.arange(n)[None]).ravel();A=np.stack([i,i+1,i+W+1],1);B=np.stack([i,i+W+1,i+W],1);I=np.concatenate([A,B])
    P=R.reshape(-1,3);g=np.cross(P[I[:,1]]-P[I[:,0]],P[I[:,2]]-P[I[:,0]])
    if (g*N.reshape(-1,3)[I[:,0]]).sum()<0:I=I[:,::-1]
    m._add(P,N.reshape(-1,3),U.reshape(-1,2),I,mt)
def fin(m,pts,th,mt):
    """thin plate from 4 points, normal offset th"""
    p=np.asarray(pts,float);n=np.cross(p[1]-p[0],p[3]-p[0]);n/=np.linalg.norm(n);a=p+n*th/2;b=p-n*th/2;m.quad(*a,mt,sub=1e9);m.quad(*b[::-1],mt,sub=1e9)
    for i in range(4):j=(i+1)%4;m.quad(b[i],b[j],a[j],a[i],mt,sub=1e9)
def wheel(m,x,z,r=.5,w=.35):m.tube([(x,r,z-w/2),(x,r,z+w/2)],r,BLACK,seg=12 if m.lod==0 else 6);m.lathe(0,0,0,[(.01,0)]*2,DGREY,3) if False else None
def heli_body(m):
    b=Mt('paint',hexc('#4c5546'),rough=1.35,metal=.12);k=Mt('paint',hexc('#2d332c'),rough=1.4,metal=.1)
    loft(m,[(4.9,1.35,0,.05,.05,1),(4.6,1.4,0,.45,.5,.85),(3.8,1.55,0,.85,.95,.75),(2.6,1.75,0,1.12,1.15,.62),(.6,1.8,0,1.2,1.2,.55),(-1.9,1.85,0,1.15,1.15,.58),(-3.2,2.15,0,.8,.8,.7),(-4.6,2.45,0,.46,.42,.85),(-7.6,2.75,0,.27,.24,.95),(-8.6,2.85,0,.2,.16,1)],b)
    loft(m,[(3.98,2.0,0,.4,.72,.8),(3.2,2.35,0,.62,1.0,.7),(2.3,2.5,0,.56,1.05,.62),(1.9,2.55,0,.3,.9,.7)],Mt('glassdark',(.7,.9,1.0)))
    loft(m,[(2.0,2.9,0,.1,.3,.8),(1.3,3.1,0,.5,.85,.65),(-1.0,3.15,0,.52,.9,.6),(-2.4,2.95,0,.3,.55,.7),(-2.9,2.8,0,.08,.2,.8)],k)
    for s in(-1,1):loft(m,[(1.2,3.05,s*.72,.32,.32,.9),(-1.4,3.05,s*.78,.34,.34,.9),(-1.9,3.05,s*.8,.24,.24,1)],DGREY,seg=8 if m.lod==0 else 5);m.box(.2,1.05,s*1.19,1.9,1.5,.06,k)
    fin(m,[(-7.6,2.7,0),(-8.9,2.9,0),(-9.7,5.1,0),(-8.9,5.1,0)],.22,b);fin(m,[(-7.9,2.55,-1.9),(-7.9,2.55,1.9),(-8.9,2.55,1.7),(-8.9,2.55,-1.7)],.12,b)
    if m.lod<2:
        for s in(-1,1):
            wheel(m,2.0,s*1.35,.36,.26);m.bar((2.0,.4,s*1.3),(1.4,1.2,s*1.0),.16,DGREY);fin(m,[(.9,1.5,s*1.2),(-.5,1.5,s*1.2),(-.4,1.35,s*2.6),(.5,1.35,s*2.6)],.14,b);m.tube([(1.1,1.05,s*2.3),(-.9,1.05,s*2.3)],.2,OLIVE,seg=7)
        wheel(m,-7.3,0,.26,.2);m.bar((-7.3,.3,0),(-7.1,2.6,0),.14,DGREY);m.cyl(0,3.5,0,.22,.65,DGREY,seg=8)
def rotor(m,r=8.1,n=4):
    b=Mt('paint',(.05,.05,.052),rough=1.3)
    for i in range(n):a=i*2*np.pi/n;m.push(0,0,0,a);m.quad((.3,.02,.26),(r,.0,.26),(r,.0,-.26),(.3,.02,-.26),b,sub=1e9);m.quad((.3,.0,-.26),(r,-.02,-.26),(r,-.02,.26),(.3,.0,.26),b,sub=1e9);m.pop()
    if m.lod<2:m.cyl(0,-.12,0,.45,.26,DGREY,seg=8)
def hull(m,L,B,D,mt,deck,wl=-1.2,sheer=1.6,stern=.8,red=HULLR):
    n={0:22,1:12,2:6}[m.lod];x=np.linspace(-L/2,L/2,n+1);f=(x+L/2)/L
    b=B/2*np.where(f<.62,stern+(1-stern)*np.minimum(1,f/.25)**.7,np.maximum(.015,1-((f-.62)/.38)**2.1));w=B/2*np.where(f<.55,stern*.92+(1-stern*.92)*np.minimum(1,f/.3)**.7,np.maximum(.01,1-np.minimum(1,(f-.55)/.40)**1.7))*.93;top=D+sheer*np.maximum(0,(f-.55)/.45)**2;xb=x+np.where(f>.6,(f-.6)*L*.03,0)
    for i in range(n):
        for s in(1,-1):
            for (y0,y1,q0,q1,x0,x1,t) in((wl-1.2,0.5,w*.86,w,x,x,red),(.5,None,w,b,x,xb,mt)):
                ya=np.full(n+1,y0);yb=top if y1 is None else np.full(n+1,y1);A=(x0[i],ya[i],s*q0[i]);Bp=(x0[i+1],ya[i+1],s*q0[i+1]);C=(x1[i+1],yb[i+1],s*q1[i+1]);Dp=(x1[i],yb[i],s*q1[i]);m.quad(*((A,Bp,C,Dp) if s>0 else (Bp,A,Dp,C)),t,sub=1e9)
        m.quad((xb[i],top[i]-.05,b[i]),(xb[i+1],top[i+1]-.05,b[i+1]),(xb[i+1],top[i+1]-.05,-b[i+1]),(xb[i],top[i]-.05,-b[i]),deck,sub=1e9)
    m.quad((x[0],wl-1.2,-w[0]*.86),(x[0],wl-1.2,w[0]*.86),(xb[0],D,b[0]),(xb[0],D,-b[0]),mt)
def tbox(m,x,y,w,h,d,mt,tx=.12,tz=.12,top=None,x2=None):
    """tapered stealth block"""
    a=w/2;c=d/2;p=[(x-a,y,c),(x+a,y,c),(x+a,y,-c),(x-a,y,-c)];q=[(x-a+h*tx*.5,y+h,c-h*tz),(x+a-h*tx*2,y+h,c-h*tz),(x+a-h*tx*2,y+h,-c+h*tz),(x-a+h*tx*.5,y+h,-c+h*tz)]
    m.quad(p[0],p[1],q[1],q[0],mt);m.quad(p[1],p[2],q[2],q[1],mt);m.quad(p[2],p[3],q[3],q[2],mt);m.quad(p[3],p[0],q[0],q[3],mt);m.quad(q[0],q[1],q[2],q[3],top or mt)
def frigate(m):
    n=NAVY;hull(m,118,15,5.2,n,DECK,sheer=3.4);tbox(m,10,5.1,30,5.4,13.2,n);tbox(m,14,10.4,18,4.6,11,n);tbox(m,16,14.9,10,3,8.6,n);tbox(m,-24,5.1,24,6.2,12.6,n)
    if m.lod<2:
        for sg in(1,-1):m.box(16,15.9,sg*4.1,8,1.1,.2,GLASS)
        m.box(20.3,15.9,0,.3,1.1,7.4,GLASS)
    tbox(m,8,17.8,6,8,5.4,n,.05,.12);lattice_mast(m,8,0,2.2,9,25.6,NAVD,.4);m.sphere(-4,13.5,0,1.9,WPAINT);m.sphere(17,20,0,1.6,WPAINT);tbox(m,-12,5.1,9,9,7,NAVD,.06,.06);m.box(-12,14,0,5,.7,4,BLACK)
    m.cyl(38,6.1,0,2.1,1.1,n);tbox(m,38,7.0,4.4,2.6,3.2,n,.2,.1);m.bar((39.5,8.4,0),(46,9.4,0),.32,NAVD);m.box(29,5.8,0,7,.7,6,NAVD)
    if m.lod==0:
        for i in range(4):
            for j in range(2):m.box(26.6+i*1.6,6.5,-1.5+j*3,1.1,.12,2.2,DGREY)
    m.rect(-47,0,20,12,5.3,ASPH.t(1.2,1.25,1.25));helimark(m,-47,0,5,5.32)
    for s in(-1,1):m.bar((2,11,s*4.6),(-4,12.6,s*5.6),1.1,NAVD);m.cyl(-26,11.2,s*3.6,.8,1.4,WPAINT,seg=8)
from buildings import helimark
def cargo_ship(m):
    h=Mt('paint',hexc('#23415a'),rough=1.4);hull(m,150,23,8,h,Mt('paint',hexc('#7b3a30'),rough=1.6),sheer=3.,stern=.86);w=WPAINT;m.box(-56,8,0,14,15,19,w,top=ROOFL);m.box(-55,23,0,10,3,24,w,top=ROOFL);m.box(-61,23,0,5,9,6,Mt('paint',hexc('#c46a2b')))
    if m.lod<2:
        m.box(-49.9,24,0,.25,1.3,22,GLASS)
        for f in range(4):m.box(-48.9,10+f*3.2,0,.2,1.2,15,GLASS)
    stack(m,10,0,7,7,4,seed=4,y=8.2);lattice_mast(m,66,0,1.8,12,10.5,WPAINT)
def patrol(m):
    hull(m,34,7,2.6,NAVY,DECK,sheer=1.5);tbox(m,1,2.5,13,2.6,5.4,NAVY);tbox(m,3,5,7,2.2,4.6,NAVY);lattice_mast(m,0,0,1.,6,7.1,WPAINT);m.cyl(11,2.9,0,.7,.9,NAVY);m.bar((11.3,3.6,0),(14,4,0),.18,NAVD)
    if m.lod<2:
        m.box(5.9,5.8,0,.3,.9,3.6,GLASS)
        for sg in(1,-1):m.box(3,5.8,sg*2.1,5,.9,.15,GLASS)
def imp(n):return lambda m:m.mesh(n)
def light_pole(m,h=9.5,double=False):
    c=Mt('metal',(.62,.65,.68),rough=.9,metal=.5);m.cyl(0,0,0,.24,.5,CONC,seg=8);m.cyl(0,.4,0,.13,h-.4,c,r2=.075,seg=7 if m.lod==0 else 4)
    for s in((1,-1) if double else(1,)):
        m.bar((0,h-.1,0),(0,h+.35,s*2.2),.1,c);m.box(0,h+.26,s*2.5,.42,.14,1.0,c)
        if m.lod==0:m.quad((-.17,h+.25,s*2.1),(.17,h+.25,s*2.1),(.17,h+.25,s*2.9),(-.17,h+.25,s*2.9),Mt('plaster',(1.6,1.5,1.2)))
def tlight(m):
    c=DGREY;m.cyl(0,0,0,.12,5.8,c,seg=6);m.bar((0,5.7,0),(0,6.1,4.6),.12,c)
    for z,y in((0.0,4.3),(4.4,5.35)):
        m.box(.18,y,z,.3,1.15,.42,BLACK)
        if m.lod==0:
            for i,q in enumerate(('#d3301f','#e0a020','#28a040')):m.box(.34,y+.8-i*.34,z,.04,.22,.22,Mt('plaster',tuple(1.5*v for v in hexc(q)) if i==2 else hexc(q)))
def bench(m):m.box(0,.38,0,1.8,.08,.5,Mt('paint',hexc('#7a5a3c'),rough=1.8));m.box(0,.46,-.24,1.8,.5,.07,Mt('paint',hexc('#7a5a3c'),rough=1.8));[m.box(x,0,0,.08,.4,.5,DGREY) for x in(-.75,.75)]
def busstop(m):m.box(0,2.5,0,5.2,.16,1.9,WHITE,bottom=True);m.box(0,.3,-.85,5,2.1,.07,GLASS.t(1.4,1.6,1.7));[m.box(x,0,-.8,.12,2.5,.12,DGREY) for x in(-2.5,2.5)];m.box(0,.4,-.3,3.6,.1,.5,METAL);m.box(2.56,.3,0,.08,1.9,1.4,ACC)
def bollard(m):m.cyl(0,0,0,.12,.9,WPAINT,seg=6)
def billboard(m):m.cyl(-2.4,0,0,.18,7,DMETAL,seg=6);m.cyl(2.4,0,0,.18,7,DMETAL,seg=6);m.box(0,4.6,0,9,4.4,.5,ACC);m.box(0,4.9,.27,8.4,3.8,.06,Mt('paint',hexc('#dfe6e8')));m.box(0,4.9,.32,8.4,1.1,.05,ACC)
def pylon(m):
    lattice_mast(m,0,0,5,30,0,METAL,.22)
    for y,w in((20,8),(24.5,7),(29,5)):m.truss((0,y,-w),(0,y,w),.8,METAL,t=.12,n=6)
    if m.lod<2:
        for y,w in((20,7.6),(24.5,6.6),(29,4.6)):
            for s in(-1,1):m.cyl(0,y-1.9,s*w,.12,1.6,Mt('paint',hexc('#6a4030')),seg=5)
def rockm(seed,s=1.):
    def f(m):
        r=np.random.default_rng(seed);n={0:9,1:6,2:4}[m.lod];k={0:13,1:8,2:5}[m.lod];t=np.linspace(0,2*np.pi,k+1);q=np.linspace(-.5,1.5,n);ph=r.random(6)*6.28;P=[]
        for a in q:
            for b in t:
                d=np.array([math.cos(a)*math.cos(b),math.sin(a),math.cos(a)*math.sin(b)]);w=1+.22*math.sin(3*d[0]+ph[0])+.2*math.sin(4*d[2]+ph[1])+.16*math.sin(5*d[1]+ph[2]+2*d[0])+.08*math.sin(9*d[2]+ph[3]);P.append(d*w*[1.7*s,1.1*s,1.35*s])
        P=np.array(P);W=k+1;i=(np.arange(n-1)[:,None]*W+np.arange(k)[None]).ravel();I=np.concatenate([np.stack([i,i+W,i+W+1],1),np.stack([i,i+W+1,i+1],1)]);F=np.cross(P[I[:,1]]-P[I[:,0]],P[I[:,2]]-P[I[:,0]]);p=P[I].reshape(-1,3);N=np.repeat(F,3,0);L=np.linalg.norm(N,axis=1);ok=np.repeat(L.reshape(-1,3).min(1)>1e-9,3);N=N/np.maximum(L,1e-9)[:,None]
        nn=p/np.linalg.norm(p,axis=1,keepdims=True);N=N*.6+nn*.4;N/=np.linalg.norm(N,axis=1,keepdims=True);p=p[ok];N=N[ok];m._add(p,N,np.stack([p[:,0]+p[:,1]*.6,p[:,2]-p[:,1]*.6],1)/9,np.arange(len(p)).reshape(-1,3),Mt('rock',(.95,.86,.74)))
    return f
def rocket(m):
    seg={0:14,1:8,2:5}[m.lod];prof=[(-4,.0),(-4,.30),(-3.6,.36),(2.4,.36),(3.2,.27),(3.8,.12),(4.05,.0)];t=np.linspace(0,2*np.pi,seg+1)
    for (x0,r0),(x1,r1) in zip(prof[:-1],prof[1:]):
        P=[];N=[];sl=(r0-r1)/max(1e-6,abs(x1-x0))
        for x,r in((x0,r0),(x1,r1)):
            for a in t:P.append((x,r*math.cos(a)+.4,r*math.sin(a)));N.append((sl if x1>x0 else -1,math.cos(a),math.sin(a)))
        N=np.array(N,float);N/=np.linalg.norm(N,axis=1,keepdims=True);k=seg+1;i=np.arange(seg);I=np.concatenate([np.stack([i,i+1,i+k+1],1),np.stack([i,i+k+1,i+k],1)]);m._add(P,N,np.array([[p[0]/4,p[2]] for p in P]),I,DGREY if x1<-3.5 else RED if x0>3 else WPAINT)
    for a in range(4):
        c,s=math.cos(a*np.pi/2+.78),math.sin(a*np.pi/2+.78);q=[(-3.9,.3*c+.4,.3*s),(-2.9,.3*c+.4,.3*s),(-3.4,1.05*c+.4,1.05*s),(-3.9,1.05*c+.4,1.05*s)]
        for w in(q,q[::-1]):m.quad(*w,DGREY)
FLEET={'rocket':rocket,**{n:imp(n) for n in('tank_a','tank_b','tank_c','ifv','apc','spaag','truck_mil','humvee','jet_a','jet_b','jet_c','jet_d','jet_e','cargo','airliner','bizjet','semi','car_a','car_b','bus','jeep','van')},
 'heli':heli_body,'rotor':rotor,'frigate':frigate,'cargo_ship':cargo_ship,'patrol':patrol,'sub':imp('sub'),'missile_tel':lambda m:__import__('buildings').sam(m,0,0,y=0),'cont':lambda m:container(m,0,0,0,c=0)}
PROPS={'light':light_pole,'light2':lambda m:light_pole(m,10.5,True),'tlight':tlight,'bench':bench,'busstop':busstop,'billboard':billboard,'pylon':pylon,'rock_a':rockm(3),'rock_b':rockm(8,1.7),'watch':lambda m:watch_(m),'flag':lambda m:flag(m,0,0,14,0)}
def watch_(m):
    from buildings import watch;watch(m,0,0,8,0)
if __name__=='__main__':
    import sys,json;out=sys.argv[1];mp=f'{out}/meta.json';meta=json.load(open(mp))
    for pack,S in(('fleet',FLEET),('props',PROPS)):
        nodes={}
        for n,f in S.items():
            for l in(0,1,2):
                m=M(l,3);f(m)
                if n=='cont':  # white base, coloured per instance
                    m.C=[np.where(c.max(1,keepdims=True)>.05,c/np.maximum(c.max(1,keepdims=True),1e-6)*1.1,c)*0+1.05 for c in m.C];[x.__setitem__((slice(None),3),255) for x in m.X]
                g=finish(m,rays=[48,32,24][l],R=6 if n not in('frigate','cargo_ship','sub') else 14)
                if n in('car_a','car_b'):pass
                nodes[f'{n}@{l}']=g
                if l==0:P=g['P'];meta[n]=dict(pack=pack,w=round(float(np.abs(P[:,0]).max()*2),1),d=round(float(np.abs(P[:,2]).max()*2),1),h=round(float(P[:,1].max()),1),r=round(float(np.hypot(P[:,0],P[:,2]).max()),1),tris=[0,0,0])
                meta[n]['tris'][l]=len(g['I'])
            print(n,meta[n]['w'],meta[n]['d'],meta[n]['h'],meta[n]['tris'])
        write_glb(f'{out}/{pack}.glb',nodes)
    json.dump(meta,open(mp,'w'))
