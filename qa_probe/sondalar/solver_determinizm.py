import os,tempfile;M=os.path.abspath(__file__+'/../../..')+'/';os.chdir(tempfile.mkdtemp())
import subprocess,json,hashlib,time,glob
from concurrent.futures import ThreadPoolExecutor as T
def h(a):
    f,i=a;o='d_%s_%s.json'%(f.split('/')[-1][:6],i)
    t=time.time();r=subprocess.run([M+'solver/run','--input',f,'--output',o,'--time-limit-ms','3000'],capture_output=True);w=time.time()-t
    p=json.load(open(o));p.pop('runtime_ms');return hashlib.md5(json.dumps(p).encode()).hexdigest()[:8],round(w*1000),len(p['trucks']),len(p['unplaced'])
for f in sorted(glob.glob(M+'scenarios/dev/*.json')):
    s=h((f,'s'))
    with T(3) as e: c=list(e.map(h,[(f,i) for i in range(3)]))
    print(f.split('/')[-1][:6],s,'3 paralel:',c,flush=True)
