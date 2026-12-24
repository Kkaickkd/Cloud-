"""Reusable architectural / industrial parts built on kit.M"""
from kit import *
def lot(m,w,d,mat=CONC,y=.18,edge=SIDE,ew=2.2,x=0,z=0):
    """raised plot slab with a lighter kerb strip"""
    m.box(x,0,z,w,y,d,edge,top=False)
    if m.lod<2:
        for sx,sz,ww,dd in((0,d/2-ew/2,w,ew),(0,-d/2+ew/2,w,ew),(w/2-ew/2,0,ew,d-2*ew),(-w/2+ew/2,0,ew,d-2*ew)):m.rect(x+sx,z+sz,ww,dd,y,edge)
        m.rect(x,z,w-2*ew,d-2*ew,y,mat,sub=5. if m.lod==0 else 12.)
    else:m.rect(x,z,w,d,y,mat)
def lawn(m,x,z,w,d,y=.2,hedge=True):
    m.rect(x,z,w,d,y+.06,GRASS,sub=6 if m.lod==0 else 1e9)
    if m.lod<2:
        t=.35
        for sx,sz,ww,dd in((0,d/2,w+t,t),(0,-d/2,w+t,t),(w/2,0,t,d),(-w/2,0,t,d)):m.box(x+sx,y-.1,z+sz,ww,.32,dd,CONC)
def parking(m,x,z,w,d,y=.2,a=0):
    """asphalt apron with painted stalls along the long side"""
    m.push(x,0,z,a);m.rect(0,0,w,d,y+.02,ASPH,sub=7 if m.lod==0 else 1e9)
    if m.lod==0:
        n=int(w/2.8)
        for i in range(n+1):
            for sg in(1,-1):
                if d>9 or sg>0:m.rect(-n*1.4+i*2.8,sg*(d/2-2.6),.14,4.8,y+.05,LINE,sub=1e9)
    m.pop()
def parapet(m,x,z,w,d,y,h=1.1,t=.4,mt=CONC,a=0):
    if m.lod==2:return
    m.push(x,y,z,a)
    for sx,sz,ww,dd in((0,d/2-t/2,w,t),(0,-d/2+t/2,w,t),(w/2-t/2,0,t,d-2*t),(-w/2+t/2,0,t,d-2*t)):m.box(sx,0,sz,ww,h,dd,mt)
    m.pop()
def ac(m,x,y,z,a=0,s=1.):
    if m.lod==2:return
    m.push(x,y,z,a);m.box(0,0,0,3.2*s,.3,2.1*s,DMETAL);m.box(0,.3,0,3.*s,1.5*s,1.9*s,Mt('ribbed',(1.05,1.06,1.05),scale=2.4),top=METAL)
    if m.lod==0:
        for q in(-.75,.75):m.cyl(q*s,.3+1.5*s,0,.62*s,.18*s,DGREY,seg=10);m.cyl(q*s,.3+1.5*s+.18*s,0,.5*s,.02,BLACK,seg=8)
    m.pop()
