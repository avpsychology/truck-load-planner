import os,tempfile;M=os.path.abspath(__file__+'/../../..')+'/';os.chdir(tempfile.mkdtemp())
import sys,json,random,subprocess,time,collections
sys.dont_write_bytecode=True
sys.path.insert(0,M+'evaluator');import engine
V=json.load(open(M+'scenarios/dev/dev_01_inegol_mobilya_beyaz_esya.json'))['vehicle']
seed=int(sys.argv[1]) if len(sys.argv)>1 else 1;r=random.Random(seed);t0=time.time();c=collections.Counter();mx=0
while time.time()-t0<40:
    its=[];ns=r.randint(1,3);mode=r.choice(['agir','karma','uzun','grup'])
    for i in range(r.randint(1,7)):
        l=r.choice([1360,1200,600,300,240,120,80,33.3]) if mode=='uzun' else r.choice([300,240,120,80,60,40.5])
        w=r.choice([245,240,200,120,80,60,30.25]);h=r.choice([270,200,135,100,60,40.1])
        kg=r.choice([15000,20000,8000,3000]) if mode in('agir','uzun') and r.random()<.6 else r.choice([5,50,300.5,900])
        its.append(dict(sku='S%d'%i,name='x',length_cm=l,width_cm=w,height_cm=h,weight_kg=kg,quantity=r.randint(1,3 if kg>=3000 else 12),stop=r.randint(1,ns),rotatable_xy=r.random()<.5,fragile=r.random()<.2,max_stack_load_kg=r.choice([0,100,1000,5000]),incompatible_group=r.choice([None,'a','b']) if mode=='grup' else None))
    m=dict(scenario_id='f',freight_cost_per_truck_eur=1,vehicle=V,stops=sorted({i['stop'] for i in its}),items=its)
    f='f%d'%seed;json.dump(m,open(f+'.m.json','w'))
    t=time.time();q=subprocess.run([M+'solver/bin/solver','--input',f+'.m.json','--output',f+'.p.json','--time-limit-ms','400'],capture_output=True,text=True);w=(time.time()-t)*1000;mx=max(mx,w)
    c['n']+=1;p=json.load(open(f+'.p.json'))
    e=engine.evaluate(m,p)
    if w>400:c['sure']+=1;print('SURE',round(w),flush=True)
    if q.returncode:c['rc%d'%q.returncode]+=1;print(q.stderr)
    bad=[x for x in e['violations'] if x['check'] not in('quantity','unplaced')]
    un=collections.Counter(u.split('#')[0] for u in p['unplaced'])
    leak=[]
    for i in its:
        if un[i['sku']]:
            # tek basina gecerli mi?
            ok=False
            for a,b in ((i['length_cm'],i['width_cm']),(i['width_cm'],i['length_cm']))[:2 if i['rotatable_xy'] else 1]:
                x=0
                while x+a<=1360 and not ok:
                    if b<=245:
                        v=engine.evaluate(dict(m,items=[dict(i,quantity=1)]),dict(trucks=[dict(truck_index=1,placements=[dict(instance_id='q',sku=i['sku'],stop=i['stop'],load_step=1,x=x,y=(245-b)/2,z=0,dx=a,dy=b,dz=i['height_cm'],weight_kg=i['weight_kg'])])],unplaced=[]))
                        ok=v['valid']
                    x+=5
            if ok:leak.append((i,un[i['sku']]))
            else:c['hakli_unplaced']+=1
    if bad or leak:
        c['KOTU']+=1
        if c['KOTU']<4:
            json.dump(m,open('kotu_%d_%d.json'%(seed,c['KOTU']),'w'));print('KOTU',[(x['rule'][:2],x['check'],x['actual']) for x in bad][:4],'SIZINTI',leak,flush=True)
print(seed,dict(c),'max ms %.0f'%mx)
