"""All authored buildings. Every function takes (m, tier) and builds around the origin, front = +z."""
from parts import *
WC=Mt('wincream');WW=Mt('winwhite');WB=Mt('winbrick');OS=Mt('officestone');OB=Mt('officebrown');FB=Mt('finsbeige');FD=Mt('finsdark');GG=Mt('gridgrey')
BLUEG=Mt('glassdark',(1.42,1.36,1.32));BRONZE=Mt('glassdark',(1.55,1.25,.95));TEAL=Mt('glassgreen',(1.,1.3,1.35));SILV=Mt('glassband',(1.28,1.24,1.2))
POOLW=Mt('paint',hexc('#1d5a66'),rough=.07,metal=.25)
def shopbase(m,x,z,w,d,y,h=5.,a=0,awn=None):
    m.push(x,y,z,a);m.box(0,0,0,w,h,d,SHOP,top=ROOFL)
    if m.lod<2:
        m.box(0,h-.55,0,w+1.6,.35,d+1.6,Mt('plaster',(1,.99,.96)))
        if m.lod==0:
            for i in range(int(w/7)+1):m.box(-w/2+i*w/max(1,int(w/7)),0,d/2+.1,.6,h,.6,STONE)
    m.pop()
def office(m,x,z,w,d,fl,fac,seed=1,podium=True,crown='louver',fins=False,a=0,shape='box',setb=0,y=.2):
    """commercial tower: podium, façade shaft, setbacks, crown, roof plant"""
    m.push(x,0,z,a);fh=fac.fac[3]*(2 if fac.layer=='glassgreen' else 1);y0=y
    if podium:shopbase(m,0,0,w+5,d+5,y0,5.2);y0+=5.2
    H=fl*fh;segs=[(1.,H)] if not setb else [(1.,H*.55),(.84,H*.3),(.66,H*.15)]
    yy=y0
    for k,(s,h) in enumerate(segs):
        ww,dd=w*s,d*s
        if shape=='box':m.box(0,yy,0,ww,h,dd,fac,top=ROOF)
        elif shape=='chamfer':
            c=min(ww,dd)*.22;P=[(-ww/2+c,dd/2),(ww/2-c,dd/2),(ww/2,dd/2-c),(ww/2,-dd/2+c),(ww/2-c,-dd/2),(-ww/2+c,-dd/2),(-ww/2,-dd/2+c),(-ww/2,dd/2-c)];m.prism(P,yy,h,fac,top=ROOF)
        elif shape=='round':
            n={0:26,1:16,2:9}[m.lod];t=np.linspace(0,2*np.pi,n,endpoint=False);q=.62;P=[(ww/2*np.sign(c)*abs(c)**q,dd/2*np.sign(s_)*abs(s_)**q) for c,s_ in zip(np.cos(t),np.sin(t))];m.prism(P,yy,h,fac,top=ROOF,smooth=True)
        elif shape=='curve':
            n={0:16,1:9,2:5}[m.lod];t=np.linspace(-1,1,n);P=[(ww/2*q,dd/2-(q*q)*dd*.30) for q in t]+[(ww/2*q,-dd/2) for q in(1,-1)];m.prism(P,yy,h,fac,top=ROOF,smooth=False)
        if m.lod<2 and shape in('box','chamfer'):
            for q in(0,1):m.box(0,yy+h-.2+q*0,0,ww+.7,.7,dd+.7,DCONC if fac.layer!='winwhite' else WHITE,top=False) if q==0 and shape=='box' else None
        if m.lod==0 and shape=='box' and fins:
            nb=max(3,int(ww/5.4));
            for i in range(nb+1):
                for sg in(1,-1):m.box(-ww/2+ww*i/nb,yy,sg*(dd/2+.25),.35,h,.7,fins)
            nb=max(2,int(dd/5.4))
            for i in range(nb+1):
                for sg in(1,-1):m.box(sg*(ww/2+.25),yy,-dd/2+dd*i/nb,.7,h,.35,fins)
        if m.lod<2 and k<len(segs)-1 and setb:parapet(m,0,0,ww,dd,yy+h,1.1)
        yy+=h
    if crown=='louver' and shape=='box':
        cw,cd=ww*.86,dd*.86
        if m.lod<2:
            for sx,sz,bw,bd in((0,cd/2,cw,.4),(0,-cd/2,cw,.4),(cw/2,0,.4,cd),(-cw/2,0,.4,cd)):m.box(sx,yy,sz,bw,4.6,bd,Mt('ribbed',(.8,.83,.86),scale=3))
            parapet(m,0,0,ww,dd,yy,1.2);roofkit(m,0,0,cw-2,cd-2,yy,seed,.9)
        else:m.box(0,yy,0,cw,4.6,cd,RIBG,top=ROOF)
    elif crown=='slant':
        P=[(-ww/2,yy,dd/2),(ww/2,yy,dd/2),(ww/2,yy+9,-dd/2),(-ww/2,yy+9,-dd/2)];m.quad(*P,fac);m.quad((ww/2,yy,-dd/2),(-ww/2,yy,-dd/2),P[3],P[2],fac)
        for sg in(1,-1):
            t=[(sg*ww/2,yy,sg*dd/2),(sg*ww/2,yy,-sg*dd/2)];ap=(sg*ww/2,yy+9,-dd/2);m._add([t[0],t[1],ap],[[sg,0,0]]*3,[[0,0],[1,0],[.5,-.3]],[[0,1,2]],fac)
    elif crown=='spire':
        m.box(0,yy,0,ww*.7,5,dd*.7,fac,top=ROOFL);m.box(0,yy+5,0,ww*.45,4,dd*.45,fac,top=ROOFL);m.cyl(0,yy+9,0,.9,17,WPAINT,r2=.12,seg=8)
    elif crown=='heli':
        m.box(0,yy,0,ww*.6,3.6,dd*.6,CONC);R=min(ww,dd)*.46;m.cyl(0,yy+3.6,0,R,.6,CONC,bottom=True);
        if m.lod<2:helimark(m,0,0,R*.8,yy+4.22);roofkit(m,0,0,ww,dd,yy,seed,.4,house=False);parapet(m,0,0,ww,dd,yy,1.2)
    else:
        if shape=='box':parapet(m,0,0,ww,dd,yy,1.3)
        roofkit(m,0,0,ww*.86,dd*.8,yy,seed,1.)
    m.pop();return yy
def helimark(m,x,z,r,y):
    if m.lod==2:return
    m.cyl(x,y,z,r,.05,ASPH.t(.8,.95,.85),seg=20);n=24 if m.lod==0 else 14;t=np.linspace(0,2*np.pi,n+1)
    for a,b in zip(t[:-1],t[1:]):m.quad(*[(x+q*math.cos(c),y+.08,z+q*math.sin(c)) for q,c in((r*.94,b),(r*.94,a),(r*.82,a),(r*.82,b))][::-1],LINE,sub=1e9)
    for sx in(-1,1):m.rect(x+sx*r*.28,z,r*.14,r*.9,y+.09,LINE,sub=1e9)
    m.rect(x,z,r*.5,r*.14,y+.09,LINE,sub=1e9)
def apartment(m,x,z,w,d,fl,fac=WC,seed=1,a=0,balc=True,shop=False,wall=None,y=.2,solar=True):
    m.push(x,0,z,a);y0=y;wall=wall or WHITE
    if shop:shopbase(m,0,0,w+1,d+1,y0,4.6);y0+=4.6
    else:m.box(0,y0,0,w+.5,.9,d+.5,DCONC,top=False);y0+=.9
    H=fl*3.5;m.box(0,y0,0,w,H,d,fac,top=ROOF)
    if m.lod<2:
        cw=4.2;n=max(1,int(w/22)) 
        for i in range(n):   # stair cores
            cx=(i-(n-1)/2)*w/n;m.box(cx,y0,-d/2-.5,cw,H+3,2.4,wall,top=ROOFL);m.box(cx,y0,d/2+.35,cw*.8,H+1.6,.9,wall)
            if m.lod==0:
                m.box(cx,y0-.4,d/2+2.,5,.3,3.4,CONC)
                for f in range(fl):m.box(cx,y0+f*3.5+1.1,d/2+.85,1.7,1.7,.08,GLASS)
        if balc:
            nb=max(2,int(w/7.2))
            for i in range(nb):
                bx=-w/2+(i+.5)*w/nb
                if any(abs(bx-(k-(n-1)/2)*w/n)<4.3 for k in range(n)):continue
                for sg in((1,-1) if m.lod==0 else(1,)):
                    if m.lod==0:
                        for f in range(fl):m.box(bx,y0+f*3.5+.05,sg*(d/2+.8),4.6,.22,1.6,wall,bottom=True);m.box(bx,y0+f*3.5+.27,sg*(d/2+1.55),4.6,.95,.08,GLASS.t(1.2,1.4,1.45) if (seed+i)%2 else wall)
                        for q in(-2.3,2.3):m.box(bx+q,y0,sg*(d/2+.8),.18,H,1.6,wall)
                    else:m.box(bx,y0,sg*(d/2+.7),4.6,H,1.3,fac,top=wall)
        parapet(m,0,0,w+.3,d+.3,y0+H,1.1,mt=wall)
        m.box(0,y0+H-.35,0,w+.7,.4,d+.7,wall,top=False)
    roofkit(m,0,0,w*.9,d*.8,y0+H,seed,.6,solar=solar)
    m.pop();return y0+H
def villa(m,x,z,a=0,kind=0,y=.2,lotw=24,lotd=26):
    m.push(x,0,z,a);wl=[CREAM,WHITE,SANDW,Mt('plaster',hexc('#e6ddd0'))][kind%4]
    if m.lod<2:
        m.rect(0,0,lotw,lotd,y+.02,PAVER);lawn(m,-lotw*.27,lotd*.24,lotw*.36,lotd*.4,y)
        for sx,sz,ww,dd in((0,-lotd/2,lotw,.3),(lotw/2,0,.3,lotd),(-lotw/2,0,.3,lotd),(-lotw*.18,lotd/2,lotw*.6,.3)):m.box(sx,y,sz,ww,1.5,dd,wl)
    w,d=13.5,11.5;m.box(1.5,y,-3,w,3.7,d,wl,top=ROOFL);m.box(1.5+(1.4 if kind%2 else -1.4),y+3.7,-3.6,w*.74,3.4,d*.82,wl,top=ROOFL)
    if kind%2:m.box(-6,y,-5,6,3.6,7.5,wl,top=ROOFL)
    if m.lod<2:
        ux=1.5+(1.4 if kind%2 else -1.4);parapet(m,1.5,-3,w,d,y+3.7,.9,.3,wl);parapet(m,ux,-3.6,w*.74,d*.82,y+7.1,.9,.3,wl)
        for i in range(3):m.box(1.5-4.4+i*4.4,y+.9,-3+d/2+.02,2.2,2.,.14,GLASS);m.box(ux-3+i*3,y+4.6,-3.6+d*.41+.02,1.7,1.7,.14,GLASS)
        if m.lod==0:
            for i in range(3):m.box(1.5-4.4+i*4.4,y+2.95,-3+d/2+.2,2.6,.16,.6,STONE);m.box(1.5+w/2+.02,y+.9,-7+i*3.6,.14,1.8,1.7,GLASS)
            m.box(1.5,y+3.1,3.9,5,.25,2.6,wl,bottom=True)
            for q in(-2.2,2.2):m.cyl(1.5+q,y,5,.22,3.1,STONE,seg=8)
            m.box(ux+2,y+7.1,-5,2.4,1.5,1.8,METAL);m.cyl(ux-2.6,y+7.1,-5,.9,1.6,WPAINT,seg=10);ac(m,ux,y+7.1,-2,s=.7)
            if kind in(1,3):m.box(-7,y,7,7.5,.35,4.4,PAVER,top=False);m.rect(-7,7,6.8,3.7,y+.3,Mt('paint',hexc('#3aa0b0'),rough=.25,metal=.1))
    m.pop()
