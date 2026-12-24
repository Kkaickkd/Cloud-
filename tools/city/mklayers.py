import numpy as np,os,sys
from PIL import Image,ImageDraw,ImageFilter
T='/tmp/tex/'
def L(n,k,mode='RGB',d=None):
    p=f'{T}{n}/{k}.jpg'
    if os.path.exists(p): return np.asarray(Image.open(p).convert(mode).resize((1024,1024),Image.LANCZOS)).astype(np.float32)/255
    return np.full((1024,1024,3) if mode=='RGB' else (1024,1024),d,np.float32)
def neutral(c,mean=.78,contrast=1.):
    g=c.mean(2,keepdims=True)
    m=g.mean(); g=(g-m)*contrast+mean
    return np.repeat(np.clip(g,0,1),3,2)
def lvl(c,gain=1.,sat=1.,gamma=1.):
    g=c.mean(2,keepdims=True); c=g+(c-g)*sat
    return np.clip(np.clip(c,0,1)**gamma*gain,0,1)
def brick_mask(c):
    d=(c[...,0]-c[...,2]); m=np.clip((d-.035)/.05,0,1)
    im=Image.fromarray((m*255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
    return (np.asarray(im)/255.)[...,None]
def recolor(n,rgb,var=.5):
    c=L(n,'Color');m=brick_mask(c);g=c.mean(2,keepdims=True);mm=(g*m).sum()/m.sum()
    wall=np.clip(np.array(rgb)[None,None]*(1+(g/mm-1)*var),0,1)
    return c*(1-m)+wall*m
LAY=[]
def add(name,src,color=None,rough=None,metal=None,nstr=1.):
    c=color(L(src,'Color')) if callable(color) else (color if color is not None else L(src,'Color'))
    r=L(src,'Roughness','L',.7) if rough is None else (np.clip(L(src,'Roughness','L',.7)*rough[0]+rough[1],0.05,1))
    m=L(src,'Metalness','L',0.) if metal is None else np.full((1024,1024),metal,np.float32)
    ao=L(src,'AmbientOcclusion','L',1.)
    n=L(src,'NormalGL')
    if nstr!=1.:
        v=n*2-1; v[...,:2]*=nstr; v/=np.linalg.norm(v,axis=2,keepdims=True); n=v*.5+.5
    LAY.append((name,c,n,np.stack([ao,r,m],2)))
add('plaster','Plaster001',lambda c:neutral(c,.80,1.1))
add('concrete','Concrete034',lambda c:neutral(c,.74,1.1))
add('panel','Concrete007',lambda c:neutral(c,.72,1.25))
add('ribbed','CorrugatedSteel007A',lambda c:neutral(c,.78,1.3),rough=(1,0.05),metal=.25)
add('metal','CorrugatedSteel005',lambda c:neutral(c,.66,.9),metal=.75)
add('paint','SheetMetal003',lambda c:neutral(c,.80,.45),rough=(.8,.2),metal=.12)
add('rust','MetalPlates013',lambda c:lvl(c,1.25,1.))
add('glassdark','Facade001',lambda c:lvl(c,1.0,.58))
add('glassgreen','Facade005',lambda c:lvl(c,1.05,.58))
add('glassband','Facade006',lambda c:lvl(c,1.05,.72))
add('winbrick','Facade018A',lambda c:lvl(c,1.08))
add('wincream','Facade018A',recolor('Facade018A',(.76,.715,.64)))
add('winwhite','Facade020A',recolor('Facade020A',(.80,.79,.765),.12))
add('officestone','Facade019A',lambda c:lvl(c,1.1,1.))
add('officebrown','Facade020A',lambda c:lvl(c,1.1,.9))
add('finsbeige','Facade021A',lambda c:lvl(c,1.3,.8))
add('finsdark','Facade024A',lambda c:lvl(c,1.35,1.))
add('gridgrey','Facade025A',lambda c:lvl(c,1.4,.9))
add('asphalt','Road012A',lambda c:lvl(c,1.25,.6))
add('sidewalk','PavingStones038',lambda c:lvl(c,1.08,.55))
add('plaza','PavingStones126A',lambda c:lvl(c,1.16,.5),rough=(.5,.4))
add('paver','PavingStones146',lambda c:lvl(c,.95,.7))
add('roofgravel','Gravel030',lambda c:lvl(c,1.12,.35))
add('sand','Ground079L',lambda c:lvl(c,1.0,.62),rough=(.5,.45))
add('desert','Ground054',lambda c:lvl(c,1.08,.9))
add('grass','Grass004',lambda c:lvl(c,1.05,.72),rough=(.5,.5))
add('soil','Ground103',lambda c:lvl(c,1.05,.9))
add('rock','Rock023',lambda c:lvl(c*np.array([1.08,1.0,.88]),1.05))
add('gravel','Gravel043',lambda c:lvl(c,1.15,.6))
add('solar','SolarPanel003',lambda c:lvl(c,1.0),rough=(.6,0))
add('stone','Travertine009',lambda c:lvl(c,.90,.45),rough=(.4,.42))
# authored storefront / lobby glazing: 9m x 4.5m, 4 bays
def shop():
    W=1024;rng=np.random.default_rng(5)
    c=Image.new('RGB',(W,W),(178,176,170));d=ImageDraw.Draw(c)
    n=np.zeros((W,W),np.float32);r=np.full((W,W),.6,np.float32);m=np.zeros((W,W),np.float32)
    d.rectangle([0,0,W,150],fill=(58,62,68));n[0:150]=.6;r[0:150]=.35;m[:150]=.6   # fascia
    d.rectangle([0,150,W,166],fill=(205,207,208))
    d.rectangle([0,W-60,W,W],fill=(92,90,86));n[W-60:]=.5
    for b in range(4):
        x0=b*256+14;x1=(b+1)*256-14
        gy=np.linspace(0,1,W-60-166)[:,None];gx=np.linspace(0,1,x1-x0)[None]
        base=np.array([38,54,64])[None,None]*(1.25-.55*gy[...,None])
        img=np.broadcast_to(base,(gy.size,gx.size,3)).copy()
        # interior glow and shelves
        for s in range(6):
            cx=rng.uniform(0,1);cy=rng.uniform(.35,.85);w=rng.uniform(.03,.10);h=rng.uniform(.08,.3)
            k=np.exp(-((gx-cx)/w)**4-((gy-cy)/h)**4)[...,None]
            img=img*(1-k*.6)+k*.6*np.array([rng.uniform(90,170),rng.uniform(80,140),rng.uniform(60,110)])
        for l in range(5):
            k=np.exp(-((gx-(l+.5)/5)/.03)**2-((gy-.06)/.02)**2)[...,None];img+=k*np.array([190,180,150])
        c.paste(Image.fromarray(np.clip(img,0,255).astype(np.uint8)),(x0,166))
        n[166:W-60,x0:x1]=-1;r[166:W-60,x0:x1]=.08;m[166:W-60,x0:x1]=.55
        for xx in(x0+(x1-x0)//2,):
            d.rectangle([xx-5,166,xx+5,W-60],fill=(120,124,128));n[166:W-60,xx-5:xx+5]=0;r[166:W-60,xx-5:xx+5]=.4
        d.rectangle([x0,330,x1,340],fill=(120,124,128));n[330:340,x0:x1]=0;r[330:340,x0:x1]=.4
        d.rectangle([x0,166,x0+8,W-60],fill=(150,153,156));d.rectangle([x1-8,166,x1,W-60],fill=(150,153,156))
    h=np.asarray(Image.fromarray(((n+1)*127).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))).astype(np.float32)/127
    gx=(np.roll(h,1,1)-np.roll(h,-1,1))*3;gy=(np.roll(h,-1,0)-np.roll(h,1,0))*3
    v=np.dstack([gx,gy,np.ones_like(h)]);v/=np.linalg.norm(v,axis=2,keepdims=True)
    return np.asarray(c).astype(np.float32)/255,v*.5+.5,np.dstack([np.ones_like(h),r,m])
s=shop();LAY.append(('shopfront',*s))
# ---- second block: roads and ground variants (authored markings over scanned asphalt)
def marks(kind):
    S=1024;a=L('Road012A','Color');r=L('Road012A','Roughness','L',.7);n=L('Road012A','NormalGL');a=lvl(a,1.25,.6);rng=np.random.default_rng(4)
    M=Image.new('L',(S,S),0);d=ImageDraw.Draw(M);col=np.array([.80,.80,.77]);W=S
    if kind=='road2':          # 12 m x 12 m
        m=S/12.
        for x in(.38,11.62):d.rectangle([(x-.075)*m,0,(x+.075)*m,S],fill=255)
        for k in(0,6):d.rectangle([(6-.075)*m,(k+1.2)*m,(6+.075)*m,(k+4.2)*m],fill=255)
        t=np.zeros((S,S));xx=(np.arange(S)/m)[None]
        for c in(2.2,4.1,7.9,9.8):t+=np.exp(-((xx-c)/.36)**2)
        a=a*(1-.13*np.clip(t,0,1))[...,None]
    elif kind=='runway':       # 36 m x 36 m
        m=S/36.;d.rectangle([(18-.45)*m,3*m,(18+.45)*m,24*m],fill=255)
        for x in(1.6,34.4):d.rectangle([(x-.45)*m,0,(x+.45)*m,S],fill=255)
        xx=(np.arange(S)/m)[None];a=a*(1-.35*np.clip(np.exp(-((xx-14.5)/1.6)**2)+np.exp(-((xx-21.5)/1.6)**2),0,1))[...,None]*1.05
    elif kind=='zebra':        # u: 6 m, v: 4 m
        for k in range(6):d.rectangle([(k+.22)*S/6,S*.06,(k+.78)*S/6,S*.94],fill=255)
    M=np.asarray(M.filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32)/255;wear=np.clip(.62+.5*(np.asarray(Image.fromarray((rng.random((128,128))*255).astype(np.uint8)).resize((S,S),Image.BICUBIC)).astype(np.float32)/255),0,1);M=(M*wear)[...,None]
    return a*(1-M)+col*M,n,np.dstack([np.ones((S,S)),np.clip(r*.6+.35,0,1)-M[...,0]*.15,np.zeros((S,S))])
for k in('road2','runway','zebra'):LAY.append((k,*marks(k)))
add('tiles','PavingStones133',lambda c:lvl(c,1.0,.25),rough=(.5,.4))
add('dune','Ground080',lambda c:lvl(c,1.08,.62),rough=(.5,.45))
def field():
    c=L('Grass004','Color')*np.array([.95,1.0,.7]);s=L('Ground103','Color');S=1024;x=(np.arange(S)/S*8)%1;w=np.clip((np.abs(x-.5)-.27)/.10,0,1)[None,:,None];q=c*1.15*(1-w)+s*w;return lvl(np.broadcast_to(q,(S,S,3)).copy(),.92,.66)
add('field','Ground103',field(),rough=(.4,.5))
add('roofdark','RoofingTiles013A',lambda c:lvl(c,1.7,.35),rough=(.4,.5))
add('path','Gravel031',lambda c:lvl(c,1.1,.55))
names=[l[0] for l in LAY];print(len(names),names)
import json;json.dump(names,open('layers.json','w'))
for i,(nm,c,n,o) in enumerate(LAY):
    for k,a in(('c',c),('n',n),('o',o)):
        Image.fromarray((np.clip(a,0,1)*255+.5).astype(np.uint8)).save(f'/tmp/layers/{i:02d}_{k}.png',compress_level=1)
# mean linear albedo report + contact sheet
im=Image.new('RGB',(8*200,5*216));d=ImageDraw.Draw(im)
for i,(nm,c,n,o) in enumerate(LAY):
    im.paste(Image.fromarray((c*255).astype(np.uint8)).resize((200,200)),((i%8)*200,(i//8)*216+14));d.text(((i%8)*200+2,(i//8)*216),f'{i} {nm} {(c**2.2).mean():.2f} m{o[...,2].mean():.2f} r{o[...,1].mean():.2f}',fill=(255,255,0))
im.save('ts3.jpg',quality=88)
