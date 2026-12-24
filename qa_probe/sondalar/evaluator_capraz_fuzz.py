import os,tempfile;M=os.path.abspath(__file__+'/../../..')+'/';os.chdir(tempfile.mkdtemp())
# bagimsiz kaba kuvvet yeniden hesap ile karsilastirma
import sys,json,random,math,time
sys.dont_write_bytecode=True
sys.path.insert(0,M+'evaluator');import engine
V=json.load(open(M+'scenarios/dev/dev_01_inegol_mobilya_beyaz_esya.json'))['vehicle']
T=.01
def iv(a,b,c,d):return min(b,d)-max(a,c)
def ref(B):
    S=set();n=len(B)
    for i,a in enumerate(B):
        for j,b in enumerate(B):
            ox,oy,oz=[iv(a[k],a[k]+a[k+3],b[k],b[k]+b[k+3]) for k in range(3)]
            if i<j and min(ox,oy,oz)>T: S.add('overlap')
            if b[7]>a[7] and oy>T:
                if oz>T and b[0]+b[3]>a[0]+a[3]+T:S.add('corridor')
                if ox>T and b[2]+b[5]>a[2]+a[5]+T:S.add('above')
    C=[]
    for i,a in enumerate(B):
        c=[]
        if a[2]>T:
            for j,b in enumerate(B):
                if abs(b[2]+b[5]-a[2])<=T:
                    ox=iv(a[0],a[0]+a[3],b[0],b[0]+b[3]);oy=iv(a[1],a[1]+a[4],b[1],b[1]+b[4])
                    if ox>T and oy>T:c.append((j,ox*oy))
            if sum(x[1] for x in c)<.75*a[3]*a[4]-1e-6:S.add('support')
            for j,_ in c:
                if B[j][8]>=a[8]:S.add('load_order')
                if B[j][10]:S.add('fragile')
        C.append(c)
    # yuk: yukaridan agirligi yol yol izle
    L=[0]*n
    def down(i,w):
        t=sum(x[1] for x in C[i])
        for j,ar in C[i]: L[j]+=w*ar/t; down(j,w*ar/t)
    for i in range(n): down(i,B[i][6])
    for i in range(n):
        if not B[i][10] and L[i]>B[i][9]+1e-6:S.add('overload')
    P=sum(b[6] for b in B);R=(7200*520+sum(b[6]*(b[0]+b[3]/2-160) for b in B))/870;K=7200+P-R
    f=4800+.22*K;d=3000+.78*K
    if f<5200:S.add('front_min')
    if f>7500:S.add('front_max')
    if d>11500:S.add('drive_max')
    if R>24000:S.add('bogie_max')
    if P>24000:S.add('payload')
    if abs(sum(b[6]*(b[1]+b[4]/2-122.5) for b in B))/(7200+P)>12:S.add('lateral')
    return S
r=random.Random(5);t=time.time();N=bad=0;from collections import Counter;cnt=Counter()
while time.time()-t<20:
    B=[];tops=[0]
    for i in range(r.randint(2,9)):
        s=[r.choice([20,40,60,80,100]) for _ in range(3)]
        if B and r.random()<.65:
            b=r.choice(B);x=b[0]+r.choice([0,0,20,-20,40]);y=b[1]+r.choice([0,0,20,-20]);z=b[2]+b[5]+r.choice([0,0,0,.005,.02])
        else:x=r.randrange(0,1260,20);y=r.randrange(0,140,20);z=0
        x=max(0,x);y=max(0,y)
        if y+s[1]>245 or z+s[2]>270 or x+s[0]>1360:continue
        B.append((x,y,z,*s,r.choice([50,400,3000]),r.randint(1,3),r.randint(1,9),r.choice([100,800,5000]),r.random()<.1))
    it=[dict(sku='s%d'%i,name='',length_cm=b[3],width_cm=b[4],height_cm=b[5],weight_kg=b[6],quantity=1,stop=b[7],rotatable_xy=False,fragile=b[10],max_stack_load_kg=b[9],incompatible_group=None) for i,b in enumerate(B)]
    pl=[dict(instance_id='s%d'%i,sku='s%d'%i,stop=b[7],load_step=b[8],x=b[0],y=b[1],z=b[2],dx=b[3],dy=b[4],dz=b[5],weight_kg=b[6]) for i,b in enumerate(B)]
    e={v['check'] for v in engine.evaluate(dict(vehicle=V,items=it),dict(trucks=[dict(truck_index=1,placements=pl)],unplaced=[]))['violations']}-{'cg'}
    q=ref(B);N+=1;cnt.update(q)
    if e!=q:
        bad+=1
        if bad<4:print('FARK',e^q,B)
print('N',N,'fark',bad,dict(cnt))
