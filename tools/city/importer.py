"""Blender (bpy) importer: CC0 vehicle meshes -> /tmp/imp/<name>.npz with 3 LODs in the kit vertex layout.
run through Blender's python:  lab/bl.sh importer.py [name ...]"""
import sys,os,re,glob,math;sys.path.insert(0,'/home/user/lab');sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from blinit import bpy
import numpy as np
from mathutils import Matrix
S='/tmp/src/';g=lambda p:glob.glob(S+p,recursive=True)[0]
TANK=g('misc-modern-tanks/**/Tank_Coll*');JET=g('fighter-jets/**/basic_*.blend') if os.path.isdir(S+'fighter-jets') else '';JET=[f for f in glob.glob(S+'fighter-jets/**',recursive=True) if os.path.isfile(f)][0]
ADV=[f for f in glob.glob(S+'adversary-aircraft/**',recursive=True) if os.path.isfile(f)][0]
SAND='#a8946a';SAND2='#8d7a55';DK='#3a3c36';OL='#5d6347';OL2='#4b5138';GY='#8f979d';GY2='#6d767e';LG='#b9c0c4'
def mil(base,alt):  # tank collection materials -> camouflage pair by luminance
    def f(n,c):
        l=.3*c[0]+.59*c[1]+.11*c[2]
        return (DK,1.2,.2) if l<.035 else (alt,1.6,.05) if l<.12 else (base,1.7,.05)
    return f
def jet(base,alt):
    def f(n,c):
        n=n.lower()
        if 'black' in n:return('#1a2026',.35,.3)
        if 'glass' in n:return('#1d2a33',.2,.4)
        if 'dark' in n:return(alt,1.1,.25)
        if 'red' in n:return('#9b3a30',1.2,.1)
        return(base,1.15,.12)
    return f
def tree(o):
    r=[o]
    for c in o.children:r+=tree(c)
    return r
# name: file, roots(+children), yaw deg so that nose looks to +x, metres per unit or target length, colour fn, face targets
IT={
 'tank_a':(TANK,['T72_hull'],180,.1,mil(SAND,SAND2),(1400,420,110)),
 'tank_b':(TANK,['hull.001'],180,.1,mil(SAND,SAND2),(1900,460,120)),
 'tank_c':(TANK,['m60_hull.003','m60a1_turret.003'],180,.1,mil(OL,OL2),(1500,430,110)),
 'ifv':(TANK,['BMP2_hull'],180,.1,mil(SAND,SAND2),(1500,380,100)),
 'apc':(TANK,['marder1a2_turret'],180,.1,mil(OL,OL2),(1600,400,110)),
 'spaag':(TANK,['SIDAM_25_hull'],180,.1,mil(SAND,SAND2),(1300,380,100)),
 'truck_mil':(TANK,['truck_2.001'],180,.1,mil(OL,OL2),(1200,340,90)),
 'humvee':(TANK,['HUMVEE'],180,.1,mil(SAND,SAND2),(700,240,70)),
 'jet_a':(JET,['f15_eagle'],0,.1,jet(GY,GY2),(2300,620,150)),
 'jet_b':(JET,['eurofighter'],0,.1,jet(LG,GY2),(1700,520,130)),
 'jet_c':(JET,['rafale_B'],0,.1,jet(GY2,DK),(2000,560,140)),
 'jet_d':(ADV,['mig29'],90,.1,jet('#9aa7ad',GY2),(2100,560,140)),
 'jet_e':(ADV,['Chengdu_J_20'],90,.1,jet('#6e7880','#4a525a'),(2100,560,140)),
 'cargo':(JET,['s3_Viking'],0,.16,jet(LG,GY2),(2500,640,160)),
 'boat_pt':(S+'patrol-boat/pt-boat_3.blend','*',0,('len',26),None,(3600,900,220)),
 'sub':(S+'ballistic-missile-submarine/missilesub1.blend','*',0,('len',84),lambda n,c:('#23282c',1.3,.2),(3000,800,200)),
 'airliner':(S+'jet-airplane/passengerjet_gear_down.blend','*',0,('len',40),'tex',(3400,900,220)),
 'bizjet':(S+'private-jet/private_jet_gear_down.blend','*',0,('len',17,1),'tex',(2600,700,180)),
 'semi':(S+'semi-trailer-truck-lowpoly/18 Wheeler.blend','*',180,('len',17),None,(420,240,80)),
 'car_a':(g('low-poly-car-3d/**/CAR_PACK.blend'),['CARRO','roda1','roda2','roda3','roda4'],0,('len',4.6),None,(1500,360,70)),
 'car_b':(g('low-poly-car-3d/**/CAR_PACK.blend'),['CARRO2','PORTA','RODA1','RODA2','RODA3'],0,('len',4.7),None,(1500,360,70)),
 'bus':(g('3d-bus/**/BUS.fbx'),'*',0,('len',12),None,(2200,520,110)),
 'jeep':(g('soviet-military-off-road-vehicle/**/*.fbx'),'*',0,('len',5.6),lambda n,c:(DK,1.4,.1) if 'rub' in n else ('#7d1f16',1,.1) if 'red' in n else ('#b8651f',1,.1) if 'oran' in n else (OL,1.6,.05),(2200,520,110)),
 'van':(g('uaz-452-utility-van-lowpoly/**/uaz_452.fbx'),'*',0,('len',4.5),'tex',(500,220,70)),
 'cship':(g('container-ship-full/**/*.blend'),'nocrate',0,('len',150),None,(1500,700,220)),
}
ACC={'car_a':r'^COR$','car_b':r'^branco','bus':r'^Body$','semi':r'cab'}
def matcol(m):
    if m is None:return(.5,.5,.5)
    if m.use_nodes:
        for n in m.node_tree.nodes:
            if n.type=='BSDF_PRINCIPLED' and not n.inputs['Base Color'].is_linked:return tuple(n.inputs['Base Color'].default_value)[:3]
            if n.type=='BSDF_DIFFUSE' and not n.inputs['Color'].is_linked:return tuple(n.inputs['Color'].default_value)[:3]
    return tuple(m.diffuse_color)[:3]
