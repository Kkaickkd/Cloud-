"""Offline mesh kit used to author the GLB building set of the city.
Every surface references a layer of the shared PBR texture arrays; UVs are in
tile units so façades always end on a pier.  Vertex AO is ray-traced (Embree)."""
import numpy as np, json, struct, math, os
HERE=os.path.dirname(os.path.abspath(__file__))
LAYERS=['plaster','concrete','panel','ribbed','metal','paint','rust','glassdark','glassgreen','glassband','winbrick','wincream','winwhite','officestone','officebrown','finsbeige','finsdark','gridgrey','asphalt','sidewalk','plaza','paver','roofgravel','sand','desert','grass','soil','rock','gravel','solar','stone','shopfront','road2','runway','zebra','tiles','dune','field','roofdark','path']
LI={n:i for i,n in enumerate(LAYERS)}
# façade: bays per tile, floors per tile, bay width m, floor height m, u0, v0
FAC={'glassdark':(16,10,1.7,3.6,0,0),'glassgreen':(32,24,1.5,1.8,0,0),'glassband':(14,8,1.9,3.7,0,0),
 'winbrick':(6,6,3.6,3.5,.5,.5),'wincream':(6,6,3.6,3.5,.5,.5),'winwhite':(6,6,3.6,3.5,.5,.5),
 'officestone':(6,6,3.8,3.7,.5,.5),'officebrown':(6,6,3.8,3.7,.5,.5),
 'finsbeige':(16,12,2.4,3.5,.2,0),'finsdark':(8,12,4.2,3.5,.0,0),'gridgrey':(12,12,3.0,3.5,0,0),
 'shopfront':(4,1,2.6,5.0,0,0)}
SC={'plaster':8,'concrete':7,'panel':9,'ribbed':5.2,'metal':6,'paint':4,'rust':6,'asphalt':14,'sidewalk':5,'plaza':7,'paver':4.5,
 'roofgravel':9,'sand':18,'desert':22,'grass':9,'soil':12,'rock':16,'gravel':8,'solar':6,'stone':7,'road2':12,'runway':36,'zebra':4,'tiles':4,'dune':26,'field':14,'roofdark':8,'path':7}
class Mt:
    __slots__=('layer','tint','rough','metal','accent','scale','fac')
    def __init__(s,layer,tint=(1,1,1),rough=1.,metal=None,accent=0,scale=None):
        s.layer=layer;s.tint=tuple(tint);s.rough=rough;s.metal=metal;s.accent=accent
        s.fac=FAC.get(layer);s.scale=scale or SC.get(layer,6)
    def t(s,*tint,**k):
        return Mt(s.layer,tint if tint else s.tint,k.get('rough',s.rough),k.get('metal',s.metal),k.get('accent',s.accent),k.get('scale',s.scale))
def hexc(h):  # sRGB hex -> linear tint
    h=h.lstrip('#');c=np.array([int(h[i:i+2],16) for i in(0,2,4)])/255.
    return tuple(np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4))
