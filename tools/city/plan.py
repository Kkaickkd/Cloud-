"""Urban master plan (deterministic).  python plan.py <rawDir> <cityDir>
writes terrain.glb, roads.glb (raw) and city/layout.json, city/splat.webp"""
import sys,json,math,numpy as np
from shapely.geometry import Polygon,box,LineString,Point,MultiPolygon
from shapely.ops import unary_union
from shapely.strtree import STRtree
from shapely import affinity
from scipy import ndimage as nd
from kit import *
RAW,OUT=sys.argv[1:3];SEED=20261;R=np.random.default_rng(SEED);META=json.load(open(f'{RAW}/meta.json'))
# ------------------------------------------------------------------ roads
SEG=[]   # x0,z0,x1,z1,kind  kind: b boulevard (two carriageways 10.5 + 5 median), s street 13
def V(x,z0,z1,k='s'):SEG.append((x,z0,x,z1,k))
def H(z,x0,x1,k='s'):SEG.append((x0,z,x1,z,k))
WID={'b':26.,'s':13.,'l':10.}
for s in(-1,1):
    V(s*95,-490,832,'b');V(s*245,-285,832);V(s*395,-285,330);V(s*545,-490,832);H(-32,s*95,s*545);V(s*445,330,832,'l');V(s*345,330,832,'l')
V(0,90,832,'b')
for z in(-490,-285,-150,210,330,832):H(z,-545,545)
for z in(450,570,690):H(z,-245,245)
H(90,-545,545,'b')
def spline(p,step=14):
    p=np.array(p,float);q=np.vstack([2*p[0]-p[1],p,2*p[-1]-p[-2]]);o=[]
    for i in range(1,len(q)-2):
        n=max(2,int(np.linalg.norm(q[i+1]-q[i])/step))
        for t in np.linspace(0,1,n,endpoint=False):
            a,b,c,d=q[i-1:i+3];o.append(.5*((2*b)+(c-a)*t+(2*a-5*b+4*c-d)*t*t+(3*b-3*c+d-a)*t**3))
    o.append(q[-2]);return np.array(o)
OUTER={'w':spline([(-545,90),(-640,90),(-790,86),(-960,50),(-1300,120),(-1900,10),(-3300,-160)],22),
 'n':spline([(-95,-490),(-95,-600),(-150,-800),(-70,-1120),(-260,-1700),(-200,-3300)],22),
 's':spline([(0,832),(0,960),(70,1180),(10,1560),(130,2300),(60,3300)],22),
 'ne':spline([(545,-490),(590,-600),(730,-830),(780,-1250),(980,-1900),(1200,-3300)],22),
 'nw':spline([(-545,-285),(-650,-292),(-800,-250),(-868,-120),(-845,10),(-790,86)]),
 'sw':spline([(-545,330),(-650,338),(-790,420),(-830,560),(-760,740),(-640,825),(-545,832)]),
 'se':spline([(545,832),(560,930),(480,1080),(280,1190),(70,1180)]),
 'sww':spline([(-830,560),(-1000,600),(-1400,560),(-2100,760),(-3300,700)],22)}
RB=[(0,330,31),(-545,90,30),(545,90,30)]
def seg_poly(s):x0,z0,x1,z1,k=s;return LineString([(x0,z0),(x1,z1)]).buffer(WID[k]/2,cap_style=3)
roads=unary_union([seg_poly(s) for s in SEG]+[Point(x,z).buffer(WID[k]/2,cap_style=3) for s in SEG for x,z,k in((s[0],s[1],s[4]),(s[2],s[3],s[4]))]+[Point(x,z).buffer(r,64) for x,z,r in RB])
outer=unary_union([LineString(p).buffer(6.5,cap_style=2) for p in OUTER.values()]);allroads=unary_union([roads,outer]).buffer(.01)
CITY=box(-551.5,-496.5,551.5,838.5)
islands=[Point(x,z).buffer(r-13,48) for x,z,r in RB]
allroads=allroads.difference(unary_union(islands))
blocks=[b for b in getattr(CITY.difference(allroads),'geoms',[CITY]) if b.area>700]
blocks=[b.buffer(-5).buffer(5,8) for b in blocks];blocks=[max(getattr(b,'geoms',[b]),key=lambda g:g.area) for b in blocks]
# ------------------------------------------------------------------ coast & terrain height
def coastx(z):
    z=np.asarray(z,float);return 652+26*np.sin(z/210.+.6)+14*np.sin(z/83.)+np.where(z<-190,(-(z+190))*.55+40*np.sin(z/170.),0)*1.+np.where(z>560,(z-560)*.30,0)
def bayx(z):  # flat quay cut at the naval base
    c=coastx(z);w=np.exp(-((np.asarray(z,float)-70)/95.)**4);return c*(1-w)+668*w
def pnoise(x,z,seed):   # vectorised gradient noise, deterministic for a seed
    r=np.random.default_rng(seed);pm=r.permutation(256);pm=np.r_[pm,pm];g=r.random(256)*2*np.pi;gx_,gz_=np.cos(g),np.sin(g)
    xi=np.floor(x).astype(int);zi=np.floor(z).astype(int);u=x-xi;v=z-zi;f=lambda t:t*t*t*(t*(t*6-15)+10);U=f(u);V_=f(v)
    def c(i,j):h=pm[(pm[(xi+i)&255]+zi+j)&255];return gx_[h]*(u-i)+gz_[h]*(v-j)
    return ((c(0,0)*(1-U)+c(1,0)*U)*(1-V_)+(c(0,1)*(1-U)+c(1,1)*U)*V_)*1.5
def fbm(x,z,sc,o=5,seed=1,ridge=False):
    out=np.zeros_like(x);a=1.;t=0
    for i in range(o):
        n=pnoise(x/sc*2**i,z/sc*2**i,seed+i*17);n=(1-np.abs(n))*2-1 if ridge else n;out+=a*n;t+=a;a*=.5
    return out/t
G=10.;E=4000.;gx=np.arange(-E,E+1,G);X,Z=np.meshgrid(gx,gx)
SITES={'iron_mine':(-722,-165),'farms':(-672,505),'water':(-628,212),'radar_west':(-642,22),'radar_north':(30,-560),'radar_south':(66,912),'radar_east':(622,-262),'naval_base':(666,70)}
SATS=[(-1010,-30),(-262,-862),(228,1080),(-960,690),(640,-930),(-110,1230),(40,-1010),(-1120,170),(-430,1010),(-700,-520)]
FL=np.zeros_like(X,bool)
def flat(x0,z0,x1,z1):FL[(X>=x0)&(X<=x1)&(Z>=z0)&(Z<=z1)]=True
flat(-560,-505,560,848)
for n,(x,z) in SITES.items():
    r=80 if n in('iron_mine','farms') else 62 if n!='naval_base' else 70;flat(x-r,z-r*.85,x+r,z+r*.85)
