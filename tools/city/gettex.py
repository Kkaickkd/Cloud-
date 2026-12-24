import sys,subprocess,os,glob,re
from concurrent.futures import ThreadPoolExecutor
idx={}
for f in glob.glob('/tmp/z_ambientcg-*.txt'):
    repo=os.path.basename(f)[2:-4]
    for l in open(f):
        m=re.match(r'(\d+) (([A-Za-z0-9]+)/(\dK-JPG)/.*_(Color|NormalGL|Roughness|AmbientOcclusion|Metalness|Emission|Opacity)\.(jpg|png))$',l.strip())
        if m: idx.setdefault((m[3],m[4]),{})[m[5]]=(repo,m[2],int(m[1]))
def one(a):
    repo,p,n,out=a
    if os.path.exists(out) and os.path.getsize(out)==n:return
    os.makedirs(os.path.dirname(out),exist_ok=True)
    subprocess.run(['./gblob.sh',repo,p,out])
jobs=[]
res='1K-JPG'
for a in sys.argv[1:]:
    d=idx.get((a,res))
    if not d: print('missing',a);continue
    for k,(r,p,n) in d.items(): jobs.append((r,p,n,f'/tmp/tex/{a}/{k}.jpg'))
with ThreadPoolExecutor(10) as e:list(e.map(one,jobs))
print(len(jobs),sum(j[2] for j in jobs)/1e6,'MB')
