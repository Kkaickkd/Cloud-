"""Foliage atlas (1024²): leaf clusters composed from CC0 scanned leaves (ambientCG LeafSet024/002/022, Foliage008) + bark strips."""
import numpy as np,math
from PIL import Image,ImageDraw,ImageFilter,ImageEnhance
from scipy import ndimage as nd
T='/tmp/tex/'
def sprites(n,minpx=2500):
    c=Image.open(f'{T}{n}/Color.jpg').convert('RGB');o=np.asarray(Image.open(f'{T}{n}/Opacity.jpg').convert('L'));lb,k=nd.label(o>90);out=[]
    for s in nd.find_objects(lb):
        if (s[0].stop-s[0].start)*(s[1].stop-s[1].start)<minpx:continue
        im=c.crop((s[1].start,s[0].start,s[1].stop,s[0].stop));im.putalpha(Image.fromarray(o[s]));out.append(im)
    return out
def shade(im,f,sat=1.,hue=(1,1,1)):
    a=np.asarray(im).astype(float);g=a[...,:3].mean(2,keepdims=True);a[...,:3]=np.clip((g+(a[...,:3]-g)*sat)*f*np.array(hue),0,255);return Image.fromarray(a.astype(np.uint8),'RGBA')
def cluster(W,sp,n,sz,seed,hue,sat=.8,twigs=True):
    r=np.random.default_rng(seed);S=W*2;im=Image.new('RGBA',(S,S));d=ImageDraw.Draw(im)
    if twigs:
        for i in range(11):
            a=r.random()*6.28;L=S*.40*(.6+.4*r.random());x=S/2;y=S/2
            for k in range(6):x2=x+math.cos(a)*L/6;y2=y+math.sin(a)*L/6;d.line([x,y,x2,y2],fill=(84,68,50,255),width=int(9-k));x,y=x2,y2;a+=(r.random()-.5)*.6
    for i in range(n):
        f=i/n;a=r.random()*6.28;q=S*.42*math.sqrt(r.random())*(1-.18*f);x=S/2+q*math.cos(a);y=S/2+q*math.sin(a)*.92
        s=sp[int(r.integers(len(sp)))];k=sz*S/max(s.size)*(.75+.5*r.random());l=s.resize((max(2,int(s.size[0]*k)),max(2,int(s.size[1]*k))),Image.LANCZOS)
        l=l.resize((max(2,int(l.size[0]*(.55+.45*r.random()))),l.size[1]));l=shade(l,.42+.62*f+.12*(r.random()-.5),sat,hue).rotate(math.degrees(-a)-90+(r.random()-.5)*110,expand=True,resample=Image.BICUBIC)
        im.alpha_composite(l,(int(np.clip(x-l.size[0]/2,0,S-l.size[0])),int(np.clip(y-l.size[1]/2,0,S-l.size[1]))))
    return im.resize((W,W),Image.LANCZOS)
def frond(W,H,seed):
    """pinnate date-palm frond, stem from left to right"""
    r=np.random.default_rng(seed);k=2;im=Image.new('RGBA',(W*k,H*k));sp=[s for s in sprites('Foliage008') if s.size[0]>s.size[1]*3];d=ImageDraw.Draw(im);n=88
    for i in range(n):
        f=i/n;x=W*k*(.06+.88*f);L=H*k*.56*math.sin(math.pi*min(1,.16+.86*(f**.8)))**.55
        for sg in(-1,1):
            s=sp[int(r.integers(len(sp)))];l=s.resize((max(3,int(L)),max(4,int(23*k*(1-.35*f)))),Image.LANCZOS);l=shade(l,.62+.45*r.random(),.55,(1.02,1.03,.86))
            an=sg*(58-30*f+(r.random()-.5)*12);l=l.rotate(an,expand=True,resample=Image.BICUBIC);y=H*k/2;px=int(x);py=int(y-l.size[1]) if sg>0 else int(y)
            im.alpha_composite(l,(max(0,min(px,W*k-l.size[0]-1)),max(0,min(py,H*k-l.size[1]-1))))
    d.line([0,H*k/2,W*k*.95,H*k/2],fill=(150,138,88,255),width=7*k//2);return im.resize((W,H),Image.LANCZOS)
at=Image.new('RGBA',(1024,1024))
A=sprites('LeafSet024');B=sprites('LeafSet002');C=sprites('LeafSet022')
at.paste(cluster(496,A,420,.13,3,(1.0,.96,.72),.78),(8,8));at.paste(cluster(496,B,300,.20,5,(1.0,.98,.86),.62),(520,8))
at.paste(frond(1008,244,2),(8,520));at.paste(cluster(248,C,150,.24,8,(.98,1.0,.7),.75),(4,772))
bk=Image.open(T+'bark_j.jpg').convert('RGBA').resize((512,512)).crop((0,0,248,248));at.paste(shade(bk,1.,.7),(260,772))
pq=Image.open(T+'bark_q.jpg').convert('RGBA').resize((512,512)).crop((0,0,248,248));pq=shade(pq,.85,.7);d=ImageDraw.Draw(pq)
for i in range(0,248,15):
    for j in range(-1,17):x=j*16+(i//15%2)*8;d.polygon([(x,i),(x+8,i+13),(x+16,i)],outline=(74,60,44,255),fill=None)
at.paste(pq,(516,772))
fl=cluster(248,C,120,.2,11,(.9,1.,.7),.7);r=np.random.default_rng(1);d=ImageDraw.Draw(fl)
for i in range(46):
    a=r.random()*6.28;q=112*math.sqrt(r.random());x=124+q*math.cos(a);y=124+q*math.sin(a);c=[(205,64,92),(226,120,150),(240,232,226)][int(r.integers(3))];d.ellipse([x-4,y-4,x+4,y+4],fill=(*c,255))
at.paste(fl,(772,772))
# colour bleed under alpha
a=np.asarray(at).astype(np.uint8).copy();m=a[...,3]>110;idx=nd.distance_transform_edt(~m,return_distances=False,return_indices=True);a[...,:3]=a[...,:3][idx[0],idx[1]]
Image.fromarray(a,'RGBA').save('/home/user/Cloud-/city/flora.webp',quality=84,alpha_quality=90,method=6,exact=True)
bg=Image.new('RGBA',(1024,1024),(120,140,160,255));bg.alpha_composite(Image.fromarray(a,'RGBA'));bg.convert('RGB').save('/home/user/lab/flora_prev.jpg',quality=88)
print([len(x) for x in(A,B,C)])