for x,z in SATS:flat(x-62,z-50,x+62,z+50)
for x,z,w,d in((-640,-400,90,70),(-860,330,60,50),(-900,470,60,60),(330,960,190,80),(-250,960,180,70),(-1250,250,80,60)):flat(x-w/2,z-d/2,x+w/2,z+d/2)
d=nd.distance_transform_edt(~FL)*G;amp=np.clip((d-10)/760.,0,1);amp=amp*amp*(3-2*amp)
far=np.clip((np.hypot(X*1.0,Z*.95)-1350)/1400.,0,1);far=far*far*(3-2*far)
hh=amp*(8+15*fbm(X,Z,520,5,3)+7*fbm(X,Z,170,3,8))+amp*far*(270*np.clip(fbm(X,Z,1500,6,21,True)*.8+.42,0,2)**1.7*np.clip((900-X)/1500.,0,1)+20)
hh=np.maximum(hh,amp*1.0*(1+fbm(X,Z,60,2,5)))
# ripples of low dunes close to the city
hh+=np.clip((d-25)/220,0,1)*(2.2+2.4*fbm(X,Z*1.7+X*.35,95,3,30)+3.2*np.maximum(0,fbm(X,Z,330,3,60)))
# roads outside: smooth profile and embed
RH={}
for n,p in OUTER.items():
    q=nd.map_coordinates(hh,[(p[:,1]+E)/G,(p[:,0]+E)/G],order=1,mode='nearest');q=nd.gaussian_filter1d(q,6,mode='nearest');k=np.minimum(1,np.arange(len(q))/9.);q=q*k
    if n in('nw','sw','se'):q=q*np.minimum(1,np.arange(len(q))[::-1]/9.)
    RH[n]=q
RH['nw'][-10:]=RH['nw'][-10:]*np.linspace(1,0,10)+np.interp(0,[0],[0])
# shared junction heights
def road_h(n,x,z):p=OUTER[n];return RH[n][np.argmin(np.hypot(p[:,0]-x,p[:,1]-z))]
for a,b,x,z in(('nw','w',-790,86),('se','s',70,1180),('sww','sw',-830,560)):
    h=road_h(b,x,z);n=len(RH[a]);
    if a=='sww':k=np.clip(1-np.arange(n)/10.,0,1)
    else:k=np.clip(1-np.arange(n)[::-1]/10.,0,1)
    RH[a]=RH[a]*(1-k)+h*k
from scipy.spatial import cKDTree
pp=[];ph=[]
for n,p in OUTER.items():
    s=np.r_[0,np.cumsum(np.hypot(*np.diff(p,axis=0).T))];u=np.arange(0,s[-1],3.);pp.append(np.stack([np.interp(u,s,p[:,0]),np.interp(u,s,p[:,1])],1));ph.append(np.interp(u,s,RH[n]))
pp=np.concatenate(pp);ph=np.concatenate(ph);dd,ii=cKDTree(pp).query(np.stack([X.ravel(),Z.ravel()],1),distance_upper_bound=90);dd=dd.reshape(X.shape);ii=np.minimum(ii,len(ph)-1).reshape(X.shape)
k=np.clip((dd-16)/60.,0,1);k=k*k*(3-2*k);k[~np.isfinite(dd)]=1;hh=np.where(FL,0,hh*k+(1-k)*(ph[ii]-.12))
cx=bayx(Z);s=X-cx;sea=np.clip((s+34)/34.,0,1);sea=sea*sea*(3-2*sea);under=-9*np.clip((s+4)/60.,0,1)
hh=np.where(s>-34,hh*(1-sea)+sea*(-2.6)+under,hh);quay=(np.abs(Z-70)<72)&(X>590)&(X<672);hh=np.where(quay,np.where(X<668,-.15,-7),hh)
# an island / opposite headland so the sea does not end in a line
isl=np.exp(-(((X-2500)/620)**2+((Z+500)/900)**2)**1.5)*(1+.5*fbm(X,Z,400,4,77))*95-14;hh=np.where(X>1500,np.maximum(np.maximum(hh,-9),isl),hh)
def hat(x,z):return nd.map_coordinates(hh,[(np.atleast_1d(np.asarray(z,float))+E)/G,(np.atleast_1d(np.asarray(x,float))+E)/G],order=1,mode='nearest')
# ------------------------------------------------------------------ building placement
game={};fill=[];occ=[];parks=[]
def fp(n,x,z,a=0,w=None,d=None):
    m=META[n];w=w or m['w'];d=d or m['d'];p=box(-w/2,-d/2,w/2,d/2);return affinity.translate(affinity.rotate(p,-math.degrees(a),origin=(0,0)),x,z)
def G_(t,x,z,a=0):
    m=META[t+'3'] if t+'3' in META else META[t];game[t]=[x,z,round(a,4),m['w'],m['d'],m['h']];occ.append(fp(t+'3' if t+'3' in META else t,x,z,a))
def F_(n,x,z,a=0):fill.append([n,round(x,1),round(z,1),round(a,4)]);occ.append(fp(n,x,z,a))
Pi=math.pi;H2=Pi/2
G_('palace',0,-62)
W=[-170,-320,-470];ZA,ZB,ZC,ZD,ZE=-217,-91,27,156,270
G_('hospital',-170,ZB);G_('market',-170,ZC);G_('residential',-170,ZD)
G_('power',-320,ZA);G_('oil_refinery',-472,ZA);G_('tank_factory',-320,ZB);G_('gas_plant',-470,ZB);G_('plastic_factory',-320,ZC);G_('oil',-472,ZC);G_('food_factory',-320,ZD)
G_('air_defense',470,ZA);G_('missile_silo',320,ZA);G_('barracks',320,ZB);G_('missile_storage',472,ZB);G_('equipment_storage',320,ZC)
G_('military_airport',330,-424);G_('civil_airport',-330,-424)
for n,(x,z) in SITES.items():
    if n.startswith('radar'):m=META['radar3'];game[n]=[x,z,0,m['w'],m['d'],m['h']];occ.append(fp('radar3',x,z))
    else:G_(n,x,z)
G_('fuel_station',52,142)
land=[]
for s in(-1,1):
    for i in range(3):
        for j in range(6):land.append([s*395+(i-1)*100.,round(581+(j-2.5)*81.6,1)]);occ.append(fp('emptyplot',*land[-1]))