def h2l(h):c=np.array([int(h[i:i+2],16) for i in(1,3,5)])/255.;return np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
def teximg(name):
    from PIL import Image
    p={'airliner':S+'jet-airplane/passengerjet_tex_plain.png','bizjet':S+'private-jet/privatejet_tex_plain.png','van':g('uaz-452-utility-van-lowpoly/**/UazTex.png')}[name];return np.asarray(Image.open(p).convert('RGB')).astype(float)/255
def smooth_normals(P,I,ang=42):
    f=np.cross(P[I[:,1]]-P[I[:,0]],P[I[:,2]]-P[I[:,0]]);L=np.linalg.norm(f,axis=1);u=f/np.maximum(L,1e-12)[:,None]
    k=np.round(P*200).astype(np.int64);_,inv=np.unique(k,axis=0,return_inverse=True);inv=inv.ravel();v=inv[I].ravel();fi=np.repeat(np.arange(len(I)),3)
    o=np.argsort(v,kind='stable');vs=v[o];b=np.flatnonzero(np.r_[True,vs[1:]!=vs[:-1]]);e=np.r_[b[1:],len(vs)];N=np.zeros((len(v),3));ca=math.cos(math.radians(ang))
    for a,z in zip(b,e):
        c=o[a:z];F=fi[c];d=u[F]@u[F].T;w=(d>ca)*L[F][None];n=w@u[F];N[c]=n/np.maximum(np.linalg.norm(n,axis=1,keepdims=True),1e-12)
    return N
