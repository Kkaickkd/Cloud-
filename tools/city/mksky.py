"""Poly Haven kloofendal_48d_partly_cloudy_puresky (CC0) -> small IBL .hdr + visible sky webp"""
import numpy as np,sys
from PIL import Image
src,out=sys.argv[1:3]
def read(p):
    b=open(p,'rb').read();i=b.index(b'\n\n')+2;j=b.index(b'\n',i);_,h,_,w=b[i:j].split();h,w=int(h),int(w);d=np.frombuffer(b[j+1:],np.uint8);k=0;im=np.zeros((h,w,4),np.uint8)
    for y in range(h):
        k+=4
        for c in range(4):
            x=0
            while x<w:
                n=int(d[k]);k+=1
                if n>128:im[y,x:x+n-128,c]=d[k];x+=n-128;k+=1
                else:im[y,x:x+n,c]=d[k:k+n];x+=n;k+=n
    e=im[...,3].astype(np.int32);return im[...,:3].astype(np.float32)*np.ldexp(1.,e-136)[...,None]*(e>0)[...,None]
def write(p,a):
    h,w,_=a.shape;m=a.max(2);f,e=np.frexp(np.maximum(m,1e-32));s=np.where(m>1e-9,f*256/np.maximum(m,1e-32),0)
    rgbe=np.dstack([np.clip(a*s[...,None],0,255),np.where(m>1e-9,e+128,0)]).astype(np.uint8)
    with open(p,'wb') as fo:
        fo.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n'+f'-Y {h} +X {w}\n'.encode())
        for y in range(h):
            fo.write(bytes([2,2,w>>8,w&255]))
            for c in range(4):
                r=rgbe[y,:,c].tobytes()
                for x in range(0,w,128):
                    ch=r[x:x+128];fo.write(bytes([len(ch)])+ch)
def down(a,k):h,w,c=a.shape;return a.reshape(h//k,k,w//k,k,c).mean((1,3))
a=read(src);h,w,_=a.shape
lum=a.mean(2);y,x=np.unravel_index(lum.argmax(),lum.shape);print('sun uv',x/w,y/h,'el',90-180*y/h,'max',lum.max(),'mean upper',a[:h//2].mean((0,1)),'horizon',a[h//2-30:h//2-8].mean((0,1)))
# IBL: clamp the sun disc (the directional light supplies it), warm ground bounce below horizon
ib=np.minimum(a,6.);g=np.array([.42,.37,.30])*a[:h//2].mean()*1.15
t=np.clip((np.arange(h)/h-.5)/.02,0,1)[:,None,None];ib=ib*(1-t)+g*t
write(out+'/sky-ibl.hdr',down(ib,8))
# visible dome: upper half, compressed t=L/(1+L), sRGB-ish gamma 2
up=a[:h//2+16];up=np.minimum(up,30);v=(up/(1+up))**.5
Image.fromarray((v*255+.5).astype(np.uint8)).save(out+'/sky-dome.webp',quality=86,method=6)
Image.fromarray((v*255).astype(np.uint8)).resize((1024,260)).save('/home/user/lab/sky_prev.jpg')