RWY=[(-323,-338,416,30),(323,-338,416,30)]
for x,z,w,dp in RWY:occ.append(box(x-w/2,z-dp/2,x+w/2,z+dp/2))
for x,z,w,dp in RWY:[occ.append(box(x+q-10,-390,x+q+10,z-dp/2)) for q in(-150,-10,140)]
# civic
civ=[]
def C_(n,x,z,a=0):civ.append([n,round(x,1),round(z,1),round(a,4)]);occ.append(fp(n,x,z,a))
C_('mosque',-50,150);C_('fountain',0,44);C_('monument',0,330);C_('telecom',214,-120);C_('stadium',0,-428);fill.append(civ.pop())
for x in(-1,1):C_('pavilion',x*160+ (0),272)
# downtown towers framing the palace
for n,x,z in(('of_spire',-54,-246),('of_stage',0,-244),('of_round',54,-246),('of_blue',-54,-190),('of_silver',52,-190),
 ('of_twin',-198,-246),('of_curve',-136,-248),('of_dark',-210,-188),('of_grid',-150,-188),
 ('of_beige',136,-246),('of_twin',198,-246),('of_blue',134,-190),('of_curve',192,-190),
 ('of_grid',-52,-318),('of_beige',0,-318),('of_silver',52,-318),
 ('campus',152,-92),('mid_stone',138,0),('mid_brown',200,0),('of_silver',134,48),('of_dark',204,48),('school',148,150)):F_(n,x,z)
F_('mid_stone',212,-60,0)
for x,z,a in((52,190,Pi),(52,232,0),(-52,232,0),(52,300,Pi),(-52,300,Pi)):F_('rowshops',x,z,a)
# industrial / military fillers
for n,x,z,a in(('logistics',-470,158,0),('warehouse',-320,268,0),('tankfarm',-470,268,0),('warehouse',470,268,0),('warehouse',472,0,0),('warehouse',320,268,0),('solarfarm',-700,-430,0),('warehouse',472,52,Pi)):F_(n,x,z,a)
YARD=[(320,156,112,82),(470,156,112,82)]     # motor pool / training ground
for x,z,w,dp in YARD:occ.append(box(x-w/2,z-dp/2,x+w/2,z+dp/2))
APRON=[(172,-415,104,92),(488,-415,96,92),(-172,-415,104,92),(-488,-415,96,92)]
for x,z,w,dp in APRON:occ.append(box(x-w/2,z-dp/2,x+w/2,z+dp/2))
PARKS=[(-170,270,120,92),(170,270,120,92),(-54,390,60,88),(54,630,60,88)]
for x,z,w,dp in PARKS:parks.append(box(x-w/2,z-dp/2,x+w/2,z+dp/2));occ.append(parks[-1])
occ.append(box(-75,2,75,76));parks.append(box(-75,2,75,76))
# residential south: packed along the streets
def pack(bl,names,margin=5.,tries=1):
    inn=bl.buffer(-7.5);x0,z0,x1,z1=bl.bounds
    for name in names:
        best=None
        for a in(0,Pi):
            m=META[name]
            for zc in((z0+8+m['d']/2,Pi),(z1-8-m['d']/2,0.)):
                for xc in np.arange(x0+8+m['w']/2,x1-8-m['w']/2+.1,4):
                    if zc[1]!=a:continue
                    p=fp(name,xc,zc[0],a)
                    if inn.contains(p) and not any(p.distance(o)<margin for o in occ if o.distance(p)<margin+1):
                        c=abs(xc-(x0+x1)/2);
                        if best is None or c>best[0]:best=(c,xc,zc[0],a)
        if best:F_(name,*best[1:])
resi=[b for b in blocks if abs(b.centroid.x)<245 and b.centroid.y>332]
pool=['ap_cream','ap_white','res_a','ap_brick','villas_a','res_b','ap_white','rowshops','res_c','ap_cream','villas_b','ap_brick','mid_brown','school']
for i,b in enumerate(sorted(resi,key=lambda b:(round(b.centroid.y/20),b.centroid.x))):
    q=list(R.permutation(pool));q=(['villas_a','villas_b','villas_a','villas_b'] if (i%4==1 and abs(b.centroid.x)>100) else [])+q
    pack(b,[n for n in q for _ in range(2)])
# suburbs that fade into the landscape
occ+=[box(x-52,z-40,x+52,z+40) for x,z in SATS]
def scatter(cx,cz,w,dp,names,n,seed):
    r=np.random.default_rng(seed)
    for _ in range(n*14):
        if n<=0:break
        nm=names[int(r.integers(len(names)))];x=cx+(r.random()-.5)*w;z=cz+(r.random()-.5)*dp;a=[0,Pi,0,H2][int(r.integers(4))];p=fp(nm,x,z,a)
        if p.distance(allroads)<5 or any(p.distance(o)<9 for o in occ if o.distance(p)<10):continue
        if x+40>float(bayx(z))-45:continue
        c=np.array(p.exterior.coords);hs=hat(c[:,0],c[:,1])
        if hs.max()-hs.min()>3.2:continue
        F_(nm,x,z,a);n-=1
scatter(330,975,330,190,['villas_a','villas_b','ap_cream','rowshops'],9,1);scatter(-250,960,340,170,['villas_a','villas_b','ap_brick'],8,2);scatter(-660,-420,130,130,['warehouse','solarfarm'],1,3)
scatter(-900,330,220,240,['villas_a','villas_b','warehouse','solarfarm'],4,4);scatter(-640,-600,300,150,['warehouse','solarfarm','tankfarm'],4,5);scatter(-250,-640,260,150,['villas_a','villas_b','ap_white'],5,6)
scatter(260,-620,340,170,['warehouse','villas_b','logistics','ap_brick'],6,7);scatter(-1300,250,300,200,['solarfarm','warehouse','villas_a'],4,8);scatter(60,1500,420,260,['villas_a','villas_b'],5,9);scatter(-90,-1200,420,300,['villas_a','warehouse','villas_b'],5,10);scatter(-620,960,240,160,['villas_b','solarfarm'],3,11)
def ground_y(x,z):return round(float(hat(x,z)[0]),2)
fill=[[*f,ground_y(f[1],f[2])] for f in fill]
sats=[[x,z] for x,z in SATS]
# ------------------------------------------------------------------ crop fields (ground decals)
fields=[]
rf=np.random.default_rng(9)
for x,z,w,dp in((-672,395,120,66),(-768,520,52,150),(-900,640,0,0),(-600,640,86,120),(-700,640,86,110),(-600,745,90,60),(-905,430,110,90),(-1010,480,80,120),(-930,200,120,90),(-1060,290,110,80)):
    if w:
        p=box(x-w/2,z-dp/2,x+w/2,z+dp/2).difference(allroads.buffer(7)).difference(unary_union(occ).buffer(4))
        for g in getattr(p,'geoms',[p]):
            if g.area>900:fields.append((g,int(rf.integers(0,5))))