WHITE=Mt('plaster',(1,1,1));CREAM=Mt('plaster',hexc('#efe3cb'));SANDW=Mt('plaster',hexc('#dcc7a1'))
CONC=Mt('concrete',(1,1,1));DCONC=Mt('concrete',(.62,.63,.64));PANEL=Mt('panel',(1.,1.,1.));PANELW=Mt('panel',(1.45,1.43,1.38))
ROOF=Mt('roofgravel',(1.05,1.03,1.0));ROOFL=Mt('concrete',(1.12,1.1,1.05));METAL=Mt('metal',(1,1,1));DMETAL=Mt('metal',(.42,.44,.46),rough=.95,metal=.45)
STEEL=Mt('metal',(1.3,1.32,1.35),rough=.8);STONE=Mt('stone',(1,1,1),rough=1.);GOLD=Mt('paint',hexc('#d8a441'),rough=.55,metal=.95)
RIBW=Mt('ribbed',(1.35,1.36,1.36));RIBG=Mt('ribbed',(.62,.66,.7));RIBB=Mt('ribbed',hexc('#4f7fa6'));RIBS=Mt('ribbed',hexc('#c9b48c'))
SHOP=Mt('shopfront');GLASS=Mt('glassdark');GLASSG=Mt('glassgreen');GLASSB=Mt('glassband')
ASPH=Mt('asphalt');SIDE=Mt('sidewalk');PLAZA=Mt('plaza');PAVER=Mt('paver');GRASS=Mt('grass');SAND=Mt('sand');SOIL=Mt('soil');GRAVEL=Mt('gravel');DESERT=Mt('desert')
LINE=Mt('plaster',(1.1,1.1,1.08),rough=.8);LINEY=Mt('plaster',hexc('#f0b429'),rough=.8)
OLIVE=Mt('paint',hexc('#6e7350'),rough=1.7,metal=.05);DOLIVE=Mt('paint',hexc('#4a4f38'),rough=1.7,metal=.05);TANC=Mt('paint',hexc('#b39f73'),rough=1.7,metal=.05)
RED=Mt('paint',hexc('#b03427'));YEL=Mt('paint',hexc('#e0a526'));BLUEP=Mt('paint',hexc('#2f6690'));NAVYG=Mt('paint',hexc('#8d99a3'),rough=1.4,metal=.1);DGREY=Mt('paint',hexc('#3b4046'),rough=1.5);BLACK=Mt('paint',(.02,.02,.022),rough=1.6,metal=0.);WPAINT=Mt('paint',(1.15,1.15,1.14),rough=1.1,metal=.05)
SOLAR=Mt('solar');RUST=Mt('rust');ACC=Mt('paint',(1.2,1.2,1.2),accent=1,rough=1.)
def rot2(x,z,a):c,s=math.cos(a),math.sin(a);return x*c+z*s,-x*s+z*c
class M:
    def __init__(s,lod=0,seed=1):
        s.lod=lod;s.P=[];s.N=[];s.U=[];s.C=[];s.X=[];s.I=[];s.n=0;s.rng=np.random.default_rng(seed);s.st=[(0,0,0,0)];s.marks=[]
        s.sub={0:7.,1:16.,2:1e9}[lod]
    # transform stack
    def push(s,x=0,y=0,z=0,a=0):
        px,py,pz,pa=s.st[-1];rx,rz=rot2(x,z,pa);s.st.append((px+rx,py+y,pz+rz,pa+a));return s
    def pop(s):s.st.pop()
    def mark(s,x,y,z,size,kind):
        """smoke/steam/flame emitter exported to the layout"""
        px,py,pz,pa=s.st[-1];rx,rz=rot2(x,z,pa);s.marks.append([round(px+rx,1),round(py+y,1),round(pz+rz,1),round(size,1),kind])
    def _add(s,P,N,U,I,mt):
        P=np.asarray(P,np.float64).reshape(-1,3).copy();N=np.asarray(N,np.float64).reshape(-1,3).copy()
        x,y,z,a=s.st[-1];c,sn=math.cos(a),math.sin(a);R=np.array([[c,0,sn],[0,1,0],[-sn,0,c]])
        P=P@R.T+[x,y,z];N=N@R.T;k=len(P)
        s.P.append(P);s.N.append(N);s.U.append(np.asarray(U,np.float64).reshape(-1,2))
        s.C.append(np.tile(np.array(mt.tint)[None],(k,1)))
        m=255 if mt.metal is None else int(np.clip(mt.metal,0,1)*254)
        s.X.append(np.tile(np.array([LI[mt.layer],np.clip(mt.rough*100,0,255),m,255*mt.accent])[None],(k,1)))
        s.I.append(np.asarray(I,np.int64).reshape(-1,3)+s.n);s.n+=k
    def quad(s,a,b,c,d,mt,uv=None,nrm=None,sub=None):
        """a,b,c,d counter-clockwise (a bottom-left, b bottom-right, c top-right, d top-left)"""
        a,b,c,d=[np.asarray(p,float) for p in(a,b,c,d)]
        lu=max(np.linalg.norm(b-a),np.linalg.norm(c-d));lv=max(np.linalg.norm(d-a),np.linalg.norm(c-b))
        if lu<1e-6 or lv<1e-6:return
        if uv is None:
            k=mt.scale
            if mt.fac: u0,u1,v0,v1=s.facuv(mt,lu,lv)
            else:u0,u1,v0,v1=0,lu/k,0,-lv/k
            uv=(u0,u1,v0,v1)
        u0,u1,v0,v1=uv;S=sub or s.sub
        nu=min(24,max(1,math.ceil(lu/S)));nv=min(24,max(1,math.ceil(lv/S)))
        gu=np.linspace(0,1,nu+1);gv=np.linspace(0,1,nv+1)
        if nv>2 and mt.fac: gv=np.concatenate([[0,min(.5/nv,2./lv)],np.linspace(0,1,nv+1)[1:]]);nv+=1
        gu,gv=np.meshgrid(gu,gv);gu=gu.ravel();gv=gv.ravel()
        P=((1-gu)*(1-gv))[:,None]*a+(gu*(1-gv))[:,None]*b+(gu*gv)[:,None]*c+((1-gu)*gv)[:,None]*d
        if nrm is None:
            n=np.cross(b-a,d-a);n2=np.cross(c-b,a-b) if np.linalg.norm(n)<1e-9 else n;n=n2/np.linalg.norm(n2)
            N=np.tile(n,(len(P),1))
        else:
            na,nb,nc,nd=nrm;N=((1-gu)*(1-gv))[:,None]*na+(gu*(1-gv))[:,None]*nb+(gu*gv)[:,None]*nc+((1-gu)*gv)[:,None]*nd
            N/=np.linalg.norm(N,axis=1,keepdims=True)
        U=np.stack([u0+(u1-u0)*gu,v0+(v1-v0)*gv],1)
        W=nu+1;i=(np.arange(nv)[:,None]*W+np.arange(nu)[None]).ravel()
        s._add(P,N,U,np.concatenate([np.stack([i,i+1,i+W+1],1),np.stack([i,i+W+1,i+W],1)]),mt)
    def facuv(s,mt,w,h):
        bt,ft,bw,fh,u0,v0=mt.fac
        nb=max(1,round(w/bw));nf=max(1,round(h/fh))
        off=0 if s.lod==2 else int(s.rng.integers(0,bt)) if s.lod==0 else 0
        off=(round(w*7+h*3))%bt
        return (u0+off)/bt,(u0+off+nb)/bt,v0/ft,(v0-nf)/ft
    def poly(s,pts,y,mt,up=1,holes=None,sub=False):
        """horizontal polygon"""
        import mapbox_earcut as ec
        pts=np.asarray(pts,float);rings=[pts]+[np.asarray(h,float) for h in(holes or[])]
        V=np.concatenate(rings);ends=np.cumsum([len(r) for r in rings]).astype(np.uint32)
        if sub and s.lod<2 and not holes: return s._polysub(pts,y,mt)
        T=ec.triangulate_float64(V,ends).reshape(-1,3).astype(np.int64)
        P=np.stack([V[:,0],np.full(len(V),y),V[:,1]],1);k=mt.scale
        a=np.cross(P[T[:,1]]-P[T[:,0]],P[T[:,2]]-P[T[:,0]])[:,1]
        T=np.where((a*up>0)[:,None],T,T[:,::-1])
        s._add(P,np.tile([0,up,0],(len(P),1)),np.stack([V[:,0]/k,V[:,1]/k],1),T,mt)
    def _polysub(s,pts,y,mt):
        from shapely.geometry import Polygon,box
        pg=Polygon(pts);x0,z0,x1,z1=pg.bounds;S=s.sub*.8
        nx=max(1,math.ceil((x1-x0)/S));nz=max(1,math.ceil((z1-z0)/S))
        for i in range(nx):
            for j in range(nz):
                c=pg.intersection(box(x0+(x1-x0)*i/nx,z0+(z1-z0)*j/nz,x0+(x1-x0)*(i+1)/nx,z0+(z1-z0)*(j+1)/nz))
                for g in(getattr(c,'geoms',[c])):
                    if g.geom_type=='Polygon' and g.area>.01:s.poly(np.array(g.exterior.coords)[:-1],y,mt)
    def rect(s,x,z,w,d,y,mt,sub=None,a=0):
        """horizontal rectangle, uv in world metres"""
        k=mt.scale;s.push(x,y,z,a)
        s.quad((-w/2,0,d/2),(w/2,0,d/2),(w/2,0,-d/2),(-w/2,0,-d/2),mt,uv=((x-w/2)/k,(x+w/2)/k,(z+d/2)/k,(z-d/2)/k),nrm=None,sub=sub);s.pop()
    def box(s,x,y,z,w,h,d,mt,top=None,a=0,bottom=False,faces='nsew'):
        """box standing on y; x,z centre; d along z"""
        s.push(x,y,z,a);X,Z=w/2,d/2
        if 's' in faces:s.quad((-X,0,Z),(X,0,Z),(X,h,Z),(-X,h,Z),mt)
        if 'n' in faces:s.quad((X,0,-Z),(-X,0,-Z),(-X,h,-Z),(X,h,-Z),mt)
        if 'e' in faces:s.quad((X,0,Z),(X,0,-Z),(X,h,-Z),(X,h,Z),mt)
        if 'w' in faces:s.quad((-X,0,-Z),(-X,0,Z),(-X,h,Z),(-X,h,-Z),mt)
        if top is not False:
            t=top or mt
            if t.fac:t=ROOF
            s.quad((-X,h,Z),(X,h,Z),(X,h,-Z),(-X,h,-Z),t)
        if bottom:
            t=mt if not mt.fac else CONC
            s.quad((-X,0,-Z),(X,0,-Z),(X,0,Z),(-X,0,Z),t)
        s.pop()
    def prism(s,pts,y,h,mt,top=None,smooth=False,cap=True,sub=True):
        """extrude polygon (x,z) list, any winding"""
        p=np.asarray(pts,float)
        area=.5*np.sum(p[:,0]*np.roll(p[:,1],-1)-np.roll(p[:,0],-1)*p[:,1])
        if area>0:p=p[::-1]   # make outward normals with this quad order (x right, z down)
        n=len(p);e=np.roll(p,-1,0)-p;L=np.linalg.norm(e,axis=1)
        nr=np.stack([-e[:,1],np.zeros(n),e[:,0]],1)/L[:,None]
        vn=nr+np.roll(nr,1,0);vn/=np.linalg.norm(vn,axis=1,keepdims=True)
        per=0
        tot=L.sum()
        if mt.fac and smooth:
            bt,ft,bw,fh,u0,v0=mt.fac;nb=max(3,round(tot/bw));sc=nb/bt/tot;nf=max(1,round(h/fh))
        for i in range(n):
            j=(i+1)%n;a=(p[i,0],y,p[i,1]);b=(p[j,0],y,p[j,1]);c=(p[j,0],y+h,p[j,1]);d=(p[i,0],y+h,p[i,1])
            uv=None;nn=None
            if smooth:
                nn=(vn[i],vn[j],vn[j],vn[i])
                if mt.fac:uv=(per*sc,(per+L[i])*sc,v0/ft,(v0-nf)/ft)
                else:uv=(per/mt.scale,(per+L[i])/mt.scale,0,-h/mt.scale)
            s.quad(a,b,c,d,mt,uv=uv,nrm=nn);per+=L[i]
        if cap:
            t=top or mt
            if t.fac:t=ROOF
            s.poly(p,y+h,t,sub=sub)
    def cyl(s,x,y,z,r,h,mt,r2=None,seg=None,top=None,cap=True,bottom=False):
        r2=r if r2 is None else r2;seg=seg or max(6,int({0:14,1:9,2:6}[s.lod]*min(2.2,max(.55,(r/3)**.5))))
        t=np.linspace(0,2*np.pi,seg+1);c,sn=np.cos(t),-np.sin(t)
        nv=max(1,min(8,math.ceil(h/(s.sub*1.6))));k=mt.scale;sl=(r-r2)/max(h,1e-6)
        per=2*np.pi*max(r,r2);ut=round(per/k) or 1
        if mt.fac:bt,ft,bw,fh,u0,v0=mt.fac;ut=max(3,round(per/bw))/bt;nf=max(1,round(h/fh));vv=(v0/ft,(v0-nf)/ft)
        else:vv=(0,-h/k)
        P=[];N=[];U=[];W=seg+1
        for j in range(nv+1):
            f=j/nv;rr=r+(r2-r)*f
            P.append(np.stack([x+rr*c,np.full(W,y+h*f),z+rr*sn],1));nn=np.stack([c,np.full(W,sl),sn],1);N.append(nn/np.linalg.norm(nn,axis=1,keepdims=True))
            U.append(np.stack([t/(2*np.pi)*ut,np.full(W,vv[0]+(vv[1]-vv[0])*f)],1))
        i=(np.arange(nv)[:,None]*W+np.arange(seg)[None]).ravel()
        s._add(np.concatenate(P),np.concatenate(N),np.concatenate(U),np.concatenate([np.stack([i,i+1,i+W+1],1),np.stack([i,i+W+1,i+W],1)]),mt)
        for yy,rr,up,do in((y+h,r2,1,cap),(y,r,-1,bottom)):
            if do and rr>1e-3:
                tm=top or mt
                if tm.fac:tm=ROOF
                pp=np.stack([x+rr*c[:-1],z+rr*sn[:-1]],1);s.poly(pp,yy,tm,up)
    def lathe(s,x,y,z,prof,mt,seg=None,a0=0,a1=2*np.pi,smooth=True):
        """prof: list of (r,y)"""
        prof=np.asarray(prof,float);seg=seg or {0:24,1:14,2:8}[s.lod]
        t=np.linspace(a0,a1,seg+1);c,sn=np.cos(t),-np.sin(t);W=seg+1;P=[];N=[];U=[];k=mt.scale
        d=np.gradient(prof,axis=0);nr=np.stack([d[:,1],-d[:,0]],1);nr/=np.maximum(np.linalg.norm(nr,axis=1,keepdims=True),1e-9)
        ut=max(1,round(2*np.pi*prof[:,0].max()/k))*(a1-a0)/(2*np.pi);L=np.concatenate([[0],np.cumsum(np.linalg.norm(np.diff(prof,axis=0),axis=1))])
        for (r,yy),(a,b),l in zip(prof,nr,L):
            P.append(np.stack([x+r*c,np.full(W,y+yy),z+r*sn],1));N.append(np.stack([a*c,np.full(W,b),a*sn],1));U.append(np.stack([t/(2*np.pi)*ut,np.full(W,-l/k)],1))
        nv=len(prof)-1;i=(np.arange(nv)[:,None]*W+np.arange(seg)[None]).ravel()
        s._add(np.concatenate(P),np.concatenate(N),np.concatenate(U),np.concatenate([np.stack([i,i+1,i+W+1],1),np.stack([i,i+W+1,i+W],1)]),mt)
    def dome(s,x,y,z,r,h,mt,seg=None,n=None,bulge=0.):
        n=n or {0:9,1:6,2:3}[s.lod];t=np.linspace(0,np.pi/2,n+1)
        rr=np.cos(t)*(1+bulge*np.sin(2*t));rr[-1]=0.0001
        s.lathe(x,y,z,np.stack([r*rr,h*np.sin(t)],1),mt,seg)
    def sphere(s,x,y,z,r,mt,seg=None):
        n={0:12,1:8,2:5}[s.lod];t=np.linspace(-np.pi/2,np.pi/2,n+1);s.lathe(x,y,z,np.stack([np.maximum(1e-4,r*np.cos(t)),r*np.sin(t)],1),mt,seg)
    def tube(s,pts,r,mt,seg=None,closed=False):
        """pipe along a poly-line"""
        pts=np.asarray(pts,float);seg=seg or {0:7,1:5,2:3}[s.lod]
        for a,b in zip(pts[:-1],pts[1:]):
            d=b-a;L=np.linalg.norm(d)
            if L<1e-6:continue
            d/=L;u=np.cross(d,[0,1,0] if abs(d[1])<.9 else [1,0,0]);u/=np.linalg.norm(u);v=np.cross(d,u)
            t=np.linspace(0,2*np.pi,seg+1);n=np.cos(t)[:,None]*u+np.sin(t)[:,None]*v;W=seg+1
            P=np.concatenate([a+n*r,b+n*r]);k=mt.scale
            U=np.concatenate([np.stack([t/6.28,np.zeros(W)],1),np.stack([t/6.28,np.full(W,L/k)],1)]);i=np.arange(seg)
            s._add(P,np.concatenate([n,n]),U,np.concatenate([np.stack([i,i+1,i+W+1],1),np.stack([i,i+W+1,i+W],1)]),mt)
    def bar(s,a,b,w,mt,h=None):
        """square beam between two points"""
        a=np.asarray(a,float);b=np.asarray(b,float);d=b-a;L=np.linalg.norm(d)
        if L<1e-6:return
        d/=L;up=np.array([0,1.,0]) if abs(d[1])<.95 else np.array([1.,0,0]);u=np.cross(up,d);u/=np.linalg.norm(u);v=np.cross(d,u);h=h or w
        u=u*w/2;v=v*h/2
        c=[a-u-v,a+u-v,a+u+v,a-u+v];e=[b-u-v,b+u-v,b+u+v,b-u+v]
        for i in range(4):
            j=(i+1)%4;s.quad(c[i],c[j],e[j],e[i],mt,uv=(0,w/mt.scale,0,L/mt.scale),sub=1e9)
        if s.lod==0:s.quad(c[0],c[1],c[2],c[3],mt,sub=1e9) if False else None
    def truss(s,a,b,w,mt,n=None,t=.35):
        """box lattice between two points"""
        a=np.asarray(a,float);b=np.asarray(b,float);d=b-a;L=np.linalg.norm(d);d/=L
        if s.lod==2:return s.bar(a,b,w*.6,mt)
        up=np.array([0,1.,0]) if abs(d[1])<.95 else np.array([1.,0,0]);u=np.cross(up,d);u/=np.linalg.norm(u);v=np.cross(d,u)
        n=n or max(2,int(L/(w*1.6)));n=n if s.lod==0 else max(2,n//2)
        cs=[(-1,-1),(1,-1),(1,1),(-1,1)];C=[(u*i+v*j)*w/2 for i,j in cs]
        for c in C:s.bar(a+c,b+c,t,mt)
        for k in range(n):
            p=a+d*L*k/n;q=a+d*L*(k+1)/n
            for i in range(4):
                j=(i+1)%4;s.bar(p+C[i],q+C[j],t*.6,mt)
                if s.lod==0:s.bar(q+C[i],q+C[j],t*.6,mt)
    def gable(s,x,y,z,w,h,d,rise,wall,roof,a=0,over=.6,ridge='z'):
        """gabled hall. ridge along z (depth) by default"""
        if ridge=='x':a+=math.pi/2;w,d=d,w
        s.push(x,y,z,a);X,Z=w/2,d/2
        s.quad((X,0,Z),(X,0,-Z),(X,h,-Z),(X,h,Z),wall);s.quad((-X,0,-Z),(-X,0,Z),(-X,h,Z),(-X,h,-Z),wall)
        s.quad((-X,0,Z),(X,0,Z),(X,h,Z),(-X,h,Z),wall);s.quad((X,0,-Z),(-X,0,-Z),(-X,h,-Z),(X,h,-Z),wall)
        gw=wall if not wall.fac else CONC
        for sg in(1,-1):
            P=[(-X*sg,h,Z*sg),(X*sg,h,Z*sg),(0,h+rise,Z*sg)];k=gw.scale
            s._add(P,[[0,0,sg]]*3,[[p[0]/k,-p[1]/k] for p in P],[[0,1,2]],gw)
        o=over;hr=rise*(1+o/X);e=h-rise*o/X
        for sg in(1,-1):
            a1=(sg*(X+o),e,sg*(Z+o));b1=(sg*(X+o),e,-sg*(Z+o));s.quad(a1,b1,(0,h+rise,-sg*(Z+o)),(0,h+rise,sg*(Z+o)),roof)
            if s.lod==0:s.quad((sg*(X+o),e-.35,sg*(Z+o)),(sg*(X+o),e-.35,-sg*(Z+o)),b1,a1,DMETAL)
        s.pop()
    def arch(s,x,y,z,w,h,d,roof,end,a=0,wall=0,ends='ns',endh=None):
        """barrel vault hall: ridge along z, springing height wall"""
        n={0:12,1:8,2:5}[s.lod];s.push(x,y,z,a);t=np.linspace(0,np.pi,n+1);X=np.cos(t)*w/2;Y=wall+np.sin(t)*(h-wall);Z=d/2
        if wall>0:
            s.quad((w/2,0,Z),(w/2,0,-Z),(w/2,wall,-Z),(w/2,wall,Z),roof);s.quad((-w/2,0,-Z),(-w/2,0,Z),(-w/2,wall,Z),(-w/2,wall,-Z),roof)
        nr=np.stack([np.cos(t)*(h-wall),np.sin(t)*w/2,np.zeros(n+1)],1);nr/=np.linalg.norm(nr,axis=1,keepdims=True);l=0
        for i in range(n):
            dl=math.hypot(X[i+1]-X[i],Y[i+1]-Y[i]);k=roof.scale
            s.quad((X[i],Y[i],Z),(X[i],Y[i],-Z),(X[i+1],Y[i+1],-Z),(X[i+1],Y[i+1],Z),roof,uv=(0,d/k,-l/k,-(l+dl)/k),nrm=(nr[i],nr[i],nr[i+1],nr[i+1]));l+=dl
        for sg,nm in((1,'s'),(-1,'n')):
            if nm in ends and end:
                pts=[(w/2,0)]+list(zip(X,Y))+[(-w/2,0)];P=np.array([[sg*p[0],p[1],sg*Z] for p in pts]);k=end.scale;m0=len(P)
                P=np.concatenate([P,[[0,0,sg*Z]]]);I=[[m0,i,i+1] for i in range(m0-1)]
                s._add(P,[[0,0,sg]]*len(P),np.stack([P[:,0]*sg/k,-P[:,1]/k],1),I,end)
        s.pop()
    def mesh(s,npz,x=0,y=0,z=0,a=0,scale=1.):
        """instance an imported (CC0) mesh prepared by importer.py"""
        d=npz if isinstance(npz,dict) else load(npz)
        key={0:'l0',1:'l1',2:'l2'}[s.lod];g=d[key];s.push(x,y,z,a);X,Y,Z,A=s.st[-1];c,sn=math.cos(A),math.sin(A);R=np.array([[c,0,sn],[0,1,0],[-sn,0,c]])
        k=len(g['P']);s.P.append(g['P']*scale@R.T+[X,Y,Z]);s.N.append(g['N']@R.T);s.U.append(g['U']);s.C.append(g['C']);s.X.append(g['X']);s.I.append(g['I']+s.n);s.n+=k;s.pop()
    def merged(s):
        return [np.concatenate(v) if len(v) else np.zeros((0,3)) for v in(s.P,s.N,s.U,s.C,s.X,s.I)]
_c={}
def load(name):
    if name not in _c:
        z=np.load(f'/tmp/imp/{name}.npz');_c[name]={l:{k:z[f'{l}_{k}'] for k in 'PNUCXI'} for l in('l0','l1','l2')}
    return _c[name]
# ------------------------------------------------------------------ AO
def bake_ao(P,N,I,rays=56,R=22.,ground=True,seed=3,strength=1.,occl=None):
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene
    V=P;F=I
    if occl is not None: V,F=occl
    b0=V.min(0)-60;b1=V.max(0)+60
    if ground:
        g=np.array([[b0[0],-.05,b0[2]],[b1[0],-.05,b0[2]],[b1[0],-.05,b1[2]],[b0[0],-.05,b1[2]]]);F=np.concatenate([F,np.array([[0,1,2],[0,2,3]])+len(V)]);V=np.concatenate([V,g])
    sc=EmbreeScene();TriangleMesh(sc,V[F].astype(np.float32))
    # sample inside every incident triangle (30 % towards its centroid) so contact lines never go fully black
    key=np.round(np.concatenate([P*20,N*8],1)).astype(np.int64);_,ui,inv=np.unique(key,axis=0,return_index=True,return_inverse=True);inv=inv.ravel()
    c=P[I].mean(1);T=len(I);p=(P[I]*.66+c[:,None]*.34).reshape(-1,3);n=N[I].reshape(-1,3);n=n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-9);m=len(p)
    ar=np.linalg.norm(np.cross(P[I[:,1]]-P[I[:,0]],P[I[:,2]]-P[I[:,0]]),axis=1)+1e-6;w=np.repeat(np.minimum(ar,60),3)
    g=np.arange(rays)+.5;r=np.sqrt(g/rays);ph=np.pi*(1+5**.5)*g;L=np.stack([r*np.cos(ph),r*np.sin(ph),np.sqrt(np.maximum(0,1-r*r))],1)
    acc=np.empty(m)
    for a in range(0,m,6000):
        q=p[a:a+6000];k=n[a:a+6000];t=np.where(np.abs(k[:,1:2])<.9,[[0,1.,0]],[[1.,0,0]]);u=np.cross(t,k);u/=np.linalg.norm(u,axis=1,keepdims=True);v=np.cross(k,u)
        D=L[None,:,0:1]*u[:,None]+L[None,:,1:2]*v[:,None]+L[None,:,2:3]*k[:,None];O=np.repeat((q+k*.05)[:,None],rays,1)
        d=sc.run(O.reshape(-1,3).astype(np.float32),D.reshape(-1,3).astype(np.float32),query='DISTANCE')
        d=np.where((d>1e30)|(d<0),R,d).reshape(len(q),rays);acc[a:a+6000]=1-(np.clip(1-d/R,0,1)**1.35).mean(1)*strength
    vi=inv[I].ravel();W=np.bincount(vi,w,len(ui));S=np.bincount(vi,w*acc,len(ui))
    return np.clip(S/np.maximum(W,1e-9),.16,1)[inv]