def roofkit(m,x,z,w,d,y,seed=1,dens=1.,solar=False,mast=False,house=True):
    """plant room, chillers, ducts, vents and optional PV array"""
    if m.lod==2:
        if house:m.box(x+w*.15,y,z-d*.12,w*.3,2.6,d*.26,CONC,top=ROOFL)
        return
    r=np.random.default_rng(seed*7+3)
    if house:
        hw=min(8,w*.32);hd=min(6,d*.3);hx=x+w*(.14 if seed%2 else -.16);hz=z-d*.14
        m.box(hx,y,hz,hw,3.1,hd,CONC,top=ROOFL);m.box(hx,y+3.1,hz,hw+.5,.25,hd+.5,DCONC)
        if m.lod==0:m.box(hx+hw*.2,y,hz+hd/2,1.1,2.1,.12,DGREY);m.box(hx-hw*.25,y+1.4,hz+hd/2,1.6,1.,.14,DMETAL)
    n=int(max(2,w*d/95*dens));n=min(n,14)
    for i in range(n):
        px=x+(r.random()-.5)*(w-5.5);pz=z+(r.random()-.5)*(d-4.5)
        if house and abs(px-hx)<hw/2+2.4 and abs(pz-hz)<hd/2+2:continue
        if r.random()<.62:ac(m,px,y,pz,a=0 if r.random()<.6 else np.pi/2,s=.8+r.random()*.35)
        elif m.lod==0:m.cyl(px,y,pz,.45,1.5,METAL,seg=8);m.cyl(px,y+1.5,pz,.75,.3,METAL,r2=.2,seg=8)
    if m.lod==0:
        for i in range(2):
            pz=z+(r.random()-.5)*d*.6;L=w*.45;m.box(x+(r.random()-.5)*w*.35,y+.4,pz,L,.6,.75,METAL)
    if solar:
        rows=int(d*.42/2.4)
        for i in range(rows):
            zz=z+d*.44-i*2.5;hh=.35;m.quad((x-w*.42,y+hh,zz),(x+w*.1,y+hh,zz),(x+w*.1,y+hh+1.,zz-1.7),(x-w*.42,y+hh+1.,zz-1.7),SOLAR,sub=1e9)
            if m.lod==0:m.quad((x+w*.1,y+hh+.9,zz-1.72),(x-w*.42,y+hh+.9,zz-1.72),(x-w*.42,y,zz-1.72),(x+w*.1,y,zz-1.72),DMETAL,sub=1e9)
    if mast:
        m.truss((x-w*.2,y,z-d*.2),(x-w*.2,y+11,z-d*.2),.8,WPAINT,t=.12)
        if m.lod==0:
            m.cyl(x-w*.2,y+11,z-d*.2,.05,5,WPAINT,seg=5)
            for q in range(3):m.push(x-w*.2,y+6+q*1.6,z-d*.2,q*2.1);m.lathe(.7,0,0,[(.01,0),(.4,.05),(.75,.22)],WPAINT,seg=9);m.pop()
def sill(m,x,z,w,d,y,t=.35,o=.35,mt=CONC,a=0):
    """projecting slab edge"""
    m.box(x,y,z,w+2*o,t,d+2*o,mt,a=a,bottom=m.lod==0)
def steps(m,x,z,w,n,y,mt=STONE,run=.42,rise=.17):
    """stair rising towards -z, front edge at z"""
    if m.lod==2:
        m.quad((x-w/2,y,z),(x+w/2,y,z),(x+w/2,y+n*rise,z-n*run),(x-w/2,y+n*rise,z-n*run),mt);return
    for i in range(n):m.box(x,y,z-run*(i+.5),w,rise*(i+1),run,mt,faces='sew')
def column(m,x,z,y,h,r,mt=STONE):
    seg={0:12,1:7,2:4}[m.lod]
    if m.lod<2:m.box(x,y,z,r*2.7,.5,r*2.7,mt);m.box(x,y+h-.55,z,r*2.9,.55,r*2.9,mt)
    m.cyl(x,y+.4,z,r*1.06,h-.8,mt,r2=r*.86,seg=seg,cap=False)
def hdoor(m,x,z,w,h,y=.2,mt=None,a=0,col=(.55,.58,.6)):
    """sectional industrial door with frame, on a +z wall"""
    mt=mt or Mt('ribbed',col);m.push(x,y,z,a)
    if m.lod==2:m.quad((-w/2,0,.1),(w/2,0,.1),(w/2,h,.1),(-w/2,h,.1),mt);m.pop();return
    m.quad((-w/2,0,.06),(w/2,0,.06),(w/2,h,.06),(-w/2,h,.06),mt)
    f=.35
    m.box(-w/2-f/2,0,.12,f,h+f,.4,DMETAL);m.box(w/2+f/2,0,.12,f,h+f,.4,DMETAL);m.box(0,h,.12,w,f,.4,DMETAL)
    if m.lod==0:
        for i in range(1,int(w/4)):m.box(-w/2+i*4,0,.1,.12,h,.12,DMETAL)
        m.box(-w/2-f-.35,0,.7,.25,1.1,.25,YEL);m.box(w/2+f+.35,0,.7,.25,1.1,.25,YEL)
    m.pop()