# ------------------------------------------------------------------ meshes: roads
m=M(0);RD=Mt('road2',(1,1,1));AS=Mt('asphalt',scale=12);SW=Mt('sidewalk',(1.12,1.1,1.05));KB=Mt('concrete',(1.05,1.05,1.03));ZB=Mt('zebra');TL=Mt('tiles',(1.02,1.0,.96))
def poly3(p,y,mt,hs=None):
    import mapbox_earcut as ec
    for g in getattr(p,'geoms',[p]):
        if g.geom_type!='Polygon' or g.area<.5:continue
        m.poly(np.array(g.exterior.coords)[:-1],y,mt,holes=[np.array(h.coords)[:-1] for h in g.interiors])
def cut(p,cell=170):   # tile large polygons so culling works
    x0,z0,x1,z1=p.bounds;o=[]
    for i in np.arange(math.floor(x0/cell),math.ceil(x1/cell)):
        for j in np.arange(math.floor(z0/cell),math.ceil(z1/cell)):
            q=p.intersection(box(i*cell,j*cell,(i+1)*cell,(j+1)*cell))
            if not q.is_empty:o.append(q)
    return o
cityroads=allroads.intersection(CITY.buffer(14));
for q in cut(cityroads):poly3(q,.05,AS)
# marked ribbons between junctions
def junctions(seg):
    x0,z0,x1,z1,k=seg;L=math.hypot(x1-x0,z1-z0);ux,uz=(x1-x0)/L,(z1-z0)/L;c=[]
    for o in SEG:
        if o is seg:continue
        a,b,c0,d0,k2=o;ver=abs(a-c0)<1e-6
        if (abs(ux)>.5)==(not ver):continue
        s=(a-x0)*ux if ver else (b-z0)*uz;t=(z0 if ver else x0);lo,hi=(min(b,d0),max(b,d0)) if ver else (min(a,c0),max(a,c0))
        if lo-7<=t<=hi+7 and -7<=s<=L+7:c.append((s,WID[k2]/2,(lo+3<t<hi-3)))
    for x,z,r in RB:
        s=(x-x0)*ux+(z-z0)*uz;q=abs((x-x0)*uz-(z-z0)*ux)
        if q<1 and -r<s<L+r:c=[e for e in c if abs(e[0]-s)>r+4]+[(s,r-2,True)]
    return L,ux,uz,sorted(c)
lanes=[];poles=[];stree=[];nodes={};tl=[]
def nid(x,z):k=(round(x),round(z));return nodes.setdefault(k,len(nodes))
def rib(x,z,ux,uz,s0,s1,off,w,mt,y=.075,flip=False):
    n=max(1,int((s1-s0)/60));rx,rz=-uz,ux
    for i in range(n):
        a=s0+(s1-s0)*i/n;b=s0+(s1-s0)*(i+1)/n;P=lambda s,o:(x+ux*s+rx*o,y,z+uz*s+rz*o);l=(b-a)/mt.scale
        q=(P(a,off-w/2),P(a,off+w/2),P(b,off+w/2),P(b,off-w/2));m.quad(*q,mt,uv=(0,w/mt.scale if mt is not RD else 1,-a/mt.scale,-b/mt.scale),sub=1e9)
        nrm=np.cross(np.subtract(q[1],q[0]),np.subtract(q[3],q[0]))
        assert nrm[1]>0
for seg in SEG:
    x0,z0,x1,z1,k=seg;L,ux,uz,J=junctions(seg);w=WID[k];rx,rz=-uz,ux;pr=[(-1e3,0,False)]+J+[(1e6,0,False)];spans=[]
    cur=0.
    for s,h,th in J:
        if s-h-3.2>cur+4:spans.append((max(cur,0),s-h-3.2))
        cur=max(cur,s+h+3.2)
    if cur<L-4:spans.append((cur,L))
    for a,b in spans:
        if k=='b':
            for o in(-7.75,7.75):rib(x0,z0,ux,uz,a,b,o,10.5,RD)
            mid=LineString([(x0+ux*(a+2),z0+uz*(a+2)),(x0+ux*(b-2),z0+uz*(b-2))]).buffer(2.2,cap_style=1);mp=np.array(mid.exterior.coords)[:-1];m.prism(mp,.05,.17,KB,cap=False,sub=False);[poly3(q,.23,GRASS) for q in cut(mid.buffer(-.35),120)]
            poly3(mid.difference(mid.buffer(-.35)),.22,KB)
            for q in np.arange(a+8,b-6,13.):stree.append((x0+ux*q,z0+uz*q,'m'))
            for q in np.arange(a+14.5,b-6,39.):poles.append((x0+ux*q,z0+uz*q,math.atan2(-uz,ux),2))
        else:
            rib(x0,z0,ux,uz,a,b,0,w-1.,RD)
            sg=1
            for q in np.arange(a+9,b-4,34.):poles.append((x0+ux*q+rx*sg*(w/2+1.),z0+uz*q+rz*sg*(w/2+1.),math.atan2(-uz,ux)+(Pi if sg>0 else 0),1));sg=-sg
        # zebra crossings at both ends
        for e,dr in((a,1),(b,-1)):
            if b-a<30:continue
            c=e-dr*0.2
            if (e==a and a<1) or (e==b and b>L-1):continue
            rr=[(-7.75,10)] +[(7.75,10)] if k=='b' else [(0,w-1.6)]
            for o,wd in rr:
                P=lambda s,o_:(x0+ux*s+rx*o_,.095,z0+uz*s+rz*o_);s0,s1=(c-1.6-1.2*dr,c+1.6-1.2*dr);m.quad(P(s0,o-wd/2),P(s0,o+wd/2),P(s1,o+wd/2),P(s1,o-wd/2),ZB,uv=(0,wd/6.,0,-1),sub=1e9)
    # traffic lanes (right-hand traffic)
    for dr in(1,-1):
        for o in((5.3,10.2) if k=='b' else (3.1,) if k=='s' else ()):
            pts=[];nd_=[];s=0.
            ss=[0,L] if dr>0 else [L,0];path=[]
            evs=[]
            for (sj,hj,th) in(J if dr>0 else J[::-1]):
                isrb=any(math.hypot(x0+ux*sj-x,z0+uz*sj-z)<2 for x,z,r in RB)
                evs.append((sj,hj,th,isrb))
            # heading h=(ux,uz)*dr ; right side vector for x right,z down seen from above: (-uz,ux)*dr
            rrx,rrz=-uz*dr,ux*dr;pt=lambda q:(x0+ux*q+rrx*o,z0+uz*q+rrz*o)
            path.append(pt(ss[0]))
            for sj,hj,th,isrb in evs:
                if isrb and 40<sj<L-40:
                    cxr,czr=x0+ux*sj,z0+uz*sj;rad=hj-3.5-(o-5.3)*.7;q0=math.sqrt(rad**2-o**2);e=pt(sj-dr*q0);a0=math.atan2(e[1]-czr,e[0]-cxr);f=pt(sj+dr*q0);a1=math.atan2(f[1]-czr,f[0]-cxr)
                    # counter-clockwise seen from above (z down) => decreasing angle
                    while a1>a0:a1-=2*Pi
                    path.append(pt(sj-dr*(q0+9)))
                    for t in np.linspace(a0,a1,12):path.append((cxr+rad*math.cos(t),czr+rad*math.sin(t)))
                    path.append(pt(sj+dr*(q0+9)))
            path.append(pt(ss[1]));pa=np.array(path);cs=np.r_[0,np.cumsum(np.hypot(*np.diff(pa,axis=0).T))]
            stops=[]
            for sj,hj,th,isrb in evs:
                jx,jz=x0+ux*sj,z0+uz*sj
                if isrb or not(6<sj<L-6):continue
                # position along path of the stop line
                p=np.array(pt(sj-dr*(hj+5)));q=np.hypot(*(pa-p).T);i=int(np.argmin([np.hypot(*(p-(pa[i]+(pa[i+1]-pa[i])*np.clip(np.dot(p-pa[i],pa[i+1]-pa[i])/max(1e-6,np.dot(pa[i+1]-pa[i],pa[i+1]-pa[i])),0,1)))) for i in range(len(pa)-1)]));t=np.linalg.norm(p-pa[i])
                stops.append([round(float(cs[i]+t),1),nid(jx,jz),0 if abs(ux)>.5 else 1])
            lanes.append(dict(p=[round(float(v),1) for v in pa.ravel()],s=stops,v=13.5 if k=='b' else 11,b=1 if k=='b' else 0))