# ---------------------------------------------------------------- command
def palace(m,t):
    w,d=[(92,80),(122,98),(150,120)][t-1];lot(m,w,d,PLAZA,.22,STONE,3)
    zc=-d*.10;y=.22;BW=[34,42,48][t-1];BD=[24,28,32][t-1];BH=[13,16,19][t-1];st=Mt('stone',(1.,.98,.94));win=Mt('wincream',(1.02,1.0,.97))
    # forecourt: lawns, reflecting pool, axis
    L=d*.5-(zc+BD/2)-12
    for sg in(1,-1):
        lawn(m,sg*w*.30,d*.5-L/2-6,w*.30,L*.9,y)
        if m.lod<2:
            m.box(sg*w*.105,y,d*.5-L/2-6,w*.075,.5,L*.86,STONE,top=False);m.rect(sg*w*.105,d*.5-L/2-6,w*.075-1,L*.86-1,y+.36,POOLW)
    n=9;m.box(0,y,zc,BW+10,1.55,BD+10,st,top=PLAZA);steps(m,0,zc+BD/2+5+n*.42,BW*.8,n,y,st)
    y1=y+1.55
    # central block
    m.box(0,y1,zc,BW,BH,BD,win,top=ROOFL)
    if m.lod<2:
        k=int(BW/6);
        for i in range(k+1):
            px=-BW/2+BW*i/k
            for sg in((1,-1) if m.lod==0 else(1,)):m.box(px,y1,zc+sg*(BD/2+.25),1.05,BH,.8,st)
        k=int(BD/6)
        for i in range(k+1):
            for sg in(1,-1):m.box(sg*(BW/2+.25),y1,zc-BD/2+BD*i/k,.8,BH,1.05,st)
        for yy,o,h in((y1+BH-1.6,.9,.5),(y1+BH-.4,1.5,.9)):m.box(0,yy,zc,BW+2*o,h,BD+2*o,st,bottom=True)
        parapet(m,0,zc,BW+.6,BD+.6,y1+BH+.5,1.2,.6,st)
        m.box(0,y1,zc,BW+.9,1.1,BD+.9,st,top=False)
    # portico
    pw=BW*.52;pz=zc+BD/2+3.6;ch=BH-2.4;nc=[6,6,8][t-1]
    for i in range(nc):column(m,-pw/2+pw*i/(nc-1),pz+1.6,y1,ch,.85,st)
    m.box(0,y1+ch,pz-.6,pw+3.4,1.9,6.6,st,bottom=True);py=y1+ch+1.9
    hh=pw*.13
    for sg,zz in((1,pz+2.7),):
        m._add([(-pw/2-1.7,py,zz),(pw/2+1.7,py,zz),(0,py+hh,zz)],[[0,0,1]]*3,[[0,0],[4,0],[2,-.7]],[[0,1,2]],st)
    for sg in(1,-1):m.quad((sg*(pw/2+2.2),py-.1,pz+3.1),(sg*(pw/2+2.2),py-.1,pz-4),(0,py+hh+.3,pz-4),(0,py+hh+.3,pz+3.1),st)
    if m.lod==0:
        m.cyl(0,py+hh*.28,pz+2.75,.05,.05,GOLD);m.lathe(0,py+hh*.42,pz+2.8,[(.02,-1.1),(1.05,0),(.02,1.1)],GOLD,seg=16)
        for i in range(3):m.box(-pw*.27+i*pw*.27,y1,zc+BD/2+.35,3,6.2,.3,Mt('paint',hexc('#5a3a22'),rough=.8));m.box(-pw*.27+i*pw*.27,y1+6.2,zc+BD/2+.4,3.8,.5,.7,GOLD)
    # drum + dome
    R=[7.5,9.5,11.5][t-1];yb=y1+BH+.9;dr=R*.62;dome=Mt('metal',(1.25,1.25,1.25),rough=.55,metal=.55,accent=1)
    m.box(0,yb-1,zc,R*2.5,2.4,R*2.5,st);m.cyl(0,yb+1.4,zc,R*1.04,dr,win if False else st,cap=True,seg={0:32,1:18,2:10}[m.lod])
    if m.lod<2:
        nc=20 if m.lod==0 else 12
        for i in range(nc):
            a=2*np.pi*i/nc;m.box(math.cos(a)*R*1.05,yb+1.4,zc+math.sin(a)*R*1.05,.7,dr,.7,st,a=-a)
            if m.lod==0:a2=a+np.pi/nc;m.box(math.cos(a2)*R*1.03,yb+2.2,zc+math.sin(a2)*R*1.03,.16,dr-1.8,1.5,GLASS,a=-a2)
        m.cyl(0,yb+1.4+dr,zc,R*1.16,.7,st,seg=32 if m.lod==0 else 18)
    m.dome(0,yb+2.1+dr,zc,R,R*.98,dome,seg={0:40,1:22,2:12}[m.lod],n={0:12,1:7,2:4}[m.lod],bulge=.05)
    if m.lod==0:
        for i in range(16):
            a=2*np.pi*i/16;pr=None
            for f in np.linspace(0,1.45,8):
                r=R*1.012*math.cos(f)*(1+.05*math.sin(2*f));p=(r*math.cos(a),yb+2.1+dr+R*.99*math.sin(f),zc+r*math.sin(a))
                if pr:m.bar(pr,p,.22,GOLD)
                pr=p
    top=yb+2.1+dr+R*.98;m.cyl(0,top-.5,zc,1.6,2.6,st,seg=12);m.dome(0,top+2.1,zc,1.7,1.6,GOLD,seg=12);m.cyl(0,top+3.6,zc,.16,4.2,GOLD,r2=.03,seg=6)
    for sx in(-1,1):
        for sz in(-1,1):
            r2=R*.33;qx,qz=sx*(BW/2-r2-1.6),zc+sz*(BD/2-r2-1.6);m.cyl(qx,yb-.4,qz,r2,r2*1.1,st,seg=14 if m.lod==0 else 8);m.dome(qx,yb-.4+r2*1.1,qz,r2*1.03,r2,dome,seg=16 if m.lod==0 else 9)
            if m.lod==0:m.cyl(qx,yb+r2*2,qz,.09,1.8,GOLD,r2=.02,seg=5)
    # wings
    if t>=2:
        WW_=[0,30,40][t-1];WD=[0,20,24][t-1];WH=[0,11,14][t-1];wx=BW/2+7+WW_/2
        for sg in(1,-1):
            m.box(sg*wx,y,zc-2,WW_,WH+1.2,WD,win,top=ROOFL)
            m.box(sg*(BW/2+3.5),y,zc-2,8,WH*.72,WD*.5,win,top=ROOFL)
            if m.lod<2:
                k=int(WW_/6)
                for i in range(k+1):
                    for s2 in((1,-1) if m.lod==0 else(1,)):m.box(sg*wx-WW_/2+WW_*i/k,y,zc-2+s2*(WD/2+.2),.9,WH+1.2,.6,st)
                m.box(sg*wx,y+WH+.7,zc-2,WW_+2,.7,WD+2,st,bottom=True);parapet(m,sg*wx,zc-2,WW_+.4,WD+.4,y+WH+1.4,1.1,.5,st);roofkit(m,sg*wx,zc-2,WW_*.8,WD*.7,y+WH+1.3,int(t*3+sg),.5)
            if t==3:m.dome(sg*wx,y+WH+3.4,zc-2,5,4.6,dome,seg={0:24,1:14,2:8}[m.lod]);m.cyl(sg*wx,y+WH+1.2,zc-2,5.2,2.3,st,seg={0:24,1:14,2:8}[m.lod])
    # command centre behind
    if t>=2:
        tz=-d/2+17;fl=[0,8,20][t-1]
        yy=office(m,0,tz,[0,34,30][t-1],[0,18,20][t-1],fl,BLUEG,seed=4,podium=True,crown='heli',shape='chamfer' if t==3 else 'box',fins=STEEL if t==2 else False)
        if t==3:
            for sg in(1,-1):office(m,sg*31,tz+1,20,17,9,BLUEG,seed=7+sg,podium=True,fins=STEEL)
            lattice_mast(m,0,tz-14,3,yy+18,mt=WPAINT) if False else None
    else:
        for sg in(1,-1):m.box(sg*(BW/2+12),y,zc-3,16,8,16,win,top=ROOFL);parapet(m,sg*(BW/2+12),zc-3,16,16,y+8,1.1,.5,st);roofkit(m,sg*(BW/2+12),zc-3,13,12,y+8,3+sg,.6)
    for sg in(1,-1):flag(m,sg*(BW/2+9),d*.5-8,16)
def telecom(m,t=1):
    lot(m,34,34,PLAZA);m.cyl(0,.2,0,9,5,SHOP,seg={0:28,1:16,2:9}[m.lod],top=ROOFL);m.cyl(0,5.2,0,10,.5,WHITE,seg={0:28,1:16,2:9}[m.lod],bottom=True)
    m.cyl(0,5,0,3.6,74,CONC,r2=2.2,seg={0:18,1:10,2:6}[m.lod]);s={0:32,1:18,2:10}[m.lod]
    m.lathe(0,68,0,[(2.6,0),(8.5,4),(8.8,4.6)],WHITE,seg=s);m.cyl(0,72.6,0,8.8,3.4,GLASS,seg=s,cap=False);m.cyl(0,76,0,9.3,.6,WHITE,seg=s,bottom=True);m.cyl(0,76.6,0,6.2,3.4,GLASS,seg=s);m.cyl(0,80,0,6.7,.5,WHITE,seg=s)
    for i in range(5):m.cyl(0,80.5+i*6,0,1.4-.22*i,6,RED if i%2 else WPAINT,r2=1.2-.22*i,seg=10 if m.lod==0 else 6)
    if m.lod<2:
        for i in range(6):a=i*np.pi/3;m.push(3.1*math.cos(a),58+i%3*2.6,3.1*math.sin(a));m.lathe(0,0,0,[(.05,0),(1.1,.2),(1.7,.7)],WPAINT,seg=10);m.pop()
def monument(m,t=1):
    """triumphal gate-less arch: free-standing landmark for the public square"""
    m.cyl(0,0,0,19,.35,PLAZA,seg={0:40,1:22,2:12}[m.lod]);m.cyl(0,.35,0,14,.4,STONE,seg={0:40,1:22,2:12}[m.lod])
    st=Mt('stone',(1,.98,.93))
    for a in range(4):
        m.push(0,.7,0,a*np.pi/2);n={0:14,1:8,2:4}[m.lod];pr=None
        for i in range(n+1):
            f=i/n;x=7.6*(1-f)**1.6+.55;y=34*f**.86;w=2.7*(1-f)+.55
            if pr:
                (x0,y0,w0)=pr
                for sg,nn in((1,1),(-1,-1)):m.quad(*([(x0+w0/2,y0,w0*.36*sg),(x0-w0/2,y0,w0*.36*sg),(x-w/2,y,w*.36*sg),(x+w/2,y,w*.36*sg)][::-sg]),st)
                m.quad((x0+w0/2,y0,w0*.36),(x0+w0/2,y0,-w0*.36),(x+w/2,y,-w*.36),(x+w/2,y,w*.36),st);m.quad((x0-w0/2,y0,-w0*.36),(x0-w0/2,y0,w0*.36),(x-w/2,y,w*.36),(x-w/2,y,-w*.36),st)
            pr=(x,y,w)
        m.pop()
    m.sphere(0,36.2,0,1.9,GOLD);m.cyl(0,.7,0,2.2,1.6,st);m.cyl(0,2.3,0,1.2,.6,GOLD)