def rail(m,pts,h=1.1,mt=None,closed=False):
    if m.lod>0:return
    mt=mt or Mt('paint',hexc('#d8b13a'),rough=1.1)
    pts=[np.asarray(p,float) for p in pts]
    if closed:pts=pts+[pts[0]]
    for a,b in zip(pts[:-1],pts[1:]):
        for hh in(h*.5,h):m.bar(a+[0,hh,0],b+[0,hh,0],.09,mt)
        n=max(1,int(np.linalg.norm(b-a)/2.4))
        for i in range(n):q=a+(b-a)*i/n;m.bar(q,q+[0,h,0],.08,mt)
def ring(x,y,z,r,n):t=np.linspace(0,2*np.pi,n,endpoint=False);return [(x+r*c,y,z+r*s) for c,s in zip(np.cos(t),np.sin(t))]
def tank_v(m,x,z,r,h,mt=WPAINT,y=.2,dome=.18,stair=True,band=None,bund=True):
    """vertical storage tank with wind girders, spiral stair and rim rail"""
    if bund and m.lod<2:m.cyl(x,y,z,r+.7,.5,DCONC)
    y+=.3;m.cyl(x,y,z,r,h,mt,cap=False);prof=[(r*1.01,0),(r*.75,r*dome*.55),(r*.4,r*dome*.88),(.01,r*dome)];m.lathe(x,y+h,z,prof,mt.t(*[c*.94 for c in mt.tint]),seg={0:22,1:12,2:7}[m.lod])
    if band:m.cyl(x,y+h*.72,z,r+.04,h*.13,band,cap=False)
    if m.lod==0:
        for f in(.33,.66,.985):m.cyl(x,y+h*f,z,r+.16,.22,mt.t(*[c*.8 for c in mt.tint]))
        if stair:
            n=int(h/.45);pr=None
            for i in range(n):
                t=2.2+i*.55/max(r,2);p=(x+(r+.7)*math.cos(t),y+i*.45,z+(r+.7)*math.sin(t));m.box(p[0],p[1],p[2],1.05,.09,.45,DMETAL,a=-t)
                if pr and i%2==0:m.bar((pr[0],pr[1]+1.1,pr[2]),(p[0],p[1]+1.1,p[2]),.08,YEL);pr=p
                pr=pr or p
        rail(m,ring(x,y+h,z,r*.98,max(10,int(r*2.4))),closed=True)
        m.cyl(x+r*.3,y+h+r*dome*.85,z,.4,.9,METAL);m.cyl(x-r*.4,y+h+r*dome*.75,z+r*.1,.25,1.2,METAL)
def tank_h(m,x,z,r,L,y=.2,mt=WPAINT,a=0):
    """horizontal bullet tank on saddles"""
    m.push(x,y,z,a);cy=1.1+r
    n={0:12,1:8,2:5}[m.lod]
    pf=[(.01,-L/2-r*.45),(r*.62,-L/2-r*.32),(r,-L/2),(r,L/2),(r*.62,L/2+r*.32),(.01,L/2+r*.45)]
    mm=M(m.lod);mm.lathe(0,0,0,pf,mt,seg=n);P,N,U,C,X,I=mm.merged()
    R=np.array([[0,1,0],[0,0,1],[1,0,0]],float);P=P@R.T+[0,cy,0];N=N@R.T   # axis y->x
    X0,Y0,Z0,A0=m.st[-1];c,sn=math.cos(A0),math.sin(A0);Q=np.array([[c,0,sn],[0,1,0],[-sn,0,c]])
    m.P.append(P@Q.T+[X0,Y0,Z0]);m.N.append(N@Q.T);m.U.append(U);m.C.append(C);m.X.append(X);m.I.append(I+m.n);m.n+=len(P)
    for q in(-L*.3,L*.3):m.box(q,0,0,.7,cy-r*.75,r*1.5,CONC)
    if m.lod==0:
        m.box(0,cy+r*.98,0,L*.7,.08,1.1,DMETAL);rail(m,[(-L*.35,cy+r,.55),(L*.35,cy+r,.55)],1.);m.cyl(L*.2,cy+r*.95,0,.3,.9,METAL);m.tube([(L*.3,cy+r*.9,0),(L*.3,cy+r+1.2,0),(L*.3,cy+r+1.2,r+1),(L*.3,.3,r+1)],.13,RED)
    m.pop()