for (jx,jz),i in nodes.items():
    ks=[s[4] for s in SEG if (abs(s[0]-s[2])<1 and abs(s[0]-jx)<1 and min(s[1],s[3])-1<=jz<=max(s[1],s[3])+1) or (abs(s[1]-s[3])<1 and abs(s[1]-jz)<1 and min(s[0],s[2])-1<=jx<=max(s[0],s[2])+1)]
    if len(ks)>=2:tl.append([jx,jz,13 if 'b' in ks else 7.6])
# outer roads
for n,p in OUTER.items():
    q=p;h=RH[n];t=np.gradient(q,axis=0);t/=np.linalg.norm(t,axis=1,keepdims=True);r=np.stack([-t[:,1],t[:,0]],1);s=np.r_[0,np.cumsum(np.hypot(*np.diff(q,axis=0).T))];y=h+.10+np.clip((np.hypot(q[:,0],q[:,1])-1150)/900,0,1)*3.4
    for i in range(len(q)-1):
        A,B=q[i],q[i+1];a=(A[0]+r[i,0]*6,y[i],A[1]+r[i,1]*6);b=(A[0]-r[i,0]*6,y[i],A[1]-r[i,1]*6);c=(B[0]-r[i+1,0]*6,y[i+1],B[1]-r[i+1,1]*6);dd_=(B[0]+r[i+1,0]*6,y[i+1],B[1]+r[i+1,1]*6);m.quad(b,a,dd_,c,RD,uv=(0,1,-s[i]/12,-s[i+1]/12),sub=1e9)
    for dr in(1,-1):
        pa=q+r*dr*3.;hh_=y.copy();
        if dr<0:pa=pa[::-1];hh_=hh_[::-1]
        keep=np.hypot(pa[:,0],pa[:,1])<1750;pa=pa[keep];hh_=hh_[keep];lanes.append(dict(p=[round(float(v),1) for v in pa.ravel()],h=[round(float(v),2) for v in hh_],s=[],v=19,b=0))
# sidewalks around every block + interior paving by district
def district(b):
    x,z=b.centroid.x,b.centroid.y
    if abs(x)<92 and -150<z<92:return 'gov'
    if z<-288:return 'air' if abs(x)>95 else 'cbd'
    if abs(x)<245 and z<92:return 'cbd'
    if x<-245 and z<332:return 'ind'
    if x>245 and z<332:return 'mil'
    if abs(x)>245:return 'land'
    return 'res'
for b in blocks:
    k=district(b);wd=4.2 if k in('gov','cbd','res') else 3.;inn=b.buffer(-wd,join_style=1);ring_=b.difference(inn);m.prism(np.array(b.exterior.coords)[:-1],.0,.17,KB,cap=False,sub=False)
    kb=b.difference(b.buffer(-.32));poly3(kb,.172,KB);
    for q in cut(b.buffer(-.32).difference(inn),120):poly3(q,.17,SW)
    if k in('cbd','gov'):
        for q in cut(inn,60):poly3(q,.15,TL)
for i in islands:m.prism(np.array(i.exterior.coords)[:-1],.0,.25,KB,cap=False,sub=False);poly3(i.difference(i.buffer(-.4)),.25,KB);poly3(i.buffer(-.4),.24,GRASS)
poly3(box(-73,3,73,78),.19,PLAZA)
for x,z,w,dp in RWY:
    n=6
    for i in range(n):x0=x-w/2+w*i/n;x1=x0+w/n;m.quad((x0,.09,z-dp/2),(x0,.09,z+dp/2),(x1,.09,z+dp/2),(x1,.09,z-dp/2),Mt('runway'),uv=(0,1,-i*w/n/36,-(i+1)*w/n/36),sub=1e9) if False else m.quad((x0,.09,z+dp/2),(x1,.09,z+dp/2),(x1,.09,z-dp/2),(x0,.09,z-dp/2),Mt('asphalt',scale=12),sub=1e9)
    for q in np.arange(-w/2+26,w/2-20,24):m.rect(x+q+6,z,12,.9,.11,LINE,sub=1e9)
    for e in(-1,1):
        for q in range(8):m.rect(x+e*(w/2-9),z-11.4+q*3.25,11,1.5,.11,LINE,sub=1e9)
        for q in(-4,4):m.rect(x+e*(w/2-48),z+q*1.2,14,2.4,.11,LINE,sub=1e9)
    for q in(-1,1):m.rect(x,z+q*(dp/2-1),w-4,.5,.11,LINE,sub=1e9)
    s=1 if x>0 else -1
    for q in(-150,-10,140):m.rect(x+q,-370.5+0,16,36,.10,Mt('asphalt',(1.15,1.15,1.15),scale=12),sub=1e9);m.rect(x+q,-370.5,.4,36,.12,LINEY,sub=1e9)