# ------------------------------------------------------------------ GLB
def weld(P,N,U,C,X,I):
    k=np.round(np.concatenate([P*200,N*60,U*1024,C*300,X],1)).astype(np.int64)
    _,ui,inv=np.unique(k,axis=0,return_index=True,return_inverse=True);inv=inv.ravel();I=inv[I]
    I=I[(I[:,0]!=I[:,1])&(I[:,1]!=I[:,2])&(I[:,0]!=I[:,2])]
    return P[ui],N[ui],U[ui],C[ui],X[ui],I
def finish(m,ao=True,rays=56,R=22.,strength=1.):
    P,N,U,C,X,I=m.merged();P,N,U,C,X,I=weld(P,N,U,C,X,I)
    a=bake_ao(P,N,I,rays,R,strength=strength) if ao else np.ones(len(P))
    # tint range 0..1.6 encoded in 8 bit (perceptual)
    c=np.clip(C/1.6,0,1)**(1/2.2);col=np.concatenate([c,a[:,None]],1)
    return dict(P=P.astype(np.float32),N=N.astype(np.float32),U=U.astype(np.float32),C=(col*255+.5).astype(np.uint8),X=np.clip(X+.5,0,255).astype(np.uint8),I=I.astype(np.uint32))
def write_glb(path,nodes,extras=None):
    """nodes: {name: dict from finish()}"""
    bin_=bytearray();views=[];acc=[];meshes=[];ns=[]
    def push(arr,target,ctype,typ,norm=False,mm=False):
        while len(bin_)%4:bin_.append(0)
        views.append(dict(buffer=0,byteOffset=len(bin_),byteLength=arr.nbytes,target=target));bin_.extend(arr.tobytes())
        a=dict(bufferView=len(views)-1,componentType=ctype,count=len(arr) if arr.ndim>1 else arr.size,type=typ)
        if norm:a['normalized']=True
        if mm:a['min']=arr.min(0).tolist();a['max']=arr.max(0).tolist()
        acc.append(a);return len(acc)-1
    for name,g in nodes.items():
        at=dict(POSITION=push(g['P'],34962,5126,'VEC3',mm=True),NORMAL=push(g['N'],34962,5126,'VEC3'),TEXCOORD_0=push(g['U'],34962,5126,'VEC2'),
          COLOR_0=push(g['C'],34962,5121,'VEC4',True),_LAYER=push(g['X'],34962,5121,'VEC4'))
        idx=g['I'].ravel();idx=idx.astype(np.uint16) if len(g['P'])<65536 else idx
        i=push(idx,34963,5123 if idx.dtype==np.uint16 else 5125,'SCALAR')
        meshes.append(dict(name=name,primitives=[dict(attributes=at,indices=i,material=0)]));ns.append(dict(name=name,mesh=len(meshes)-1))
    while len(bin_)%4:bin_.append(0)
    j=dict(asset=dict(version='2.0',generator='city tools/kit.py'),scene=0,scenes=[dict(nodes=list(range(len(ns))))],nodes=ns,meshes=meshes,
      materials=[dict(name='city-array',pbrMetallicRoughness=dict(metallicFactor=0,roughnessFactor=1))],accessors=acc,bufferViews=views,buffers=[dict(byteLength=len(bin_))])
    if extras:j['extras']=extras
    js=json.dumps(j,separators=(',',':')).encode();js+=b' '*(-len(js)%4)
    with open(path,'wb') as f:
        f.write(struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(bin_)));f.write(struct.pack('<II',len(js),0x4E4F534A)+js);f.write(struct.pack('<II',len(bin_),0x004E4942)+bytes(bin_))