def tower_col(m,x,z,r,h,y=.2,mt=STEEL,plat=4,skirt=True):
    """distillation column with ring platforms, ladder and overhead line"""
    if skirt:m.cyl(x,y,z,r*1.12,2.2,CONC)
    m.cyl(x,y+2,z,r,h-2,mt,cap=False);m.dome(x,y+h,z,r,r*.55,mt)
    if m.lod<2:
        for i in range(plat):
            yy=y+h*(.25+.7*i/max(1,plat-1));m.cyl(x,yy,z,r+1.15,.14,DMETAL,seg=12 if m.lod==0 else 7)
            if m.lod==0:rail(m,ring(x,yy+.14,z,r+1.1,8),closed=True)
        m.bar((x+r+.4,y+1,z),(x+r+.4,y+h*.95,z),.45,YEL.t(.75,.55,.12),h=.14)
        m.tube([(x,y+h+r*.5,z),(x,y+h+r*.5+1.4,z),(x-r-1.1,y+h+r*.5+1.4,z),(x-r-1.1,y+3,z)],.28,STEEL)
def piperack(m,a,b,h=5.5,w=5,n=6,seed=1,cols=None):
    a=np.array(a,float);b=np.array(b,float);d=b-a;L=np.linalg.norm(d);d/=L;s=np.array([-d[1],d[0]]);r=np.random.default_rng(seed)
    cols=cols or [STEEL,STEEL,WPAINT,YEL,BLUEP,RUST.t(1.5,1.5,1.5),STEEL,RED]
    k=max(1,int(L/8))
    if m.lod<2:
        for i in range(k+1):
            p=a+d*L*i/k
            for q in(-w/2,w/2):m.bar((p[0]+s[0]*q,.2,p[1]+s[1]*q),(p[0]+s[0]*q,h+1.8,p[1]+s[1]*q),.32,DMETAL)
            for hh in(h,h+1.8):m.bar((p[0]-s[0]*w/2,hh,p[1]-s[1]*w/2),(p[0]+s[0]*w/2,hh,p[1]+s[1]*w/2),.3,DMETAL)
    n=n if m.lod==0 else max(2,n//2)
    for lv in(0,1) if m.lod<2 else(0,):
        for i in range(n):
            q=-w/2+.5+(w-1)*i/max(1,n-1);rr=.14+.16*r.random();yy=h+.2+lv*1.8+rr
            m.tube([(a[0]+s[0]*q,yy,a[1]+s[1]*q),(b[0]+s[0]*q,yy,b[1]+s[1]*q)],rr if m.lod<2 else .5,cols[int(r.integers(0,len(cols)))],seg=5 if m.lod==0 else 4)
def chimney(m,x,z,r,h,y=.2,mt=CONC,stripes=True,ladder=True):
    m.box(x,y,z,r*3,1.4,r*3,DCONC);n=6;m.mark(x,y+h+1,z,max(3.5,r*2.2),1)
    for i in range(n):
        f0=i/n;f1=(i+1)/n;mm=(RED if i%2 else WPAINT) if stripes and i>=n-4 else mt;m.cyl(x,y+1.4+(h-1.4)*f0,z,r*(1-.42*f0),(h-1.4)/n,mm,r2=r*(1-.42*f1),cap=False)
    m.cyl(x,y+h,z,r*.64,.7,DMETAL);m.cyl(x,y+h+.7,z,r*.45,.05,BLACK)
    if m.lod==0:
        for f in(.55,.92):
            yy=y+h*f;R=r*(1-.42*f);m.cyl(x,yy,z,R+1.2,.15,DMETAL);rail(m,ring(x,yy+.15,z,R+1.15,10),closed=True)
def cooling(m,x,z,r,h,y=.2):
    """natural-draught cooling tower"""
    m.mark(x,y+h+1,z,r*.95,1);n={0:14,1:8,2:5}[m.lod];t=np.linspace(0,1,n+1);rr=r*np.sqrt(.33+.67*((t-.76)/.76)**2)
    seg={0:36,1:20,2:10}[m.lod];leg=h*.085;con=Mt('concrete',(1.02,1.,.97),scale=16)
    m.lathe(x,y+leg,z,np.stack([rr,t*(h-leg)],1),con,seg)
    m.lathe(x,y+leg,z,np.stack([rr[::-1]-.5,t[::-1]*(h-leg)],1),DCONC.t(.45,.45,.45),seg)
    m.cyl(x,y+h*.62,z,rr[int(n*.62)]-.5,.1,BLACK.t(.12,.12,.13),seg=seg)
    m.lathe(x,y+h-.1,z,[(rr[-1]+.5,-.6),(rr[-1]+.5,.4),(rr[-1]-.6,.4)],con,seg)
    if m.lod<2:
        k=22 if m.lod==0 else 11
        for i in range(k):
            a0=2*np.pi*i/k
            for dq in(-1,1):a1=a0+dq*np.pi/k;m.bar((x+(r+1)*math.cos(a0),y,z+(r+1)*math.sin(a0)),(x+r*math.cos(a1),y+leg+.3,z+r*math.sin(a1)),.55,CONC)
        m.cyl(x,y,z,r+2.2,.9,CONC,cap=False);m.cyl(x,y+.6,z,r+2,.02,BLACK.t(.04,.07,.08),seg=seg)
def sphere_tank(m,x,z,r,y=.2,mt=WPAINT):
    cy=y+r+2.6;m.sphere(x,cy,z,r,mt,seg={0:26,1:14,2:8}[m.lod])
    n=9 if m.lod==0 else 6 if m.lod==1 else 4
    for i in range(n):
        a=2*np.pi*i/n;c,s=math.cos(a),math.sin(a);m.tube([(x+r*.96*c,y,z+r*.96*s),(x+r*.96*c,cy,z+r*.96*s)],.32,mt,seg=6)
        if m.lod==0:a2=a+2*np.pi/n;m.bar((x+r*.96*c,y+.6,z+r*.96*s),(x+r*.96*math.cos(a2),cy-r*.45,z+r*.96*math.sin(a2)),.14,DMETAL)
    if m.lod<2:
        m.lathe(x,cy,z,[(r+.05,-.5),(r+.06,0),(r+.05,.5)],BLUEP,seg=26 if m.lod==0 else 14)
        m.cyl(x,cy+r*.97,z,1.3,.5,DMETAL)
        if m.lod==0:
            rail(m,ring(x,cy+r+.0,z,1.25,7),closed=True)
            n=20;pr=None
            for i in range(n+1):
                f=i/n;t=1.0+f*2.2;el=-.2+f*1.6;R=r+.55;p=np.array([x+R*math.cos(el)*math.cos(t),cy+R*math.sin(el),z+R*math.cos(el)*math.sin(t)])
                if pr is not None:m.bar(pr,p,.8,DMETAL,h=.1);m.bar(pr+[0,1,0],p+[0,1,0],.08,YEL)
                pr=p
def silo(m,x,z,r,h,y=.2,mt=None,cone=.5,legs=False):
    mt=mt or Mt('ribbed',(1.2,1.22,1.24),scale=3.4,metal=.5);b=y
    if legs:
        b=y+4.5;m.lathe(x,y+1.2,z,[(.5,0),(r,b-y-1.2)],mt)
        for i in range(6):a=i*np.pi/3;m.bar((x+r*.95*math.cos(a),y,z+r*.95*math.sin(a)),(x+r*.95*math.cos(a),b,z+r*.95*math.sin(a)),.35,DMETAL)
    m.cyl(x,b,z,r,h,mt,cap=False);m.lathe(x,b+h,z,[(r+.15,0),(r*.4,r*cone*.62),(.01,r*cone)],mt.t(*[c*.9 for c in mt.tint]))
    if m.lod==0:
        for i in range(1,int(h/2.2)):m.cyl(x,b+i*2.2,z,r+.08,.14,METAL,cap=False)
        m.bar((x+r+.3,b,z),(x+r+.3,b+h,z),.45,YEL.t(.7,.5,.1),h=.12)
def conveyor(m,a,b,w=2.6,legs=True):
    a=np.array(a,float);b=np.array(b,float);m.bar(a,b,w,Mt('ribbed',hexc('#b9c3c9')),h=w*.9)
    if m.lod<2 and legs:
        n=max(1,int(np.linalg.norm(b-a)/12))
        for i in range(1,n+1):
            p=a+(b-a)*(i-.2)/n
            if p[1]>2.5:
                for q in(-1,1):m.bar((p[0]+q*w*.4,.2,p[2]+q*w*.25),(p[0]+q*.3,p[1]-1,p[2]),.35,DMETAL)
CCOL=['#2f5f8a','#8b3a2b','#4b6b4a','#c4c7c9','#b5762c','#5d6770','#7a2f2a','#275a5e']
def container(m,x,y,z,a=0,c=0,L=12.2):
    m.push(x,y,z,a);mt=Mt('ribbed',hexc(CCOL[c%len(CCOL)]),scale=2.6,rough=1.3)
    m.box(0,.12,0,L,2.6,2.44,mt,top=mt.t(*[v*.92 for v in mt.tint]))
    if m.lod==0:
        for sx in(-1,1):
            for sz in(-1,1):m.box(sx*(L/2-.08),0,sz*1.16,.2,2.8,.2,mt.t(*[v*.6 for v in mt.tint]),top=False)
        m.quad((L/2+.03,.2,.05),(L/2+.03,.2,-.05),(L/2+.03,2.6,-.05),(L/2+.03,2.6,.05),BLACK,sub=1e9)
    m.pop()
def stack(m,x,z,nx,nz,ny,seed=1,y=.2,a=0):
    r=np.random.default_rng(seed);m.push(x,y,z,a)
    for i in range(nx):
        for j in range(nz):
            k=int(r.integers(max(1,ny-1),ny+1))
            if m.lod==2:
                mt=Mt('ribbed',hexc(CCOL[int(r.integers(0,8))]),scale=2.6);m.box((i-(nx-1)/2)*12.9,0,(j-(nz-1)/2)*2.9,12.2,2.75*k,2.5,mt);continue
            for h in range(k):container(m,(i-(nx-1)/2)*12.9,h*2.75,(j-(nz-1)/2)*2.9,c=int(r.integers(0,8)))
    m.pop()
def gantry(m,x,z,span,h,L=8,y=.2,a=0,mt=None,out=0):
    """rubber-tyred / ship-to-shore gantry crane, span along x"""
    mt=mt or BLUEP;m.push(x,y,z,a)
    for sx in(-1,1):
        for sz in(-1,1):m.bar((sx*span/2,0,sz*L/2),(sx*span/2,h,sz*L/2*.8),.9,mt)
        if m.lod<2:m.bar((sx*span/2,1,-L/2),(sx*span/2,1,L/2),.9,mt);m.bar((sx*span/2,h,-L/2),(sx*span/2,h,L/2),.9,mt);m.bar((sx*span/2,1,-L/2),(sx*span/2,h,L/2*.8),.35,mt)
    for sz in(-1,1):m.bar((-span/2-out*.35,h+.6,sz*L*.3),(span/2+out,h+.6,sz*L*.3),1.2,mt,h=1.5)
    if out and m.lod<2:
        m.bar((span/2,h,0),(span/2,h+11,0),.8,mt);m.bar((span/2,h+11,0),(span/2+out*.92,h+1,0),.3,DMETAL);m.bar((span/2,h+11,0),(-span/2,h+1,0),.3,DMETAL)
    tx=span*.12+out*.4;m.box(tx,h+1.3,0,4,1.8,L*.6,WPAINT)
    if m.lod<2:m.box(tx-2,h-2.6,0,2,2.4,2.2,GLASS,top=WPAINT);m.bar((tx,h*.45,0),(tx,h,0),.12,DGREY);m.box(tx,h*.42,0,2.4,.5,6,YEL,a=np.pi/2)
    m.pop()
def flag(m,x,z,h=12,y=.2):
    m.cyl(x,y,z,.12,h,WPAINT,r2=.06,seg=6)
    if m.lod<2:m.cyl(x,y,z,.7,.6,STONE)
def shed_saw(m,x,z,w,d,h,n,wall,roof=RIBG,glass=GLASS,rise=3.4,y=.2):
    """saw-tooth factory hall, teeth along x"""
    m.box(x,y,z,w,h,d,wall,top=ROOF if m.lod==2 else roof)
    tw=w/n
    for i in range(n):
        x0=x-w/2+i*tw;x1=x0+tw
        m.quad((x0,y+h,z-d/2),(x0,y+h,z+d/2),(x0,y+h+rise,z+d/2),(x0,y+h+rise,z-d/2),glass)
        m.quad((x0,y+h+rise,z+d/2),(x1,y+h,z+d/2),(x1,y+h,z-d/2),(x0,y+h+rise,z-d/2),roof)
        for sg in(1,-1):
            zz=z+sg*d/2;k=5.2;P=[(x0,y+h,zz),(x1,y+h,zz),(x0,y+h+rise,zz)];m._add(P,[[0,0,sg]]*3,[[p[0]/k,-p[1]/k] for p in P],[[0,1,2]],wall if not wall.fac else CONC)
def tcrane(m,x,z,h,arm,a=0,y=.2,mt=YEL):
    m.push(x,y,z,a);m.box(0,0,0,5,1.2,5,CONC);m.truss((0,1,0),(0,h,0),1.7,mt,t=.22,n=int(h/3.2));m.box(0,h,0,2.4,1.6,2.4,DMETAL);m.box(1.7,h-.4,1.2,1.5,2.,1.7,GLASS,top=WPAINT)
    m.truss((-arm*.32,h+2,0),(arm,h+2,0),1.3,mt,t=.16,n=int(arm/2.6));m.bar((0,h+1.6,0),(0,h+8,0),.7,mt)
    if m.lod<2:m.bar((0,h+8,0),(arm*.72,h+2.6,0),.12,DGREY);m.bar((0,h+8,0),(-arm*.3,h+2.6,0),.12,DGREY);m.bar((arm*.6,h+1.4,0),(arm*.6,h*.4,0),.08,BLACK)
    m.box(-arm*.27,h-.6,0,3.4,2.4,1.8,CONC);m.pop()
def lattice_mast(m,x,z,w,h,y=.2,mt=None,taper=.35):
    mt=mt or WPAINT
    if m.lod==2:m.bar((x,y,z),(x,y+h,z),w*.5,mt);return
    n=int(h/4) if m.lod==0 else int(h/8);cs=[(-1,-1),(1,-1),(1,1),(-1,1)]
    for k in range(n):
        f0=k/n;f1=(k+1)/n;w0=w*(1-(1-taper)*f0)/2;w1=w*(1-(1-taper)*f1)/2;y0=y+h*f0;y1=y+h*f1;col=RED if (k//2)%2 else mt
        for i in range(4):
            j=(i+1)%4;m.bar((x+cs[i][0]*w0,y0,z+cs[i][1]*w0),(x+cs[i][0]*w1,y1,z+cs[i][1]*w1),.2,col);m.bar((x+cs[i][0]*w0,y0,z+cs[i][1]*w0),(x+cs[j][0]*w1,y1,z+cs[j][1]*w1),.1,col)
            if m.lod==0:m.bar((x+cs[i][0]*w1,y1,z+cs[i][1]*w1),(x+cs[j][0]*w1,y1,z+cs[j][1]*w1),.1,col)

def cab(m,x,y,z,w,h,d,mt=None,a=0):
    """control building: ribbon windows, plinth, eaves, doors"""
    mt=mt or Mt('panel',(1.3,1.27,1.2))
    m.push(x,y,z,a);m.box(0,0,0,w,h,d,mt,top=ROOFL)
    if m.lod<2:
        m.box(0,0,0,w+.3,.7,d+.3,DCONC,top=False);m.box(0,h-.35,0,w+.8,.5,d+.8,Mt('concrete',(1.05,1.04,1.)),bottom=True);parapet(m,0,0,w+.5,d+.5,h+.15,.6,.3)
        n=max(1,int(h/3.4))
        for f in range(n):
            yy=1.3+f*(h-.6)/n
            for sg in(1,-1):
                m.box(0,yy,sg*d/2,w*.86,1.45,.16,GLASS);m.box(sg*w/2,yy,0,.16,1.45,d*.8,GLASS)
                if m.lod==0:
                    k=int(w*.86/2.4)
                    for i in range(1,k):m.box(-w*.43+i*w*.86/k,yy-.05,sg*d/2,.14,1.55,.3,WPAINT)
        if m.lod==0:m.box(w*.3,0,d/2,1.3,2.4,.24,DGREY);m.box(w*.3,2.6,d/2+.5,2.,.15,1.2,WHITE,bottom=True)
    m.pop()