for x,z,w,dp in APRON:m.rect(x,z,w,dp,.10,Mt('panel',(1.02,1.0,.95),scale=14),sub=30);m.rect(x,z+dp/2+7,16,14.5+16,.10,Mt('asphalt',(1.15,1.15,1.15),scale=12),sub=1e9)
# park paths
for p in parks[:4]:
    x0,z0,x1,z1=p.bounds;cx_,cz_=(x0+x1)/2,(z0+z1)/2;PT=Mt('path',(1.15,1.1,1.02));e=[]
    a,b_=(x1-x0)/2,(z1-z0)/2;t=np.linspace(0,2*Pi,60);e=[LineString([(cx_+a*.72*math.cos(q),cz_+b_*.70*math.sin(q)) for q in t]).buffer(1.7),LineString([(x0,cz_-b_*.1),(cx_-a*.3,cz_+b_*.12),(cx_+a*.3,cz_-b_*.12),(x1,cz_+b_*.1)]).buffer(1.6),LineString([(cx_+a*.1,z0),(cx_-a*.06,cz_),(cx_+a*.08,z1)]).buffer(1.6),Point(cx_,cz_).buffer(12)]
    poly3(unary_union(e).intersection(p),.1,PT)
    if a>40:
        lk=Polygon([(cx_-a*.30+a*.24*math.cos(q)*(1+.18*math.sin(3*q)),cz_+b_*.42+b_*.22*math.sin(q)*(1+.15*math.cos(2*q))) for q in np.linspace(0,2*Pi,40)[:-1]]);poly3(lk.buffer(1.3),.12,Mt('sand'));poly3(lk,.14,Mt('paint',hexc('#1d525c'),rough=.07,metal=.25))
for x,z,w,dp in YARD:
    m.rect(x,z,w,dp,.12,Mt('panel',(.92,.90,.84),scale=14),sub=30)
    for r_ in range(4):
        zz=z-dp/2+12.5+r_*19;m.rect(x,zz-7.6,w-6,.25,.15,LINE,sub=1e9)
        for c_ in range(10):m.rect(x-w/2+3.8+c_*11.6,zz,.25,15,.15,LINE,sub=1e9)
for g,i in fields:
    for q in cut(g,120):
        hs=np.max(hat(*np.array(q.convex_hull.exterior.coords).T)) if q.geom_type=='Polygon' else 0
        poly3(q,float(hs)+.12,Mt('field',[(1.0,1.05,.9),(1.25,1.15,.7),(.8,.95,.75),(1.4,1.25,.75),(.95,1.2,.8)][i],scale=13))
P,N,U,C,XX,I=m.merged();print('roads tris',len(I));U0=U.copy()
# wrap uv close to origin (16 bit) per triangle island: shift by integer tiles of each tile-chunk
ctr=P[I].mean(1);tx=np.floor((ctr[:,0]+4000)/420).astype(int);tz=np.floor((ctr[:,2]+4000)/420).astype(int);key=tx*100+tz
def sub_mesh(P,N,U,C,X,I,mask):
    t=I[mask];u,inv=np.unique(t,return_inverse=True);p=dict(P=P[u],N=N[u],U=U[u],C=C[u],X=X[u],I=inv.reshape(-1,3));tri=p['I'];return p
nodes_g={}
for k_ in np.unique(key):
    s=sub_mesh(P,N,U,C,XX,I,key==k_);
    # connected-island uv offset
    from scipy.sparse import coo_matrix;from scipy.sparse.csgraph import connected_components
    t=s['I'];n=len(s['P']);g=coo_matrix((np.ones(len(t)*2),(np.r_[t[:,0],t[:,0]],np.r_[t[:,1],t[:,2]])),(n,n));_,lb=connected_components(g,False)
    mn=np.full((lb.max()+1,2),1e9);mx_=-mn;np.minimum.at(mn,lb,s['U']);np.maximum.at(mx_,lb,s['U']);s['U']=s['U']-np.round((mn[lb]+mx_[lb])/2);bad=np.abs(s['U']).max(1)>31.9;print('uv over',k_,{LAYERS[int(l)]:int((s['X'][bad][:,0]==l).sum()) for l in np.unique(s['X'][bad][:,0])}) if bad.any() else None
    c=np.concatenate([np.clip(s['C']/1.6,0,1)**(1/2.2),np.ones((n,1))],1);P_,N_,U_,C_2,X_,I_=weld(s['P'],s['N'],s['U'],c,s['X'],s['I'])
    nodes_g[f'r{k_}']=dict(P=P_.astype(np.float32),N=N_.astype(np.float32),U=U_.astype(np.float32),C=(C_2*255+.5).astype(np.uint8),X=np.clip(X_+.5,0,255).astype(np.uint8),I=I_.astype(np.uint32))
print('uv max',max(np.abs(g['U']).max() for g in nodes_g.values()));write_glb(f'{RAW}/roads.glb',nodes_g)
# ------------------------------------------------------------------ terrain mesh: warped grid, finer near city edge / coast
def axis(extra):
    a=list(np.arange(-560,561,70.))+[v for v in np.arange(560,1300,20.)]+[-v for v in np.arange(560,1300,24.)]+[s*v for s in(1,-1) for v in np.arange(1300,2200,60.)]+[s*v for s in(1,-1) for v in np.arange(2200,4001,120.)]+extra;return np.unique(np.round(a,1))
ax=axis([v for v in np.arange(586,730,9.)]+[-722+q for q in(-67.5,-63,25,30)]);az=axis([-165+q for q in(-56.5,-52,30,34.5)]+[-560-20*i for i in range(1,6)]+[-2,142,-10,150,0]+[v for v in np.arange(-520,900,14.)]);XX_,ZZ_=np.meshgrid(ax,az);Y=hat(XX_.ravel(),ZZ_.ravel()).reshape(XX_.shape);mx_,mz_=SITES['iron_mine'];Y[(XX_>=mx_-63.1)&(XX_<=mx_+25.1)&(ZZ_>=mz_-52.1)&(ZZ_<=mz_+30.1)]=-42
gz_,gx_=np.gradient(hh,G);nx=-nd.map_coordinates(nd.gaussian_filter(gx_,1),[(ZZ_+E)/G,(XX_+E)/G],order=1);nz=-nd.map_coordinates(nd.gaussian_filter(gz_,1),[(ZZ_+E)/G,(XX_+E)/G],order=1);nn=np.stack([nx,np.ones_like(nx),nz],2);nn/=np.linalg.norm(nn,axis=2,keepdims=True)
Wd=len(ax);j,i=np.meshgrid(np.arange(len(az)-1),np.arange(Wd-1),indexing='ij');o=(j*Wd+i).ravel();T=np.concatenate([np.stack([o,o+Wd,o+Wd+1],1),np.stack([o,o+Wd+1,o+1],1)]);VP=np.stack([XX_.ravel(),Y.ravel(),ZZ_.ravel()],1);VN=nn.reshape(-1,3)
# drop deep-sea cells far from shore
ys=VP[T][:,:,1].max(1);T=T[ys>-8.5];c=VP[T].mean(1)
# decimate flat areas through blender-free vertex clustering is unnecessary: the grid is already adaptive
key=(np.digitize(c[:,0],[-1300,-560,560,1300]))*10+np.digitize(c[:,2],[-1300,-500,170,848,1300]);tn={}
for k_ in np.unique(key):
    u,inv=np.unique(T[key==k_],return_inverse=True);n=len(u);tn[f't{k_}']=dict(P=VP[u].astype(np.float32),N=VN[u].astype(np.float32),U=np.zeros((n,2),np.float32),C=np.full((n,4),255,np.uint8),X=np.zeros((n,4),np.uint8),I=inv.reshape(-1,3).astype(np.uint32))