def run(name):
    f,roots,yaw,sc,col,targets=IT[name]
    if f.endswith('.blend'):bpy.ops.wm.open_mainfile(filepath=f,load_ui=False)
    else:bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.fbx(filepath=f)
    al=[o for o in bpy.data.objects if o.type=='MESH']
    if roots=='*':obs=[o for o in al if not re.search('flag|steam|Licen',o.name)]
    elif roots=='nocrate':obs=[o for o in al if not re.search(r'crate|steam|glass',o.name)]
    else:obs=[o for r in roots for o in tree(bpy.data.objects[r]) if o.type=='MESH']
    dg=bpy.context.evaluated_depsgraph_get();out={};tex=teximg(name) if col=='tex' else None
    Ps=[];Is=[];Cs=[];Us=[];n=0;seen={}
    for o in obs:
        ev=o.evaluated_get(dg);me=bpy.data.meshes.new_from_object(ev);me.transform(o.matrix_world);
        if o.matrix_world.determinant()<0:me.flip_normals()
        me.calc_loop_triangles();V=np.empty(len(me.vertices)*3);me.vertices.foreach_get('co',V);V=V.reshape(-1,3)
        T=np.array([t.vertices[:] for t in me.loop_triangles],int).reshape(-1,3);TL=np.array([t.loops[:] for t in me.loop_triangles],int).reshape(-1,3);mi=np.array([t.material_index for t in me.loop_triangles],int)
        uv=None
        if me.uv_layers:uv=np.empty(len(me.loops)*2);me.uv_layers[0].data.foreach_get('uv',uv);uv=uv.reshape(-1,2)
        cc=[]
        for m in(list(me.materials) or [None]):
            c=matcol(m);nm=m.name if m else '';seen[nm]=c
            if callable(col):h,r,mt=col(nm,c);c=h2l(h)
            else:r,mt=(.35,.4) if re.search('glass|window|karmi|Shi',nm,re.I) else (1.2,.1)
            isT=tex is not None and re.search('Livery|Body|UazMat|Wheel',nm) is not None
            if name in ACC and re.search(ACC[name],nm):c,r,mt=(.8,.8,.8),.55,2.
            cc.append((*c,r,mt,isT))
        cc=np.array(cc,float);C=cc[np.minimum(mi,len(cc)-1)]
        if tex is not None and uv is not None:
            k=C[:,5]>0
            if k.any():
                q=np.linspace(.15,.7,3);acc=0
                for a,b in((.34,.33),(.6,.2),(.2,.6),(.2,.2)):
                    t=uv[TL[k,0]]*a+uv[TL[k,1]]*b+uv[TL[k,2]]*(1-a-b);H,W=tex.shape[:2];acc=acc+tex[np.clip(((1-t[:,1]%1)*H).astype(int),0,H-1),np.clip((t[:,0]%1*W).astype(int),0,W-1)]
                acc/=4;C[k,:3]=np.where(acc<=.04045,acc/12.92,((acc+.055)/1.055)**2.4)
        Ps.append(V);Is.append(T+n);Cs.append(C[:,:5]);n+=len(V)
    P=np.concatenate(Ps);I=np.concatenate(Is);C=np.concatenate(Cs)
    # blender z-up -> y-up, nose to +x
    P=np.stack([P[:,0],P[:,2],-P[:,1]],1)
    if isinstance(sc,tuple):
        d=P.max(0)-P.min(0)
        if d[2]>d[0] and len(sc)<3:P=np.stack([-P[:,2],P[:,1],P[:,0]],1)
        sc=sc[1]/(P[:,0].max()-P[:,0].min())
    P=P*sc;a=math.radians(yaw);c,s=math.cos(a),math.sin(a);P=np.stack([P[:,0]*c+P[:,2]*s,P[:,1],-P[:,0]*s+P[:,2]*c],1)
    mn,mx=P.min(0),P.max(0);P-=[(mn[0]+mx[0])/2,mn[1],(mn[2]+mx[2])/2]
    print(name,'tris',len(I),'size',np.round(mx-mn,1),{k:tuple(np.round(v,2)) for k,v in list(seen.items())[:9]})
    # palette index per face, decimate with material borders kept by blender
    pal,pi=np.unique(np.round(C,3),axis=0,return_inverse=True);pi=pi.ravel()
    if len(pal)>200:
        q=np.round(C*[14,14,14,10,10])/[14,14,14,10,10];pal,pi=np.unique(q,axis=0,return_inverse=True);pi=pi.ravel()
    for l,t in enumerate(targets):
        me=bpy.data.meshes.new('t');me.from_pydata(P.tolist(),[],I.tolist());
        at=me.attributes.new('pal','INT','FACE');at.data.foreach_set('value',pi.astype(np.int32))
        ob=bpy.data.objects.new('t',me);bpy.context.scene.collection.objects.link(ob)
        import bmesh
        bm=bmesh.new();bm.from_mesh(me);bmesh.ops.remove_doubles(bm,verts=bm.verts,dist=.004);bm.to_mesh(me);bm.free()
        nf=len(me.polygons)
        if nf>t:
            md=ob.modifiers.new('d','DECIMATE');md.ratio=t/nf;md.use_collapse_triangulate=True
        bpy.context.view_layer.update();e=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());m2=bpy.data.meshes.new_from_object(e);m2.calc_loop_triangles()
        V=np.empty(len(m2.vertices)*3);m2.vertices.foreach_get('co',V);V=V.reshape(-1,3);T=np.array([q.vertices[:] for q in m2.loop_triangles],int);pf=np.empty(len(m2.polygons),np.int32);m2.attributes['pal'].data.foreach_get('value',pf);F=pf[np.array([q.polygon_index for q in m2.loop_triangles],int)]
        N=smooth_normals(V,T,42 if l==0 else 60);p=V[T].reshape(-1,3);cc=pal[np.clip(F,0,len(pal)-1)];cc=np.repeat(cc,3,0)
        fn=np.cross(V[T[:,1]]-V[T[:,0]],V[T[:,2]]-V[T[:,0]]);ax=np.repeat(np.abs(fn).argmax(1),3);k=2.6
        U=np.where((ax==0)[:,None],p[:,[2,1]],np.where((ax==1)[:,None],p[:,[0,2]],p[:,[0,1]]))/k;U[:,1]*=-1
        X=np.stack([np.full(len(p),5),np.clip(cc[:,3]*100,0,255),np.clip(np.where(cc[:,4]>1,.35,cc[:,4])*254,0,254),np.where(cc[:,4]>1,255,0)],1)
        for kk,vv in dict(P=p,N=N,U=U,C=np.clip(cc[:,:3]*1.35,0,1.6),X=X,I=np.arange(len(p)).reshape(-1,3)).items():out[f'l{l}_{kk}']=vv
        bpy.data.objects.remove(ob)
    os.makedirs('/tmp/imp',exist_ok=True);np.savez_compressed(f'/tmp/imp/{name}.npz',**out)
for n in(sys.argv[1:] or IT):
    try:run(n)
    except Exception as e:
        import traceback;print('FAIL',n);traceback.print_exc()