def mosque(m,t=1):
    lot(m,62,58,PLAZA);st=Mt('plaster',(1.02,1.0,.95));dm=Mt('metal',hexc('#3f8f86'),rough=.7,metal=.3)
    m.box(0,.2,-6,34,11,30,st,top=ROOFL);parapet(m,0,-6,34,30,11.2,1.2,.5,st);m.box(0,.2,14,38,6,12,st,top=ROOFL);parapet(m,0,14,38,12,6.2,1.,.4,st)
    s={0:30,1:16,2:9}[m.lod];m.cyl(0,11.2,-6,8.6,4,st,seg=s);m.dome(0,15.2,-6,8.8,9.4,dm,seg=s,bulge=.12);m.cyl(0,24.3,-6,.14,3.6,GOLD,r2=.03,seg=6)
    for sx in(-1,1):
        for sz in(-1,1):m.cyl(sx*12.5,11.2,-6+sz*10.5,2.6,1.4,st,seg=12);m.dome(sx*12.5,12.6,-6+sz*10.5,2.7,2.8,dm,seg=14 if m.lod==0 else 8,bulge=.1)
        x=sx*21;m.box(x,.2,16,4.6,14,4.6,st);m.cyl(x,14.2,16,1.8,16,st,seg=14 if m.lod==0 else 8);m.cyl(x,24,16,2.9,.7,st,seg=14 if m.lod==0 else 8,bottom=True);m.cyl(x,30.2,16,2.5,.6,st,bottom=True,seg=12);m.cyl(x,30.8,16,1.2,4,st,seg=10);m.dome(x,34.8,16,1.5,2.6,dm,seg=12,bulge=.12);m.cyl(x,37.2,16,.09,2.2,GOLD,seg=5)
    if m.lod<2:
        for i in range(7):
            x=-15+i*5;m.box(x,.2,20.05,2.9,4.3,.2,GLASS)
            if m.lod==0:m.box(x-2.5,.2,20.2,.8,5.6,.7,STONE)
        for i in range(5):
            for sg in(1,-1):m.box(sg*17.05,2.4,-16+i*5.4,.2,6,1.7,GLASS)
        for i in range(4):lawn(m,(-1)**i*23,-20+(i//2)*16,12,12)
# ---------------------------------------------------------------- residential / civic
def residential(m,t):
    w,d=[(80,68),(84,72),(112,92)][t-1];lot(m,w,d,PAVER)
    if t==1:
        for i,(x,z,a) in enumerate([(-22,-16,0),(22,-16,0)]):apartment(m,x,z,32,14,5,[WC,WB][i],i+1)
        for i in range(3):villa(m,-26+i*26,18,kind=i,lotw=23,lotd=25)
    elif t==2:
        apartment(m,-22,-18,36,15,8,WC,1,shop=True);apartment(m,22,-18,36,15,8,WW,2,shop=True);apartment(m,-30,15,15,28,6,WB,3,balc=False);apartment(m,30,15,15,28,6,WB,4,balc=False)
        lawn(m,0,16,36,30);pool(m,0,20)
    else:
        for i,(x,z) in enumerate([(-36,-26),(0,-30),(36,-26)]):restower(m,x,z,[18,24,20][i],i)
        apartment(m,-34,22,40,15,9,WW,5,shop=True);apartment(m,34,22,40,15,9,WC,6,shop=True);lawn(m,0,4,26,22);pool(m,0,4);lawn(m,0,32,20,18)
    if m.lod==0:parking(m,0,d/2-6,w*.6,8)
def pool(m,x,z,w=16,d=8):
    if m.lod<2:m.box(x,.2,z,w+3,.18,d+3,PAVER);m.rect(x,z,w,d,.42,POOLW)
def restower(m,x,z,fl,k,y=.2):
    f=[WW,WC,Mt('gridgrey',(1.5,1.48,1.42))][k%3];W,D=22,20;m.push(x,0,z);shopbase(m,0,0,W+8,D+8,y,5);y0=y+5;H=fl*3.5;wl=WHITE
    m.box(0,y0,0,W,H,D,f,top=ROOF)
    if m.lod<2:
        for sx in(-1,1):m.box(sx*(W/2-.2),y0,0,1.8,H+4,D*.34,wl)
        for sx in(-1,1):
            for sz in(-1,1):
                if m.lod==0:
                    for fl_ in range(fl):
                        yy=y0+fl_*3.5;m.box(sx*(W/2-3.4),yy,sz*(D/2+.7),6,.25,1.8,wl,bottom=True);m.box(sx*(W/2-3.4),yy+.25,sz*(D/2+1.55),6,.95,.07,GLASS.t(1.2,1.4,1.45))
                else:m.box(sx*(W/2-3.4),y0,sz*(D/2+.6),6,H,1.4,f,top=wl)
        m.box(0,y0+H-.2,0,W+2,.7,D+2,wl);
    m.box(0,y0+H,0,W*.6,4.4,D*.6,wl,top=ROOFL);roofkit(m,0,0,W*.9,D*.9,y0+H,k+3,.5,house=False);
    if m.lod<2:parapet(m,0,0,W,D,y0+H+.5,1.1,mt=wl)
    m.pop()
def hospital(m,t):
    w,d=[(72,60),(82,70),(96,80)][t-1];lot(m,w,d,PAVER);wh=Mt('glassband',(1.3,1.3,1.3));cr=Mt('paint',hexc('#c4281f'),rough=.8)
    fl=[4,7,10][t-1];m.box(0,.2,8,w*.72,8,22,SILV,top=ROOFL);parapet(m,0,8,w*.72,22,8.2,1.1,mt=WHITE)
    y=office(m,0,-14,w*.56,17,fl,wh,seed=2,podium=False,crown='heli' if t>1 else 'none')
    for sg in(1,-1):
        office(m,sg*w*.35,-8,15,28,fl-2,WW,seed=3+sg,podium=False,crown='none')
    if m.lod<2:
        m.box(0,.2,20.5,20,4.6,4,GLASS,top=WHITE);m.box(0,4.8,23,26,.7,11,WHITE,bottom=True)
        for x in(-11,11):m.cyl(x,.2,27,.4,4.6,WPAINT)
        for zz,yy in((19.2,11.4),):m.box(0,yy-2.6,zz,6.4,6.4,.5,WPAINT);m.box(0,yy-2.1,zz+.3,1.7,5.4,.3,cr);m.box(0,yy-.25,zz+.32,5.4,1.7,.3,cr)
        parking(m,-w*.28,d/2-10,w*.34,14);parking(m,w*.28,d/2-10,w*.34,14)
    if t==1:m.cyl(w*.36,.2,16,7,.3,CONC,seg=20);helimark(m,w*.36,16,6,.55)
def market(m,t):
    w,d=[(78,62),(84,72),(96,80)][t-1];lot(m,w,d,PLAZA);W,D=w*.78,d*.5;z=-d*.14
    m.box(0,.2,z,W,[8,11,13][t-1],D,SHOP if t==1 else Mt('shopfront'),top=ROOFL);H=[8,11,13][t-1]+.2
    if m.lod<2:
        m.box(0,5,z,W+3,.5,D+3,WHITE,bottom=True);parapet(m,0,z,W,D,H,1.6,.5,Mt('panel',(1.5,1.48,1.42)))
        m.box(0,.2,z+D/2+3,16,H+3,8,Mt('panel',(1.5,1.48,1.42)),top=ROOFL);m.box(0,.4,z+D/2+7.05,12,H,.25,GLASS)
        for x in(-W*.32,W*.32):roofkit(m,x,z,W*.26,D*.7,H,int(x)+40,1.1,house=False)
    # glazed atrium vault
    m.arch(0,H,z,14,7,D*.86,Mt('glassdark',(1.4,1.7,1.9)),Mt('glassdark',(1.4,1.7,1.9)),wall=1.4)
    if m.lod==0:
        for i in range(8):
            zz=z-D*.4+i*D*.8/7;tt=np.linspace(0,np.pi,9);P=[(math.cos(q)*7.1,H+1.4+math.sin(q)*5.7,zz) for q in tt]
            for a,b in zip(P[:-1],P[1:]):m.bar(a,b,.28,WPAINT)
    if t>=2:office(m,-W*.34,z-2,20,18,[0,8,13][t-1],BLUEG,5,podium=False,fins=STEEL)
    if t>=3:office(m,W*.34,z-2,20,18,17,SILV,6,podium=False,crown='slant')
    if m.lod<2:
        parking(m,-w*.24,d/2-11,w*.42,16);parking(m,w*.24,d/2-11,w*.42,16)
        r=np.random.default_rng(4)
        for i in range(8):
            x=-W/2+4+i*(W-8)/7;m.box(x,3.6,z+D/2+1.2,5.2,.12,2.4,Mt('paint',hexc(['#b2452f','#2f6d8e','#c08a2b','#3f7a52'][i%4]),rough=1.4),bottom=True)
def fuel_station(m,t=1):
    lot(m,48,36,ASPH,.12,SIDE,1.6);wl=WHITE
    m.box(0,5.4,3,27,1.1,15,WPAINT,bottom=True);m.box(0,5.55,3,27.3,.6,15.3,ACC,top=False)
    for x in(-10,0,10):
        for z in(-1.5,7.5):m.box(x,.12,z,.55,5.3,.55,WPAINT)
        m.box(x,.12,3,1.5,.2,8,CONC)
        for z in(1,5):
            m.box(x,.3,z,.9,2.,1.5,ACC);
            if m.lod==0:m.box(x,1.3,z,.95,.6,1.1,BLACK)
    m.box(0,.12,-11,26,4.4,8,SHOP,top=ROOFL);parapet(m,0,-11,26,8,4.5,.9,mt=wl);roofkit(m,0,-11,20,5,4.5,3,.5,house=False);m.box(20,.12,10,2.4,8.5,.7,ACC);m.box(20,6.5,10,3.4,2.6,.8,WPAINT)
    if m.lod<2:
        for i in range(3):m.cyl(-19+i*2.4,.12,-10,.7,.25,DMETAL)
        tank_h(m,-18,-13,1.4,8)
# ---------------------------------------------------------------- industry
def hall(m,x,z,w,d,h,rise=3,wall=RIBW,roof=RIBG,doors=2,a=0,ridge='x',band=None,vents=True,seed=1,y=.2):
    m.push(x,0,z,a);m.gable(0,y,0,w,h,d,rise,wall,roof,ridge=ridge)
    if m.lod<2:
        m.box(0,y,0,w+.25,1.4,d+.25,CONC,top=False)
        if band:m.box(0,y+h-1.9,0,w+.2,1.3,d+.2,band,top=False)
        for i in range(doors):hdoor(m,(i-(doors-1)/2)*w/max(doors,1)*.86,d/2+.05,min(7,w/doors*.55),min(5.6,h*.72),y)
        if m.lod==0:
            n=int(w/5)
            for i in range(n):
                xx=-w/2+(i+.5)*w/n;m.box(xx,y+h*.72,-d/2-.02,2.6,1.2,.14,GLASS)
            for sg in(1,-1):
                for i in range(max(2,int(d/7))):m.box(sg*(w/2+.1),y,-d/2+(i+.5)*d/max(2,int(d/7)),.3,h,.35,DMETAL)
        if vents:
            n=max(2,int((w if ridge=='x' else d)/9))
            for i in range(n):
                q=(i-(n-1)/2)*(w if ridge=='x' else d)/n;p=(q,0) if ridge=='x' else(0,q);m.box(p[0],y+h+rise-.3,p[1],2.6 if ridge=='x' else 1.8,1.3,1.8 if ridge=='x' else 2.6,METAL)
    m.pop()
def oil(m,t):
    w,d=[(78,64),(84,72),(100,80)][t-1];lot(m,w,d,GRAVEL,.16,CONC,1.6)
    n=[3,4,6][t-1]
    for i in range(n):pumpjack(m,-w/2+13+(i%3)*(w-26)/2*(.56),d/2-13-(i//3)*18,a=.12*(i%2))
    k=[2,3,5][t-1]
    for i in range(k):tank_v(m,w/2-13-(i%2)*18,-d/2+14+(i//2)*18,7.2,9.5+(i%2)*1.5,[WPAINT,Mt('paint',hexc('#d9d2c0'))][i%2],band=ACC if i==0 else None)
    cab(m,-w*.24,.2,-d*.30,18,4.4,9);roofkit(m,-w*.24,-d*.30,15,7,4.6,2,.8,house=False)
    derrick(m,-w/2+13,-d/2+16,[26,32,38][t-1]);piperack(m,(-w*.30,-2),(w*.18,-2),2.2,2.6,4,3)
    if t>=2:tank_h(m,-6,-d/2+8,2.2,13);tank_h(m,-6,-d/2+15,2.2,13)
    if t==3:flare(m,w/2-6,d/2-7,34)
def pumpjack(m,x,z,a=0,y=.16):
    m.push(x,y,z,a);c=Mt('paint',hexc('#a33a2a'),rough=1.1);k=DGREY
    m.box(0,0,0,12,.4,3.4,CONC)
    for s in(-1,1):m.bar((-1.4,.4,s*1.1),(0,6.6,s*.3),.35,c);m.bar((1.8,.4,s*1.1),(0,6.6,s*.3),.35,c)
    m.bar((-5.6,6.1,0),(4.6,7.6,0),.7,c,h=.95)
    m.quad((-5.4,3.9,.35),(-6.5,5.2,.35),(-6.3,7.7,.35),(-5.3,7.6,.35),c);m.box(-5.9,3.9,0,1.1,3.7,.7,c)
    m.bar((-6.5,5.3,0),(-6.5,.6,0),.12,k);m.cyl(-6.5,.4,0,.35,1.4,BLUEP);m.box(4.2,.4,0,2.4,1.9,1.9,k)
    if m.lod<2:
        for s in(-1,1):m.bar((4.4,7.4,s*.6),(3.9,2.2,s*1.25),.24,c);m.box(3.3,1.,s*1.25,2.4,1.9,.35,k,a=0)
        m.box(6.6,.4,0,1.6,1.3,1.4,Mt('paint',hexc('#3a6f5a')))
    m.pop()
def derrick(m,x,z,h,y=.16):
    m.box(x,y,z,10,2.6,10,DMETAL);m.box(x+7.5,y,z,5,3.2,3,Mt('ribbed',hexc('#3f6f94'),scale=3));lattice_mast(m,x,z,6,h,y+2.6,WPAINT,.3);m.box(x,y+2.6+h,z,2.6,1.2,2.6,YEL)
    if m.lod==0:rail(m,[(x-5,y+2.6,z-5),(x+5,y+2.6,z-5),(x+5,y+2.6,z+5),(x-5,y+2.6,z+5)],closed=True);m.bar((x,y+h,z),(x,y+3,z),.3,DGREY)
def flare(m,x,z,h,y=.16):
    m.mark(x,y+h+3.6,z,4.6,2)
    lattice_mast(m,x,z,3.2,h*.92,y,METAL,.3);m.cyl(x,y,z,.42,h,STEEL,seg=8);m.cyl(x,y+h,z,.7,1.8,DGREY,r2=.85,seg=10)
def power(m,t):
    w,d=[(82,70),(84,72),(116,92)][t-1];lot(m,w,d,GRAVEL,.16,CONC,1.8);n=[1,1,2][t-1]
    R=[13,15,17][t-1];H=[42,50,58][t-1]
    for i in range(n):cooling(m,-w/2+R+6+i*(R*2+8),-d/2+R+6,R,H)
    hx=w*.20 if t<3 else w*.27;hall(m,hx,4,w*.46 if t<3 else 46,20,14,2.6,Mt('ribbed',(1.25,1.3,1.35)),RIBG,3,band=ACC)
    m.box(hx,.2,-13,w*.32,24,13,Mt('ribbed',(.92,1.,1.08)),top=ROOF);roofkit(m,hx,-13,w*.28,10,24.2,4,.9,house=False)
    chimney(m,hx+(w*.13),-d/2+9,2.6,[52,60,68][t-1]);
    if t>=2:chimney(m,hx-(w*.10),-d/2+9,2.6,[0,60,68][t-1])
    piperack(m,(hx-w*.2,-3.5),(hx+w*.16,-3.5),7,4,5,2);substation(m,-w*.24,d/2-15,w*.42,20)
    if m.lod<2:conveyor(m,(w/2-4,2,d/2-12),(hx+6,22,-10),2.6)
    cab(m,w/2-12,.2,d/2-9,14,5,8);roofkit(m,w/2-12,d/2-9,12,6,5.2,1,.8,house=False)
def substation(m,x,z,w,d,y=.2):
    m.push(x,y,z)
    if m.lod==2:m.box(0,0,0,w*.7,4,d*.4,DMETAL);m.pop();return
    n=max(2,int(w/11))
    for i in range(n):
        xx=-w/2+(i+.5)*w/n
        m.box(xx,0,d*.2,3.6,3.,2.6,Mt('paint',hexc('#6f7d78'),rough=1.2));
        for q in range(6 if m.lod==0 else 2):m.box(xx-1.5+q*(.6 if m.lod==0 else 3),.3,d*.2+1.7,.14,2.4,.9,DMETAL)
        for q in(-1,0,1):m.cyl(xx+q,3.,d*.2,.16,1.5,Mt('paint',hexc('#7a4a34')),r2=.09,seg=6)
        for s in(-1,1):m.truss((xx+s*4,0,-d*.2),(xx+s*4,9,-d*.2),.9,METAL,n=5,t=.14)
        m.truss((xx-4,8.7,-d*.2),(xx+4,8.7,-d*.2),.8,METAL,n=5,t=.12)
        for q in(-2.4,0,2.4):m.cyl(xx+q,6.9,-d*.2,.16,1.6,Mt('paint',hexc('#7a4a34')),seg=6);m.bar((xx+q,6.9,-d*.2),(xx+q*.42,4.5,d*.2),.07,BLACK)
    m.pop()
def tank_factory(m,t):
    w,d=[(80,68),(84,72),(104,84)][t-1];lot(m,w,d,CONC,.16);wl=Mt('ribbed',hexc('#aeb3a0'));
    W=w*.72;D=d*.42;shed_saw(m,-w*.08,-d*.18,W,D,11,[4,5,6][t-1],wl);zf=-d*.18+D/2
    if m.lod<2:
        for i in range(3):hdoor(m,-w*.08+(i-1)*W*.3,zf+.06,8,7.5,.2,col=(.45,.5,.42))
        m.box(-w*.08,8.9,zf+.1,W+.3,1.3,.3,ACC)
        m.box(-w*.08,.2,zf+.05,W+.3,1.2,.3,CONC)
    if t>=2:hall(m,w*.36,-d*.1,w*.2,d*.5,9,2.6,wl,RIBG,1,ridge='z')
    office(m,w*.36,d*.28,16,12,[2,3,4][t-1],SILV,3,podium=False,crown='none')
    if t==3:chimney(m,-w*.42,-d*.4,1.8,34)
    if m.lod<2:
        m.rect(-w*.1,d*.26,w*.62,d*.32,.24,ASPH);r=np.random.default_rng(2)
        for i in range(4):m.box(-w*.40+i*2.8,.2,d*.42,2.3,1.6,2.3,Mt('paint',hexc('#7b6a48'),rough=1.8))
        gantry(m,-w*.12,d*.2,w*.42,10.5,7,mt=YEL)
def factory_plastic(m,t):
    w,d=[(76,62),(82,70),(92,76)][t-1];lot(m,w,d,CONC,.16);b=Mt('ribbed',(1.35,1.37,1.38))
    hall(m,-w*.1,-d*.14,w*.66,d*.46,11,2.4,b,RIBG,3,band=ACC);n=[3,5,7][t-1]
    for i in range(n):silo(m,w*.30+(i%2)*7.4,-d*.32+(i//2)*8,3.1,11,legs=True)
    piperack(m,(w*.22,-d*.3),(w*.22,d*.12),6,3,4,8);office(m,-w*.3,d*.28,20,11,2 if t<3 else 3,SILV,5,podium=False,crown='none')
    if t>=2:m.box(-w*.1,11,-d*.2,w*.3,5,d*.22,b,top=ROOF);roofkit(m,-w*.1,-d*.2,w*.26,d*.2,16,2,1.2,house=False)
    stack(m,w*.14,d*.30,1,3,2,3);tank_h(m,w*.36,d*.28,1.9,10,a=np.pi/2)
def food_factory(m,t):
    w,d=[(76,62),(82,70),(92,76)][t-1];lot(m,w,d,CONC,.16);b=Mt('ribbed',hexc('#e2d8c2'))
    hall(m,-w*.12,d*.02,w*.62,d*.4,10,2.6,b,Mt('ribbed',hexc('#8d5a45')),3,band=Mt('paint',hexc('#4f8a4a')));n=[4,6,8][t-1]
    for i in range(n):silo(m,-w*.36+i*7.8,-d*.36,3.6,18)
    m.box(-w*.36+(n-1)*3.9,20.5,-d*.36,n*7.8,2.6,2.4,Mt('ribbed',(1.1,1.12,1.15)));m.box(-w*.36+n*7.8,.2,-d*.36,6.5,27,6.5,b,top=ROOFL)
    office(m,w*.33,d*.12,14,18,3,WW,4,podium=False,crown='none');tank_v(m,w*.36,-d*.12 if n<7 else -d*.02,3.2,7,STEEL,stair=False)
    if m.lod<2:
        m.rect(-w*.1,d*.36,w*.66,d*.2,.22,ASPH)
        for i in range(5):hdoor(m,-w*.32+i*w*.1,d*.22+.12,3.6,4,.2)
def oil_refinery(m,t):
    w,d=[(82,70),(84,72),(120,92)][t-1];lot(m,w,d,GRAVEL,.16,CONC,1.8);k=[3,5,8][t-1]
    for i in range(k):
        x=-w*.34+(i%4)*9.5+(i//4)*4;z=-d*.30+(i//4)*17;tower_col(m,x,z,[1.6,2.2,1.3,1.9][i%4],[26,38,22,31][i%4]*(1 if t<3 else 1.15),mt=[STEEL,Mt('metal',(1.1,1.08,1.)),STEEL][i%3],plat=4)
    piperack(m,(-w*.42,-d*.12),(w*.12,-d*.12),6,6,7,1);piperack(m,(w*.10,-d*.44),(w*.10,d*.40),6,5,6,5)
    # process structure
    for f in range(3):
        m.box(-w*.24,.2+f*6,d*.03,18,.5,11,DMETAL)
        if m.lod<2:
            for sx in(-1,0,1):
                for sz in(-1,1):m.bar((-w*.24+sx*8.6,.2+f*6,d*.03+sz*5.1),(-w*.24+sx*8.6,6.2+f*6,d*.03+sz*5.1),.45,Mt('paint',hexc('#7d8790')))
            tank_h(m,-w*.24,d*.03-2,1.3,8,y=.7+f*6,mt=[WPAINT,STEEL,YEL.t(.8,.7,.4)][f]);m.cyl(-w*.24+7,.7+f*6,d*.03+2,1.1,4,STEEL)
            if m.lod==0:rail(m,[(-w*.24-9,.7+f*6,d*.03-5.4),(-w*.24+9,.7+f*6,d*.03-5.4),(-w*.24+9,.7+f*6,d*.03+5.4),(-w*.24-9,.7+f*6,d*.03+5.4)],closed=True)
    n=[3,4,6][t-1]
    for i in range(n):tank_v(m,w*.24+(i%2)*(w*.17),-d*.33+(i//2)*20,7.6 if t<3 else 8.4,10.5,WPAINT if i%3 else Mt('paint',hexc('#cfc7b2')),band=ACC if i==0 else None)
    for i in range(2):m.box(-w*.34+i*11,.2,d*.24,8,9,7,Mt('ribbed',(.75,.78,.8)),top=ROOF);m.cyl(-w*.34+i*11,9,d*.24,1.3,22,Mt('metal',(.9,.9,.92)),r2=1.1)
    flare(m,-w*.45,-d*.44,[40,46,56][t-1]);cab(m,-w*.10,.2,d*.38,22,4.6,9);roofkit(m,-w*.10,d*.38,18,7,4.8,7,1.,house=False)
def gas_plant(m,t):
    w,d=[(78,62),(84,72),(92,78)][t-1];lot(m,w,d,GRAVEL,.16,CONC,1.8);n=[2,3,5][t-1]
    for i in range(n):sphere_tank(m,-w*.32+(i%3)*22,-d*.24+(i//3)*24,8.2)
    for i in range([2,3,3][t-1]):tank_h(m,w*.32,-d*.30+i*8,2.3,17)
    piperack(m,(-w*.42,d*.06 if n<4 else d*.30),(w*.40,d*.06 if n<4 else d*.30),5,4,6,4);hall(m,w*.24,d*.32,28,13,7,1.8,RIBW,RIBB,2,band=ACC)
    for i in range(3 if t>1 else 2):tower_col(m,w*.10+i*5,-d*.02,1.0,17,plat=2)
    flare(m,w*.44,-d*.43,36);
    if n<4:cab(m,-w*.28,.2,d*.32,20,4.4,9);roofkit(m,-w*.28,d*.32,17,7,4.6,3,.9,house=False)
def pitf(a):return 1+.10*math.sin(2*a+.7)+.07*math.sin(3*a+2.1)+.045*math.sin(7*a+.4)+.02*math.sin(13*a)
def iron_mine(m,t):
    """open-cast mine cut below ground (the terrain has a matching hole), crusher, conveyors and stockpiles"""
    w,d=134,114;px,pz=-20,-12;R=[27,33,40][t-1];SO=Mt('soil',(1.18,.98,.84),scale=17);n={0:56,1:30,2:14}[m.lod];an=np.linspace(0,2*np.pi,n,endpoint=False)
    rim=np.array([(px+R*1.03*pitf(q)*math.cos(q),pz+R*.86*pitf(q)*math.sin(q)) for q in an]);m.box(0,0,0,w,.14,d,SO,top=False)
    m.poly([(-w/2,d/2),(w/2,d/2),(w/2,-d/2),(-w/2,-d/2)],.14,SO,holes=[rim])
    nb=[3,4,5][t-1];prof=[(1.03,.14),(1.0,-.2)];rr=1.
    for i in range(nb):
        rr-=.055;prof.append((rr,-(i+1)*5.2+.5));rr-=.085;prof.append((rr,-(i+1)*5.2))
    prof+=[(rr*.5,-nb*5.2-.5),(.02,-nb*5.2-.7)];r=np.random.default_rng(4);k=len(prof);J=r.random((k,n));P=np.zeros((k,n,3))
    for j,(q,y) in enumerate(prof):
        for i,an_ in enumerate(an):
            g=pitf(an_)*(1 if j<2 else 1+(J[j,i]-.5)*.045);ramp=0 if j<2 or j>k-3 else 1.9*math.sin(an_+.6)+.7*(J[j,i]-.5);P[j,i]=(px+R*q*g*math.cos(an_),y+ramp*min(1,j/3),pz+R*.86*q*g*math.sin(an_))
    T=[];C1=Mt('rock',(1.12,.86,.70),scale=30);C2=Mt('soil',(1.35,1.02,.80),scale=22)
    for j in range(k-1):
        mt=C1 if j%2==1 else C2;pp=[];uu=[];II=[]
        for i in range(n):
            i2=(i+1)%n;a0,a1,b1,b0=P[j,i],P[j,i2],P[j+1,i2],P[j+1,i];base=len(pp);pp+=[a0,a1,b1,b0];ua=i/n*2*np.pi*R/mt.scale;ub=(i+1)/n*2*np.pi*R/mt.scale;v0=j*.35;v1=v0+max(.18,np.linalg.norm(a0-b0)/mt.scale);uu+=[(ua,v0),(ub,v0),(ub,v1),(ua,v1)]
            N=np.cross(a1-a0,b0-a0);II+=[(base,base+1,base+2),(base,base+2,base+3)] if N[1]>0 else [(base,base+2,base+1),(base,base+3,base+2)]
        pp=np.array(pp);II=np.array(II);F=np.cross(pp[II[:,1]]-pp[II[:,0]],pp[II[:,2]]-pp[II[:,0]]);nn=np.zeros_like(pp);[np.add.at(nn,II[:,c],F) for c in range(3)];nn/=np.maximum(np.linalg.norm(nn,axis=1,keepdims=True),1e-9);m._add(pp,nn,uu,II,mt)
    fl=-nb*5.2-.5
    if m.lod<2:
        for i in range(5):q=r.random()*6.28;s=r.random()*R*.26;m.lathe(px+s*math.cos(q),fl,pz+s*math.sin(q),[(2.8,0),(1.5,1.5),(.01,2.4)],C2,8)
        for i in range(2 if t<3 else 3):m.box(px-6+i*6,fl+.4,pz+4-i*5,5.2,1.5,2.6,YEL,a=i*.8);m.box(px-6+i*6,fl+1.9,pz+4-i*5,2.2,1.6,2.4,DGREY,a=i*.8);m.bar((px-6+i*6,fl+2.4,pz+4-i*5),(px-1+i*6,fl+4.8,pz+2-i*5),.5,YEL)
    hx,hz=46,-34;m.box(hx,.14,hz,12,14,12,Mt('ribbed',hexc('#9a8f7c')),top=ROOF);H=[20,24,28][t-1];lattice_mast(m,hx,hz,7,H,14.2,Mt('paint',hexc('#4a5a66')),.5)
    if m.lod<2:
        yy=14.2+H;m.push(hx,yy,hz)
        for s in(-1.2,1.2):m.tube([(2.6*math.cos(q),2.6*math.sin(q),s) for q in np.linspace(0,2*np.pi,13)],.2,RED)
        m.pop();m.bar((hx,yy,hz),(hx+12,1,hz+14),.5,DMETAL)
    hall(m,48,8,28,17,10,2.4,Mt('ribbed',hexc('#a69a86')),Mt('ribbed',hexc('#7a4a38')),2);conveyor(m,(hx,12,hz+4),(47,11,0));conveyor(m,(36,9,12),(6,13.5,43));cab(m,52,.14,36,18,4,8)
    for i in range([1,2,3][t-1]):x=2-i*17;m.lathe(x,.14,43,[(8.4,0),(4.4,4.4),(.5,8.2),(.01,8.3)],Mt('gravel',(.78,.46,.34)),{0:18,1:12,2:7}[m.lod])
    if t>1:m.mark(48,17,4,4,3)
def steelworks(m,t):
    """steel plant used for extra iron facilities on land parcels"""
    w,d=[(80,68),(84,72),(88,72)][t-1];lot(m,w,d,GRAVEL,.16,CONC,1.8);RU=Mt('ribbed',hexc('#8d8478'));hall(m,-w*.10,d*.12,w*.62,24,14,3,RU,Mt('ribbed',hexc('#6d5a50')),3,band=ACC)
    for i in range([1,1,2][t-1]):x=-w*.26+i*22;m.cyl(x,.16,-d*.26,5.4,20,RUST.t(1.1,1.,.95),r2=4.2,seg={0:22,1:12,2:8}[m.lod]);m.cyl(x,20,-d*.26,2.8,8,METAL,r2=1.8,seg=12);m.tube([(x,27,-d*.26),(x+6,24,-d*.26),(x+9,14,-d*.26+2)],1.1,METAL)
    chimney(m,w*.30,-d*.30,1.9,[34,40,46][t-1]);conveyor(m,(w*.40,2,d*.36),(w*.16,13,d*.16))
    for i in range([2,2,3][t-1]):m.lathe(w*.38-i*13,.16,d*.40 if i else d*.38,[(6,0),(3.2,3.2),(.4,5.8),(.01,5.9)],Mt('gravel',(.78,.46,.34)),{0:16,1:10,2:6}[m.lod])
    cab(m,-w*.36,.16,d*.40,14,4,7)
# ---------------------------------------------------------------- military
def barracks(m,t):
    w,d=[(80,68),(84,72),(104,84)][t-1];lot(m,w,d,DESERT,.14,CONC,1.6);wl=Mt('wincream',(.88,.86,.74))
    n=[2,3,4][t-1];
    for i in range(n):
        z=-d*.36+i*(16.5 if t<3 else 17.5)
        apartment(m,-w*.17,z,w*.5,10.5,2 if t<3 else 3,wl,i+1,balc=False,wall=SANDW,solar=i%2==0)
    office(m,w*.30,-d*.26,24,16,[3,4,5][t-1],Mt('officestone',(1.1,1.05,.92)),2,podium=False,crown='none')
    if m.lod<2:
        m.rect(w*.28,d*.18,w*.34,d*.40,.2,ASPH,sub=8);
        for i in range(5):m.rect(w*.28-w*.13+i*w*.065,d*.18,.18,d*.34,.24,LINE,sub=1e9)
    flag(m,w*.28,-d*.05,15);watch(m,w*.45,d*.43);watch(m,-w*.46,-d*.45)
    if t==3:hall(m,-w*.2,d*.38,34,13,7,2,OLIVE.t(*hexc('#8b8f74')) if False else Mt('ribbed',hexc('#8b8f74')),RIBG,3)
def watch(m,x,z,h=8,y=.14):
    if m.lod==2:m.box(x,y,z,2.4,h+3,2.4,SANDW);return
    for sx in(-1,1):
        for sz in(-1,1):m.bar((x+sx*1.6,y,z+sz*1.6),(x+sx*1.2,y+h,z+sz*1.2),.3,DMETAL)
    m.box(x,y+h,z,3.8,.25,3.8,DMETAL,bottom=True);m.box(x,y+h+.25,z,3.2,1.1,3.2,TANC);m.box(x,y+h+1.35,z,3.,1.2,3.,GLASS);m.box(x,y+h+2.55,z,4.2,.3,4.2,TANC,bottom=True)
    if m.lod==0:m.bar((x+1.9,y,z),(x+1.9,y+h,z),.5,DMETAL,h=.1);m.cyl(x+1.4,y+h+2.85,z+1.4,.3,.6,WPAINT)
def storage_hall(m,t):
    w,d=[(80,58),(84,62),(94,66)][t-1];lot(m,w,d,CONC,.14);b=Mt('ribbed',hexc('#a3a78f'))
    n=[2,3,3][t-1]
    for i in range(n):hall(m,(i-(n-1)/2)*w*.31 if n==3 else (i-.5)*w*.46,-d*.12,w*(.29 if n==3 else .42),d*.56,9,2.8,b,Mt('ribbed',hexc('#6d725f')),1 if n==3 else 2,ridge='z',vents=t>1)
    stack(m,-w*.26,d*.32,2,2,[1,2,3][t-1],5);stack(m,w*.22,d*.32,2,2,[2,2,3][t-1],9)
    if t==3:gantry(m,0,d*.32,w*.8,12,9)
def igloo(m,x,z,a=0,y=.14,L=24):
    m.push(x,y,z,a);e=Mt('sand',(.92,.9,.84));m.arch(0,0,0,17,6.6,L,e,None);m.box(0,0,L/2+.4,19,7,1.,CONC);hdoor(m,0,L/2+.95,6,4.6,0,col=(.4,.43,.36))
    for sg in(1,-1):m.quad((sg*9.5,0,L/2+.9),(sg*13,0,L/2+6),(sg*13,.8,L/2+6),(sg*9.5,7,L/2+.9),CONC);m.quad((sg*13,0,L/2+6),(sg*9.5,0,L/2+.9),(sg*9.5,7,L/2+.9),(sg*13,.8,L/2+6),CONC)
    n={0:9,1:6,2:4}[m.lod]
    if m.lod<2:m.quad((-8.5,0,-L/2),(8.5,0,-L/2),(3,6.3,-L/2+.2),(-3,6.3,-L/2+.2),e);m.quad((9,0,-L/2-5),(-9,0,-L/2-5),(-6,5.8,-L/2),(6,5.8,-L/2),e)
    if m.lod==0:
        for z in(-6,2):m.cyl(0,6.4,z,.4,1.3,METAL)
    m.pop()
def missile_storage(m,t):
    w,d=[(76,58),(82,64),(92,70)][t-1];lot(m,w,d,DESERT,.14,CONC,1.4);n=[2,3,3][t-1]
    for i in range(n):igloo(m,(i-(n-1)/2)*(27 if t<3 else 30),-d*.16)
    if t==3:
        for i in range(2):cab(m,-w*.32+i*18,.14,d*.34,14,5,9)
    if m.lod<2:m.rect(0,d*.20,w*.9,9,.2,ASPH);missile_rack(m,w*.30,d*.36);missile_rack(m,w*.14,d*.36)
def missile_mesh(m,x,y,z,L,r,vert=True,a=0,mt=None,el=0):
    """slender missile: ogive nose, bands, cruciform fins"""
    mt=mt or WPAINT;mm=M(m.lod);s={0:14,1:8,2:5}[m.lod]
    mm.lathe(0,0,0,[(r*.8,0),(r,.3),(r,L*.78),(r*.86,L*.87),(r*.5,L*.955),(.01,L)],mt,seg=s)
    mm.cyl(0,L*.72,0,r*1.015,L*.03,BLACK,cap=False,seg=s);mm.cyl(0,L*.3,0,r*1.015,L*.018,RED,cap=False,seg=s)
    for q in range(4):
        c,sn=math.cos(q*np.pi/2+.78),math.sin(q*np.pi/2+.78)
        for (y0,y1,sp) in((0,L*.16,r*1.9),(L*.62,L*.70,r*1.1)) if m.lod<2 else((0,L*.16,r*1.9),):
            p=[(r*.9*c,y0,r*.9*sn),((r+sp)*c,y0,(r+sp)*sn),((r+sp)*c,y0+(y1-y0)*.45,(r+sp)*sn),(r*.9*c,y1,r*.9*sn)];mm.quad(*p,mt.t(.6,.62,.6));mm.quad(*p[::-1],mt.t(.6,.62,.6))
    P,N,U,C,X,I=mm.merged()
    if not vert:
        e=el;Rz=np.array([[math.cos(np.pi/2-e),math.sin(np.pi/2-e),0],[-math.sin(np.pi/2-e),math.cos(np.pi/2-e),0],[0,0,1]]);P=P@Rz.T;N=N@Rz.T
    m.push(x,y,z,a);X0,Y0,Z0,A0=m.st[-1];c,sn=math.cos(A0),math.sin(A0);Q=np.array([[c,0,sn],[0,1,0],[-sn,0,c]])
    m.P.append(P@Q.T+[X0,Y0,Z0]);m.N.append(N@Q.T);m.U.append(U);m.C.append(C);m.X.append(X);m.I.append(I+m.n);m.n+=len(P);m.pop()
def missile_rack(m,x,z,a=0,y=.14):
    m.push(x,0,z,a);m.box(0,y,0,11,.7,4.4,DOLIVE)
    for i in range(3 if m.lod<2 else 1):missile_mesh(m,-5.2,y+1.3,-1.3+i*1.3,10.5,.42,vert=False)
    m.pop()
def missile_silo(m,t):
    w,d=[(78,66),(84,72),(94,80)][t-1];lot(m,w,d,DESERT,.14,CONC,1.6);n=[2,4,6][t-1]
    for i in range(n):
        x=(i%3-(1 if n>2 else .5))*24*(1 if n>2 else 1.2);z=-d*.24+(i//3)*23
        s={0:28,1:16,2:9}[m.lod];m.cyl(x,.14,z,8.4,.45,CONC,seg=s);m.cyl(x,.59,z,5.6,.9,DCONC,seg=s,cap=False);m.cyl(x,.62,z,5.2,.04,BLACK,seg=s);m.lathe(x,1.49,z,[(5.6,0),(4.6,0)],DCONC,s)
        op=i%2==0
        if op:missile_mesh(m,x,.7,z,9.5+t*1.6,1.35,mt=WPAINT)
        else:m.cyl(x,1.5,z,5.5,.8,Mt('metal',(.62,.66,.6)),seg=s)
        if op:m.push(x,1.5,z-6.4);m.box(0,0,0,9.5,1.4,.9,DMETAL);m.quad((-5,1.,0),(5,1.,0),(5,9.6,-3.6),(-5,9.6,-3.6),Mt('metal',(.62,.66,.6)));m.quad((5,1.,-.7),(-5,1.,-.7),(-5,9.6,-4.3),(5,9.6,-4.3),DMETAL);m.quad((5,1,0),(5,1,-.7),(5,9.6,-4.3),(5,9.6,-3.6),DMETAL);m.quad((-5,1,-.7),(-5,1,0),(-5,9.6,-3.6),(-5,9.6,-4.3),DMETAL);m.pop()
        if m.lod==0:
            k=20
            for q in range(k):a=2*np.pi*q/k;m.box(x+7.4*math.cos(a),.59,z+7.4*math.sin(a),1.1,.05,.5,LINEY if q%2 else BLACK,a=-a)
    cab(m,-w*.30,.14,d*.30,24,5,12,Mt('panel',(1.12,1.06,.92)));roofkit(m,-w*.30,d*.30,20,9,5.14,3,1.,house=False,mast=True);igloo(m,w*.28,d*.30,a=-np.pi/2,L=18)
    if t>1:watch(m,w*.45,-d*.44)
def air_defense(m,t):
    w,d=[(76,62),(82,70),(92,76)][t-1];lot(m,w,d,DESERT,.14,CONC,1.6);n=[2,4,6][t-1]
    for i in range(n):
        x=(i%3-(1 if n>2 else .5))*25;z=-d*.14+(i//3)*25;berm(m,x,z,9.5);sam(m,x,z+1,a=.0,tubes=4)
    cab(m,-w*.28,.14,-d*.38,20,4.4,9,Mt('panel',(1.12,1.06,.92)));roofkit(m,-w*.28,-d*.38,17,7,4.54,2,.9,house=False,mast=True);phased(m,w*.30,-d*.36,1.+.12*t)
def berm(m,x,z,r):
    if m.lod==2:return
    a0=-.6;a1=np.pi+.6;m.push(x,0,z);n=16 if m.lod==0 else 8;pr=[(r+3.4,.0),(r+1.6,2.1),(r+.6,2.1),(r-.6,0)]
    m.lathe(0,.14,0,pr,Mt('sand',(.88,.85,.78)),n,a0=a0,a1=a1);m.pop()
def sam(m,x,z,a=0,tubes=4,y=.14):
    """8x8 launcher vehicle with elevated canisters"""
    m.push(x,y,z,a);o=TANC
    if m.lod<2:
        for i in range(4):
            for s in(-1,1):m.push(-4+i*2.5+(.5 if i>1 else 0),.75,s*1.35);P=[];m.tube([(0,0,-.3),(0,0,.3)],.74,BLACK,seg=12 if m.lod==0 else 7);m.pop()
    m.box(0,.95,0,11.6,.7,2.7,o);m.box(5.,1.6,0,2.4,1.9,2.7,o);m.box(5.75,2.4,0,1.0,.9,2.5,GLASS,top=o);m.box(3.,1.6,0,1.4,1.2,2.5,DOLIVE)
    e=.95;L=7.6;bx,by=-5.,2.1
    for i in range(tubes):
        q=(i%2-.5)*1.25;u=(i//2)*1.2
        A=np.array([bx-u*math.sin(e),by+u*math.cos(e),q]);B=A+np.array([L*math.cos(e),L*math.sin(e),0]);m.bar(A,B,1.05,TANC.t(*hexc('#a08c62')),h=1.05)
        d=(B-A)/L;v=np.array([-math.sin(e),math.cos(e),0])*.52;s=np.array([0,0,.52]);c=[B-v-s,B-v+s,B+v+s,B+v-s];m.quad(*c,BLACK,sub=1e9)
    m.bar((-2,1.6,0),(-3.2,4.6,0),.35,STEEL)
    if m.lod==0:
        for sx in(-3.6,2.2):
            for s in(-1,1):m.box(sx,.0,s*1.9,.5,.95,.5,DMETAL)
    m.pop()
def phased(m,x,z,s=1.,y=.14):
    m.push(x,y,z);cab(m,0,0,0,9*s,3.4*s,7*s,Mt('panel',(1.12,1.06,.92)));y0=3.4*s
    P=[(-3.6*s,y0,3*s),(3.6*s,y0,3*s),(3.6*s,y0+7*s,.6*s),(-3.6*s,y0+7*s,.6*s)];m.quad(*P,Mt('panel',(.62,.68,.62),scale=4));B=[(3.6*s,y0,-2*s),(-3.6*s,y0,-2*s),(-3.6*s,y0+7*s,-.4*s),(3.6*s,y0+7*s,-.4*s)];m.quad(*B,OLIVE);m.quad(P[1],B[0],B[3],P[2],OLIVE);m.quad(B[1],P[0],P[3],B[2],OLIVE);m.quad(P[3],P[2],B[3],B[2],OLIVE);m.pop()
def radar(m,t):
    lot(m,40,40,DESERT,.14,CONC,1.4);o=Mt('panel',(1.1,1.08,1.0));m.box(-8,.14,-8,18,4.6,14,o,top=ROOFL);roofkit(m,-8,-8,15,11,4.74,3,.8,house=False)
    m.cyl(-8,4.74,-8,3.6,2.2,CONC);R=[4.4,5.2,6.][t-1];m.sphere(-8,6.6+R*.8,-8,R,Mt('panel',(1.6,1.6,1.62),scale=4.4,rough=.9),seg={0:22,1:13,2:8}[m.lod])
    h=[9,12,15][t-1];x,z=9,8;m.cyl(x,.14,z,2.2,h,CONC,r2=1.6,seg=14 if m.lod==0 else 8);m.cyl(x,h,z,2.6,.5,DMETAL,seg=14 if m.lod==0 else 8)
    if m.lod==0:rail(m,ring(x,h+.5,z,2.5,8),closed=True)
    m.push(x,h+.5,z,.5);m.box(0,0,0,1.8,2.4,1.8,DMETAL)
    r=[5,6.2,7.4][t-1];n={0:22,1:12,2:7}[m.lod];mm=M(m.lod);mm.lathe(0,0,0,[(.05,0),(r*.4,r*.045),(r*.75,r*.17),(r,r*.33)],WPAINT,seg=n);mm.lathe(0,-.12,0,[(r,r*.33),(r*.75,r*.17),(r*.4,r*.045),(.05,0)],WPAINT.t(.75,.77,.8),seg=n);
    if m.lod<2:
        for q in range(3):a=q*2.09;mm.bar((r*.9*math.cos(a),r*.3,r*.9*math.sin(a)),(0,r*.62,0),.16,DMETAL)
        mm.cyl(0,r*.56,0,.4,.8,DMETAL)
    P,N,U,C,X,I=mm.merged();e=1.05;Rx=np.array([[1,0,0],[0,math.cos(e),-math.sin(e)],[0,math.sin(e),math.cos(e)]]);P=P@Rx.T+[0,2.6,.9];N=N@Rx.T
    X0,Y0,Z0,A0=m.st[-1];c,sn=math.cos(A0),math.sin(A0);Q=np.array([[c,0,sn],[0,1,0],[-sn,0,c]]);m.P.append(P@Q.T+[X0,Y0,Z0]);m.N.append(N@Q.T);m.U.append(U);m.C.append(C);m.X.append(X);m.I.append(I+m.n);m.n+=len(P);m.pop()
    if t>1:lattice_mast(m,12,-12,2.4,24+t*3)
def hangar(m,x,z,w=30,d=30,h=13,a=0,open_=True,y=.16,mt=None):
    m.push(x,0,z,a);mt=mt or Mt('ribbed',hexc('#b4b8ac'));m.arch(0,y,0,w,h,d,mt,None,wall=4)
    # front frame + rear wall
    n={0:12,1:8,2:5}[m.lod];t=np.linspace(0,np.pi,n+1);X=np.cos(t)*w/2;Y=4+np.sin(t)*(h-4)
    for sg,zz in((-1,-d/2),(1,d/2-(5 if open_ else 0))):
        pts=[(w/2,0)]+list(zip(X,Y))+[(-w/2,0)];P=np.array([[p[0]*sg,y+p[1],zz] for p in pts]);k=5.2;P=np.concatenate([P,[[0,y,zz]]]);m0=len(P)-1
        mm=(BLACK.t(.05,.055,.06) if open_ and sg>0 else RIBG);m._add(P,[[0,0,sg]]*len(P),np.stack([P[:,0]/k,-P[:,1]/k],1),[[m0,i,i+1] for i in range(m0-1)],mm)
    if m.lod<2:
        for i in range(n):
            a_,b_=(X[i],y+Y[i],d/2+.1),(X[i+1],y+Y[i+1],d/2+.1);m.bar(a_,b_,.7,CONC)
        for sg in(1,-1):m.box(sg*w/2,y,d/2+.1,.8,4,.8,CONC);hdoor(m,sg*(w/2-3.4),d/2-.3,5.6,h*.62,y,col=(.6,.63,.6))
        if m.lod==0:m.rect(0,d/2-2.5,w-1,5,y+.02,CONC)
        for i in range(3):m.box(0,y+h-.3,-d/2+(i+.5)*d/3,2.2,1.1,2.2,METAL)
    m.pop()
def ctower(m,x,z,h=30,y=.16):
    cab(m,x,y,z,14,5,12);m.cyl(x,y,z,3.4,h,CONC,r2=2.7,seg={0:12,1:8,2:6}[m.lod]);s={0:16,1:10,2:7}[m.lod];Y=y+h
    m.lathe(x,Y-1.5,z,[(2.7,0),(5.2,1.9)],PANELW,seg=s);m.cyl(x,Y+.4,z,5.2,1.1,PANELW,seg=s);m.lathe(x,Y+1.5,z,[(4.8,0),(5.8,2.8)],GLASS,seg=s);m.cyl(x,Y+4.3,z,6.2,.7,WHITE,seg=s,bottom=True);m.cyl(x,Y+5,z,2.4,1.4,WHITE,seg=s);m.cyl(x,Y+6.4,z,.1,6,WPAINT,seg=5)
    if m.lod==0:rail(m,ring(x,Y+1.5,z,5.7,12),closed=True)
def military_airport(m,t):
    """apron, hangars, tower; the runway itself belongs to the ground plan"""
    w,d=[(150,62),(170,66),(190,70)][t-1];m.box(0,0,0,w,.16,d,CONC,top=False);m.rect(0,0,w,d,.16,Mt('panel',(.95,.95,.92),scale=22),sub=10)
    n=[3,4,5][t-1]
    for i in range(n):hangar(m,-w/2+20+i*33,-d/2+17,30,28,13)
    ctower(m,w/2-14,-d/2+12,[24,30,36][t-1]);m.box(w/2-14,.16,8,22,7,14,OS,top=ROOF);parapet(m,w/2-14,8,22,14,7.2);roofkit(m,w/2-14,8,18,11,7.2,3,.8)
    if m.lod<2:
        for i in range(n):m.rect(-w/2+20+i*33,14,.35,30,.2,LINEY,sub=1e9)
        m.rect(0,d/2-6,w-8,.4,.2,LINEY,sub=1e9);tank_v(m,-w/2+6,d/2-9,4,6,OLIVE,stair=False);tank_v(m,-w/2+6,d/2-20,4,6,OLIVE,stair=False)
def civil_airport(m,t):
    w,d=[(150,64),(170,68),(190,72)][t-1];m.box(0,0,0,w,.16,d,CONC,top=False);m.rect(0,0,w,d,.16,Mt('panel',(1.,1.,.98),scale=22),sub=10)
    W=w*.6;D=24;z=-d/2+16;g=Mt('glassdark',(1.3,1.55,1.75));m.box(0,.16,z,W,9,D,g,top=ROOFL)
    # sweeping roof
    n={0:14,1:8,2:4}[m.lod];rf=Mt('metal',(1.45,1.47,1.5),rough=.8,metal=.3)
    for i in range(n):
        a0,a1=i/n,(i+1)/n;Y=lambda f:9.4+4.5*math.sin(f*np.pi)+.8*math.sin(f*np.pi*3);X=lambda f:-W/2-5+(W+10)*f
        for q,dz,up in((0,0,1),):
            m.quad((X(a0),Y(a0),z+D/2+6),(X(a1),Y(a1),z+D/2+6),(X(a1),Y(a1),z-D/2-4),(X(a0),Y(a0),z-D/2-4),rf);m.quad((X(a1),Y(a1)-.7,z+D/2+6),(X(a0),Y(a0)-.7,z+D/2+6),(X(a0),Y(a0)-.7,z-D/2-4),(X(a1),Y(a1)-.7,z-D/2-4),rf)
            m.quad((X(a0),Y(a0)-.7,z+D/2+6),(X(a1),Y(a1)-.7,z+D/2+6),(X(a1),Y(a1),z+D/2+6),(X(a0),Y(a0),z+D/2+6),rf);m.quad((X(a0),9.1,z+D/2),(X(a1),9.1,z+D/2),(X(a1),Y(a1)-.7,z+D/2),(X(a0),Y(a0)-.7,z+D/2),g)
    if m.lod<2:
        for i in range(int(W/12)+1):x=-W/2+i*12;m.tube([(x,.16,z+D/2+4.6),(x,9.2,z+D/2+4.6)],.4,WPAINT)
        for i in range([3,4,5][t-1]):
            x=-W*.4+i*W*.8/max(1,[3,4,5][t-1]-1);m.box(x,3.2,z+D/2+9,3,3,16,g,top=rf);m.box(x,.16,z+D/2+16,1.2,3.1,1.2,DMETAL)
    ctower(m,-w/2+14,-d/2+13,[28,34,42][t-1])
    if t>=2:office(m,w/2-18,-d/2+16,24,16,4,SILV,3,podium=False,crown='none')
    if m.lod<2:
        for i in range(5):m.rect(-w*.36+i*w*.18,d/2-18,.35,30,.2,LINEY,sub=1e9)
        m.rect(0,d/2-4,w-8,.4,.2,LINEY,sub=1e9)
def naval_base(m,t):
    """quay, piers, dry dock & cranes. sea is towards +x"""
    w,d=[(100,110),(110,120),(120,130)][t-1];q=Mt('panel',(.92,.92,.9),scale=16);m.box(-w*.18,-4,0,w*.64,4.25,d,DCONC,top=False);m.rect(-w*.18,0,w*.64,d,.25,q,sub=9)
    xe=-w*.18+w*.32;n=[2,2,3][t-1]
    for i in range(n):
        z=(i-(n-1)/2)*d*(.42 if n==3 else .5);L=w*.42+20;m.box(xe+L/2,-4,z,L,4.1,9,DCONC,top=False);m.rect(xe+L/2,z,L,9,.1,q,sub=9)
        if m.lod<2:
            for k in range(int(L/7)):
                for s in(-1,1):m.cyl(xe+4+k*7,.1,z+s*4.1,.28,.6,DGREY,seg=7);m.cyl(xe+4+k*7,-4,z+s*4.6,.5,3.8,BLACK,seg=6)
            m.rect(xe+L/2,z,L,.3,.16,LINEY,sub=1e9)
        if i==n-1:gantry(m,xe+14,z,8,17,9,y=.1,a=np.pi/2,out=16)
    hall(m,-w*.32,-d*.28,w*.28,d*.32,15,3,Mt('ribbed',hexc('#aab6bd')),RIBB,2,ridge='x');office(m,-w*.32,d*.14,26,16,[3,4,6][t-1],OS,3,podium=False,crown='none');stack(m,-w*.06,d*.36,2,3,2,4);stack(m,-w*.32,d*.40,2,2,2,8)
    if t==3:tcrane(m,-w*.08,-d*.08,34,28,a=.5)
    lattice_mast(m,-w*.44,d*.44,2.4,26)
# ---------------------------------------------------------------- agriculture & utilities
def farms(m,t):
    w,d=[(80,68),(84,72),(130,100)][t-1];m.box(0,0,0,w,.14,d,SOIL,top=False);m.rect(0,0,w,d,.14,Mt('soil',(1.1,1.05,.95)),sub=9)
    crops=['#7f9a3a','#5f8a34','#b39a3f','#6b8f3f','#4e7d36','#98a344'];n=[3,4,6][t-1];fw=(w-8)/(n if t<3 else 3)
    for i in range(n):
        x=-w/2+4+fw*((i%3 if t==3 else i)+.5);z=d*.18 if t<3 else(-d*.04+(i//3)*d*.32);dd=d*.5 if t<3 else d*.29;crop(m,x,z,fw-3,dd,hexc(crops[i%6]))
    zb=-d*.34;gh=[2,3,5][t-1]
    for i in range(gh):greenhouse(m,-w/2+9+i*11.5,zb,9.5,d*.24)
    bx=w*.30;hall(m,bx,zb,20,14,6.5,3.4,Mt('ribbed',hexc('#8d3f2e')),RIBG,1,vents=False);silo(m,bx-15,zb-2,3.1,12);silo(m,bx-15,zb+5.4,2.6,9)
    if t==3:hall(m,bx+4,-d*.18,24,10,5,2.4,Mt('ribbed',hexc('#c9bfa8')),RIBG,3,vents=False)
def crop(m,x,z,w,d,c,y=.14):
    mt=Mt('grass',tuple(min(1.6,q*4.6) for q in c),scale=5.);so=Mt('soil',(.85,.75,.65))
    m.rect(x,z,w,d,y+.03,so,sub=9)
    if m.lod==2:m.rect(x,z,w,d,y+.5,mt);return
    p=2.4 if m.lod==0 else 4.8;n=int(w/p)
    for i in range(n):
        xx=x-w/2+(i+.5)*w/n;bw=w/n*.66;h=.85;m.quad((xx-bw/2,y,z+d/2),(xx-bw/2,y,z-d/2),(xx-bw*.2,y+h,z-d/2),(xx-bw*.2,y+h,z+d/2),mt);m.quad((xx+bw/2,y,z-d/2),(xx+bw/2,y,z+d/2),(xx+bw*.2,y+h,z+d/2),(xx+bw*.2,y+h,z-d/2),mt);m.quad((xx-bw*.2,y+h,z+d/2),(xx+bw*.2,y+h,z+d/2),(xx+bw*.2,y+h,z-d/2),(xx-bw*.2,y+h,z-d/2),mt)
        if m.lod==0:m.quad((xx-bw/2,y,z+d/2),(xx+bw/2,y,z+d/2),(xx+bw*.2,y+h,z+d/2),(xx-bw*.2,y+h,z+d/2),mt)
def greenhouse(m,x,z,w,d,y=.14):
    g=Mt('glassband',(1.5,1.75,1.65),rough=1.6,metal=.35,scale=6);m.push(x,y,z);m.arch(0,0,0,w,5.4,d,Mt('plaster',(1.1,1.2,1.16),rough=.35,metal=.25,scale=5),Mt('plaster',(1.,1.1,1.06),rough=.35,metal=.25),wall=2.2)
    if m.lod==0:
        k=int(d/3)
        for i in range(k+1):
            zz=-d/2+i*d/k;t=np.linspace(0,np.pi,7);P=[(w/2*1.01,0,zz)]+[(math.cos(q)*w/2*1.01,2.2+math.sin(q)*3.26,zz) for q in t]+[(-w/2*1.01,0,zz)]
            for a,b in zip(P[:-1],P[1:]):m.bar(a,b,.13,WPAINT)
    m.pop()
def water(m,t):
    w,d=[(80,66),(84,72),(104,84)][t-1];lot(m,w,d,GRASS,.16,CONC,1.6);n=[2,3,4][t-1];wt=Mt('paint',hexc('#1f5f63'),rough=.10,metal=.25)
    for i in range(n):
        R=11 if t<3 else 12.5;x=-w/2+R+5+(i%2)*(2*R+5);z=-d/2+R+5+(i//2)*(2*R+5);s={0:36,1:20,2:11}[m.lod]
        m.cyl(x,.16,z,R,2.2,CONC,seg=s,cap=False);m.lathe(x,.16,z,[(R,2.2),(R-.6,2.2),(R-.6,1.5)],CONC,s);m.cyl(x,1.56,z,R-.6,.03,wt,seg=s);m.cyl(x,.16,z,1.4,3.4,CONC,seg=12)
        if m.lod<2:
            m.push(x,3.1,z,.6+i);m.bar((0,0,0),(R-.4,0,0),1.1,METAL,h=.3)
            if m.lod==0:rail(m,[(0,.15,.5),(R-.4,.15,.5)]);rail(m,[(0,.15,-.5),(R-.4,.15,-.5)])
            m.pop()
    bx=w*.28
    for i in range([2,3,4][t-1]):
        z=-d*.34+i*10;m.box(bx,.16,z,w*.32,1.6,8.4,CONC,top=False);m.rect(bx,z,w*.32,8.4,1.76,CONC);m.rect(bx,z,w*.32-1.2,7.2,1.78 if m.lod==2 else 1.8,wt)
        if m.lod==0:
            for q in range(4):m.box(bx-w*.12+q*w*.08,1.7,z,.5,.35,8.4,METAL)
    cab(m,-w*.26,.16,d*.34,26,6,11);roofkit(m,-w*.26,d*.34,22,8,6.16,5,.9,house=False);tank_v(m,w*.12,d*.34,5,8,Mt('paint',hexc('#a9c6d2')),stair=m.lod==0);tank_v(m,w*.30,d*.34,5,8,Mt('paint',hexc('#a9c6d2')),stair=m.lod==0)
    watertower(m,w*.43,d*.36)
def watertower(m,x,z,h=20,y=.16):
    m.cyl(x,y,z,1.9,h,CONC,r2=1.5,seg=12 if m.lod==0 else 7);s={0:24,1:14,2:8}[m.lod];m.lathe(x,y+h-1,z,[(1.5,0),(5.6,4),(6.2,6.4),(5.8,8),(3,9.4),(.01,9.8)],Mt('concrete',(1.3,1.32,1.34)),seg=s);m.lathe(x,y+h-1,z,[(6.24,5.9),(6.24,6.9)],ACC,seg=s)
def solarfarm(m,t=1):
    m.box(0,0,0,70,.12,50,GRAVEL,top=False);m.rect(0,0,70,50,.12,GRAVEL)
    n=8 if m.lod<2 else 8
    for i in range(n):
        z=-21+i*6;m.quad((-33,.9,z+1.9),(33,.9,z+1.9),(33,3.1,z-1.6),(-33,3.1,z-1.6),SOLAR,sub=12 if m.lod==0 else 1e9)
        if m.lod<2:
            m.quad((33,.8,z+1.9),(-33,.8,z+1.9),(-33,3.,z-1.6),(33,3.,z-1.6),DMETAL)
            for k in range(8):m.bar((-30+k*8.6,.1,z),(-30+k*8.6,2,z),.2,METAL)
def park_pavilion(m,t=1):
    m.cyl(0,0,0,9,.3,PLAZA,seg=20);n=8
    for i in range(n):a=2*np.pi*i/n;m.cyl(6.6*math.cos(a),.3,6.6*math.sin(a),.28,3.6,WPAINT,seg=7)
    s={0:24,1:14,2:8}[m.lod];m.lathe(0,3.9,0,[(8,0),(8,.35),(3,1.9),(.01,2.6)],Mt('metal',(1.1,1.12,1.1),rough=.9,metal=.3),s);m.lathe(0,3.85,0,[(.01,0),(8,0)],WHITE,s)
def fountain(m,t=1):
    s={0:44,1:24,2:12}[m.lod];wt=Mt('paint',hexc('#2a8094'),rough=.1,metal=.2)
    m.lathe(0,0,0,[(13,0),(13,.9),(12.2,.9),(12.2,.5)],STONE,s);m.cyl(0,.5,0,12.2,.05,wt,seg=s);m.lathe(0,0,0,[(5.4,.5),(5.8,1.8),(5.2,1.8),(5.1,1.5)],STONE,s);m.cyl(0,1.5,0,5.2,.05,wt,seg=s);m.lathe(0,0,0,[(.7,1.5),(.6,3.4),(2.4,4.3),(2.2,4.4)],STONE,20 if m.lod==0 else 10);m.cyl(0,4.2,0,2.2,.06,wt,seg=20 if m.lod==0 else 10)
def bridge_deck(m,t=1):pass
# ---------------------------------------------------------------- city fabric (instanced fillers)
def F(fn,*a,lotmat=PAVER,lw=0,ld=0,**k):
    def g(m,t=1):
        if lw:lot(m,lw,ld,lotmat,.18,SIDE,2)
        fn(m,0,0,*a,**k)
    return g
def of_stage(m,t=1):
    lot(m,48,44,PLAZA);office(m,0,-2,28,24,30,BLUEG,3,fins=STEEL,crown='louver',setb=1)
def of_twin(m,t=1):
    lot(m,64,44,PLAZA);shopbase(m,0,0,54,32,.2,6);office(m,-15,0,18,20,26,TEAL,5,podium=False,crown='slant',y=6.2);office(m,15,0,18,20,21,TEAL,6,podium=False,crown='slant',y=6.2)
def campus(m,t=1):
    lot(m,72,52,PLAZA);office(m,-20,-8,24,18,6,SILV,2,crown='none');office(m,16,-10,34,16,5,OB,3,crown='none');lawn(m,-18,15,28,14);lawn(m,18,14,28,16)
def rowshops(m,t=1):
    lot(m,64,26,PAVER);c=[WC,WB,WW,Mt('wincream',(.95,.85,.72))]
    for i in range(4):
        w=14.5;x=-22.5+i*15;fl=2+(i*7)%3;shopbase(m,x,-2,w,14,.2,4.6);m.box(x,4.8,-2,w-.1,fl*3.5,13.4,c[i],top=ROOF);parapet(m,x,-2,w,13.6,4.8+fl*3.5,1.,mt=WHITE);roofkit(m,x,-2,w*.9,10,4.8+fl*3.5,i+4,1.,house=i%2==0)
        if m.lod==0:m.box(x,3.9,5.6,w*.86,.14,2.2,Mt('paint',hexc(['#8f3a2c','#2f5f7a','#b07a2a','#3d6b4a'][i]),rough=1.5),bottom=True)
def school(m,t=1):
    lot(m,78,58,PAVER);apartment(m,-12,-16,48,14,3,Mt('winbrick',(1.05,1.02,1.)),2,balc=False,solar=True);apartment(m,-29,8,14,34,3,Mt('winbrick',(1.05,1.02,1.)),3,balc=False);hall(m,24,8,24,20,8,2.4,PANELW,RIBB,1);m.rect(-2,12,26,24,.24,Mt('asphalt',hexc('#a5563c') if False else (2.2,.95,.7)),sub=8)
    if m.lod==0:
        for z in(1,12,23):m.rect(-2,z,24,.16,.28,LINE,sub=1e9)
        for x in(-14,10):m.rect(x,12,.16,22,.28,LINE,sub=1e9)
def villas(k):
    def g(m,t=1):
        lot(m,78,56,PAVER,.16,SIDE,1.4)
        for i in range(3):
            for j in range(2):villa(m,(i-1)*25.4,(-13.6 if j==0 else 13.6),a=np.pi if j==0 else 0,kind=i+j*3+k)
    return g
def warehouse(m,t=1):
    lot(m,72,48,CONC,.16);hall(m,-6,-6,54,26,9,2.4,Mt('ribbed',(1.25,1.27,1.28)),RIBG,5,band=RIBB);stack(m,-14,17,2,2,2,4);m.box(29,.2,-8,10,6,14,SILV,top=ROOFL)
def logistics(m,t=1):
    lot(m,96,56,ASPH,.14,CONC,1.6);stack(m,-24,-12,3,5,3,1);stack(m,20,-12,3,5,3,2);gantry(m,-2,-12,92,15,12,mt=RED);stack(m,-24,14,3,3,2,7);cab(m,28,.16,16,24,5,10);roofkit(m,28,16,20,8,5.16,3,1.,house=False)
def tankfarm(m,t=1):
    lot(m,78,54,GRAVEL,.14,CONC,1.4)
    for i in range(6):tank_v(m,-25+(i%3)*25,-13+(i//3)*25,8.6,9+i%2*2,WPAINT if i%2 else Mt('paint',hexc('#d3cbb6')),band=RIBB if i==1 else None)
    piperack(m,(-36,0),(36,0),2.2,2.4,4,3)
def stadium(m,t=1):
    lot(m,128,104,PLAZA,.16);s={0:56,1:32,2:18}[m.lod];g=Mt('grass',(1.1,1.2,1.))
    n=s;t_=np.linspace(0,2*np.pi,n+1)
    def E(a,b,y):return[(a*np.sign(math.cos(q))*abs(math.cos(q))**.72,y,b*np.sign(math.sin(q))*abs(math.sin(q))**.72) for q in t_]
    rings=[(E(58,46,.2),E(60,48,17),Mt('ribbed',(1.3,1.32,1.34))),(E(60,48,17),E(43,31,19.5),Mt('metal',(1.4,1.42,1.45),rough=.9,metal=.3)),(E(52,40,13),E(36,24,1.2),Mt('concrete',hexc('#6f8fa8'))),(E(44,32,19),E(58,46,16),DMETAL)]
    for A,B,mt in rings:
        for i in range(n):m.quad(A[i+1],A[i],B[i],B[i+1],mt,sub=1e9)
    m.rect(0,0,66,42,.3,g,sub=14)
    if m.lod<2:
        for q in(-32,0,32):m.rect(q,0,.4,40,.34,LINE,sub=1e9)
        for z in(-20,20):m.rect(0,z,64,.4,.34,LINE,sub=1e9)
        for sx in(-1,1):
            for sz in(-1,1):lattice_mast(m,sx*50,sz*40,2.4,34);m.box(sx*48,35,sz*38,7,4,.6,WPAINT,a=sx*sz*.7)
# construction overlay for buildings being upgraded
def scaffold(m,t=1):
    """tower crane and site clutter placed next to a building under construction"""
    tcrane(m,0,0,38,30,a=0);m.box(10,.2,4,6,2.6,2.5,Mt('ribbed',hexc('#c4c7c9'),scale=2.6));m.box(9,.2,9,4,1.1,2.4,Mt('concrete',(.9,.8,.62)))
    for i in range(4 if m.lod<2 else 1):m.box(-7,.2+i*.35,6+i*.1,6,.3,1.6,RUST.t(1.6,1.3,1.1))
def emptyplot(m,t=1):
    """serviced land parcel waiting for a building"""
    w,d=78,66;m.box(0,0,0,w,.14,d,DESERT,top=False);m.rect(0,0,w,d,.14,Mt('desert',(1.02,1.,.95)),sub=11)
    if m.lod<2:
        for sx,sz,ww,dd in((0,d/2-.7,w,1.4),(0,-d/2+.7,w,1.4),(w/2-.7,0,1.4,d),(-w/2+.7,0,1.4,d)):m.rect(sx,sz,ww,dd,.18,SIDE)
        for sx in(-1,1):
            for sz in(-1,1):m.cyl(sx*(w/2-5),.14,sz*(d/2-5),.12,1.7,RED,seg=6);m.box(sx*(w/2-5),.14,sz*(d/2-5),1.4,.2,1.4,CONC)
        m.rect(0,d/2-9,12,16,.17,GRAVEL);r=np.random.default_rng(2)
        for i in range(3):m.lathe(-22+i*8,.14,-18+i*3,[(4,0),(2,1.8),(.01,2.7)],Mt('sand',(.95,.9,.8)),10)
        m.box(22,.14,16,6,2.6,2.4,Mt('ribbed',hexc('#d9dbd8'),scale=2.6));m.box(-26,1.,24,5,3,.2,ACC);m.cyl(-28,.14,24,.12,1.6,DGREY,seg=5);m.cyl(-24,.14,24,.12,1.6,DGREY,seg=5)
GAME={'palace':palace,'residential':residential,'hospital':hospital,'market':market,'oil':oil,'power':power,'tank_factory':tank_factory,'barracks':barracks,'missile_silo':missile_silo,'air_defense':air_defense,'military_airport':military_airport,'civil_airport':civil_airport,'farms':farms,'water':water,'missile_storage':missile_storage,'equipment_storage':storage_hall,'radar':radar,'iron_mine':iron_mine,'steelworks':steelworks,'oil_refinery':oil_refinery,'gas_plant':gas_plant,'plastic_factory':factory_plastic,'food_factory':food_factory,'naval_base':naval_base}
FILL={'of_blue':F(office,26,24,22,BLUEG,3,crown='louver',fins=STEEL,lw=42,ld=40,lotmat=PLAZA),'of_stage':of_stage,'of_twin':of_twin,
 'of_round':F(office,28,24,27,TEAL,4,crown='heli',shape='round',lw=44,ld=42,lotmat=PLAZA),'of_curve':F(office,40,22,18,BLUEG,5,crown='none',shape='curve',lw=56,ld=40,lotmat=PLAZA),
 'of_beige':F(office,28,22,19,FB,6,crown='louver',lw=44,ld=38,lotmat=PLAZA),'of_dark':F(office,26,24,25,FD,7,crown='louver',lw=42,ld=40,lotmat=PLAZA),'of_grid':F(office,34,20,14,GG,8,crown='none',lw=50,ld=36,lotmat=PLAZA),
 'of_silver':F(office,30,24,16,SILV,9,crown='louver',lw=46,ld=40,lotmat=PLAZA),'of_spire':F(office,24,24,34,BRONZE,10,crown='spire',shape='chamfer',setb=1,lw=42,ld=42,lotmat=PLAZA),
 'mid_stone':F(office,38,18,7,OS,11,crown='none',lw=50,ld=30),'mid_brown':F(office,36,18,8,OB,12,crown='none',lw=48,ld=30),
 'ap_cream':F(apartment,38,15,8,WC,1,shop=True,lw=50,ld=30),'ap_white':F(apartment,34,15,11,WW,2,lw=46,ld=30),'ap_brick':F(apartment,42,15,6,WB,3,lw=54,ld=30),
 'res_a':F(restower,22,0,lw=42,ld=40),'res_b':F(restower,17,1,lw=42,ld=40),'res_c':F(restower,27,2,lw=42,ld=40),
 'campus':campus,'rowshops':rowshops,'school':school,'villas_a':villas(0),'villas_b':villas(1),'warehouse':warehouse,'logistics':logistics,'tankfarm':tankfarm,'solarfarm':solarfarm,'stadium':stadium}
CIVIC={'mosque':mosque,'telecom':telecom,'monument':monument,'fountain':fountain,'pavilion':park_pavilion,'fuel_station':fuel_station,'scaffold':scaffold,'emptyplot':emptyplot}