write_glb(f'{RAW}/terrain.glb',tn);print('terrain tris',len(T))
# ------------------------------------------------------------------ splat map
from PIL import Image,ImageDraw
SW0=1400.;SN=1536;px=lambda v:(np.asarray(v)+SW0)/(2*SW0)*SN
ch=[Image.new('L',(SN,SN),0) for _ in range(4)];dr=[ImageDraw.Draw(c) for c in ch]
def paint(c,p,v):
    for g in getattr(p,'geoms',[p]):
        if g.geom_type=='Polygon':dr[c].polygon([tuple(q) for q in px(np.array(g.exterior.coords))],fill=int(v*255))
for b in blocks:
    k=district(b)
    if k in('res','cbd'):paint(0,b,.95)
    elif k=='ind':paint(2,b,.62)
    elif k=='air':paint(0,b,.62)
    elif k=='mil':paint(2,b,.25);
for p in parks[:4]:paint(0,p,1.);paint(2,p,0)
for nme,rr in(('farms',90),('water',70)):x,z=SITES[nme];paint(0,Point(x,z).buffer(rr),.8)
for x,z in SATS:paint(0,Point(x,z).buffer(66),.8)
for f in fill:
    if f[0].startswith('villas'):paint(0,fp(f[0],f[1],f[2],f[3]).buffer(12),.85)
paint(1,Point(*SITES['iron_mine']).buffer(60).union(fp('iron_mine3',*SITES['iron_mine']).buffer(9)),.85)
for g,_ in fields:paint(1,g.buffer(3),.9);paint(0,g.buffer(3),0)
gr=np.asarray(ch[0]).astype(np.float32)/255
sx,sz=np.meshgrid((np.arange(SN)+.5)/SN*2*SW0-SW0,(np.arange(SN)+.5)/SN*2*SW0-SW0);nz1=fbm(sx,sz,140,4,41);
veg=np.clip((nz1-.18)*2.2,0,.55)*(~nd.binary_dilation(np.asarray(ch[2])>10,iterations=2));dcity=np.maximum(np.abs(sx)-560,np.maximum(sz-848,-500-sz));veg=np.where(dcity>0,veg*np.clip(1-dcity/900,0,1),0);gr=np.maximum(nd.gaussian_filter(gr,1.6),veg)
sl=nd.gaussian_filter(np.asarray(ch[1]).astype(np.float32)/255,2.5);gv=nd.gaussian_filter(np.asarray(ch[2]).astype(np.float32)/255,2.);
verge=Image.new('L',(SN,SN),0);dv=ImageDraw.Draw(verge)
for g in getattr(outer.buffer(4),'geoms',[outer.buffer(4)]):dv.polygon([tuple(q) for q in px(np.array(g.exterior.coords))],fill=200)
gv=np.maximum(gv,nd.gaussian_filter(np.asarray(verge).astype(np.float32)/255,1.4))
ao=Image.new('L',(SN,SN),0);da=ImageDraw.Draw(ao)
for p in occ:da.polygon([tuple(q) for q in px(np.array(p.exterior.coords))],fill=170) if not p.contains(Point(666,70)) else None
ao=nd.gaussian_filter(np.asarray(ao).astype(np.float32)/255,2.6)
hs=hat(sx.ravel(),sz.ravel()).reshape(sx.shape);shallow=np.clip(1-(-1.6-hs)/6.,0,1);A=np.where(hs<-1.7,shallow,ao);
for q in(gr,sl,gv):q[hs<-1.2]=0
edge=np.minimum.reduce([sx+SW0,SW0-sx,sz+SW0,SW0-sz]);ef=np.clip(edge/120,0,1)
S=np.stack([gr*ef,sl*ef,gv*ef,np.where(hs<-1.7,A,A*ef)],2);Image.fromarray((np.clip(S,0,1)*255).astype(np.uint8),'RGBA').save(f'{OUT}/splat.webp',lossless=True,exact=True,method=4)
# ------------------------------------------------------------------ vegetation & furniture
tree={n:[] for n in('tree_a','tree_b','tree_c','tree_d','palm_a','palm_b','shrub_a','shrub_b','hedge')};tr=np.random.default_rng(77)
hard=unary_union([allroads]+occ[:]);ST=STRtree(occ)
def free(x,z,r=2.2):
    p=Point(x,z);return not any(occ[i].distance(p)<r for i in ST.query(p.buffer(r+.1)))
def T_(n,x,z,s=1.,y=None):tree[n].append([round(x,1),round(z,1),round(float(tr.random()*6.28),2),round(s*(.84+.34*tr.random()),2),ground_y(x,z) if y is None else y])
for x,z,k in stree:T_('palm_a' if abs(x)<100 else 'palm_b',x,z,.95,.2)
for b in blocks:
    k=district(b);ln=b.buffer(-2.4).exterior;st={'gov':14,'cbd':13,'res':12,'mil':26,'ind':22,'air':34,'land':20}[k]
    for s in np.arange(4,ln.length-4,st):
        q=ln.interpolate(s)
        if free(q.x,q.y,1.6):T_({'gov':'palm_a','cbd':['tree_b','palm_b'][int(s/st)%2],'res':['tree_a','tree_b','tree_d'][int(s/st)%3],'mil':'palm_b','ind':'tree_d','air':'shrub_a','land':'tree_d'}[k],q.x,q.y,.78 if k!='gov' else .95,.17)
    # gardens
    n={'res':int(b.area/330),'cbd':int(b.area/520),'gov':0,'mil':int(b.area/900),'ind':int(b.area/800),'air':int(b.area/1500),'land':0}[k];x0,z0,x1,z1=b.bounds;inn=b.buffer(-7)
    for _ in range(n*3):
        if n<=0:break
        x=x0+(x1-x0)*tr.random();z=z0+(z1-z0)*tr.random()
        if inn.contains(Point(x,z)) and free(x,z,2.6):
            nm=['tree_a','tree_b','tree_c','shrub_a','shrub_b','tree_d'][int(tr.integers(6))] if k in('res','cbd') else ['shrub_a','palm_b','tree_d'][int(tr.integers(3))] if k!='air' else 'shrub_a';T_(nm,x,z,1.,.1);n-=1
for pi_,p in enumerate(parks[:4]):
    x0,z0,x1,z1=p.bounds;c=((x0+x1)/2,(z0+z1)/2)
    for _ in range(int(p.area/62)):
        x=x0+(x1-x0)*tr.random();z=z0+(z1-z0)*tr.random();u,v=(x-c[0])/((x1-x0)/2),(z-c[1])/((z1-z0)/2);r=math.hypot(u,v)
        if .62<r<.82 or math.hypot(x-c[0],z-c[1])<14 or abs(v)<.16 or abs(u)<.09:continue
        if (x1-x0)>80 and (u+.30)**2/.075+(v-.42)**2/.065<1.25:continue
        T_(['tree_a','tree_c','tree_b','shrub_b','palm_a','tree_d'][int(tr.integers(6))],x,z,1.05,.05)
for s in(-1,1):
    for i in range(5):T_('palm_a',s*(26+i*10),9,1.,.2);T_('palm_a',s*(26+i*10),72,1.,.2);T_('hedge',s*(30+i*8),14,1.,.2)
# corniche palms and suburb greenery
for z in np.arange(-190,880,15.):
    x=float(bayx(z))-52
    if free(x,z,3) and not Point(x,z).within(allroads.buffer(3)) and not(-10<z<150):T_('palm_a',x+4*tr.random(),z,1.)
for _ in range(5200):
    a=tr.random()*6.28;r=560+1500*tr.random()**1.7;x=r*math.cos(a)*1.05;z=170+r*math.sin(a)*1.15
    if abs(x)<556 and -500<z<842:continue
    if x>float(bayx(z))-40:continue
    i_=int((z+SW0)/(2*SW0)*SN);j_=int((x+SW0)/(2*SW0)*SN);g_=gr[i_,j_] if 0<=i_<SN and 0<=j_<SN else 0
    if tr.random()>.10+g_*1.5:continue
    if not free(x,z,4) or Point(x,z).distance(allroads)<5:continue
    T_(['tree_d','tree_b','shrub_a','palm_b','tree_a'][int(tr.integers(5))] if g_>.25 else ['shrub_a','tree_d','shrub_a'][int(tr.integers(3))],x,z,1.)
for x,z in SATS:
    for i in range(16):a=i/16*6.28;T_(['tree_a','palm_b','tree_d'][i%3],x+60*math.cos(a),z+47*math.sin(a),1.)
rocks=[]
for _ in range(900):
    a=tr.random()*6.28;r=640+1500*tr.random();x,z=r*math.cos(a),170+r*math.sin(a)
    if x>float(bayx(z))-20 or not free(x,z,6) or Point(x,z).distance(allroads)<9 or (abs(x)<560 and -505<z<845):continue
    if len(rocks)<230:rocks.append(['rock_a' if tr.random()<.6 else 'rock_b',round(x,1),round(z,1),round(float(tr.random()*6.28),2),round(.6+1.8*tr.random()**2,2),ground_y(x,z)])
pol=[[round(x,1),round(z,1),round(a,3),k] for x,z,a,k in poles if True]
pyl=[]
for i in range(12):
    x=-640-i*150;z=-360-40*math.sin(i*.6)
    if i==0:x,z=-600,-250
    pyl.append([round(x,1),round(z,1),ground_y(x,z)])
furn=[]
for b in blocks:
    k=district(b);ln=b.buffer(-3).exterior
    if k in('res','cbd'):
        for s in np.arange(30,ln.length,97):
            q=ln.interpolate(s);q2=ln.interpolate(s+1);a=math.atan2(-(q2.y-q.y),q2.x-q.x);cx_,cz_=b.centroid.x,b.centroid.y;furn.append(['busstop' if int(s)%2 else 'bench',round(q.x,1),round(q.y,1),round(a,2)])
bb=[[-20,858,0],[-560,120,H2],[520,-505,0],[560,130,-H2],[-120,-505,0]]
# parked vehicles near yards
parked=[]
def PK(n,x,z,a,c=-1):parked.append([n,round(x,1),round(z,1),round(a,3),c])
for i,(x,z,w,dp) in enumerate(YARD):
    for r_ in range(4):
        for c_ in range(9):PK('v',x-w/2+9.6+c_*11.6,z-dp/2+12.5+r_*19,H2+Pi)
for x,z in((-170-46*1,ZC+29),):pass
stacks={}
for t in game:
    base='radar' if t.startswith('radar') else t
    for lv in(1,2,3):
        for mk in META.get(f'{base}{lv}',{}).get('marks',[]):stacks.setdefault(t,[]).append(mk+[lv])
layout=dict(v=1,stacks=stacks,satY=[ground_y(x,z) for x,z in SATS],seed=SEED,world=[-SW0,-SW0,2*SW0,2*SW0],sea=-1.6,bounds=[-900,-620,760,1000],home=[0,-6,470],game=game,land=land,sats=sats,fill=fill,civic=civ,trees=tree,rocks=rocks,poles=pol,tl=tl,pylons=pyl,furn=furn,boards=bb,lanes=lanes,nodes=len(nodes),parked=parked,rwy=RWY,apron=APRON,yard=YARD,layers={n:i for i,n in enumerate(LAYERS)},meta={k:[v['pack'],v['r'],v['h'],v['w'],v['d']] for k,v in META.items()})
json.dump(layout,open(f'{OUT}/layout.json','w'),separators=(',',':'));print('fill',len(fill),'trees',{k:len(v) for k,v in tree.items()},sum(len(v) for v in tree.values()),'poles',len(pol),'lanes',len(lanes),'nodes',len(nodes),'rocks',len(rocks))
im=Image.new('RGB',(1400,1400),(196,178,140));q=ImageDraw.Draw(im);f=lambda p:[((a+1000)*.7,(b+800)*.7) for a,b in np.array(p.exterior.coords)]
for g in getattr(allroads,'geoms',[allroads]):q.polygon(f(g),fill=(70,70,72));[q.polygon(f(Polygon(h)),fill=(196,178,140)) for h in g.interiors]
for b in blocks:q.polygon(f(b),fill={'gov':(225,215,190),'cbd':(200,200,205),'res':(170,190,130),'ind':(180,170,160),'mil':(190,180,130),'air':(170,180,140),'land':(210,190,150)}[district(b)])
for o in occ:q.polygon(f(o),outline=(180,40,30),fill=(230,225,220))
for n,g in game.items():q.text(((g[0]+1000)*.7-20,(g[1]+800)*.7),n,fill=(0,0,160))
for k_,l in tree.items():
    for t in l:q.point(((t[0]+1000)*.7,(t[1]+800)*.7),fill=(20,110,30))
im.save('/home/user/lab/plan.png')
