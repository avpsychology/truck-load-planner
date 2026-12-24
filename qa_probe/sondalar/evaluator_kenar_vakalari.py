import os,tempfile;M=os.path.abspath(__file__+'/../../..')+'/';os.chdir(tempfile.mkdtemp())
import sys,json,subprocess,random
sys.dont_write_bytecode=True
V=json.load(open(M+'scenarios/dev/dev_01_inegol_mobilya_beyaz_esya.json'))['vehicle']
def ev(name,boxes,extra=None,veh=None,expect=None):
    # box: (sku,x,y,z,dx,dy,dz,kg,stop,step,opts)
    items={};pl=[]
    for i,b in enumerate(boxes):
        s,x,y,z,dx,dy,dz,kg,st,step=b[:10];o=b[10] if len(b)>10 else {}
        k=(s,st)
        if k in items: items[k]['quantity']+=1
        else: items[k]=dict(sku=s,name=s,length_cm=dx,width_cm=dy,height_cm=dz,weight_kg=kg,quantity=1,stop=st,rotatable_xy=True,fragile=o.get('fr',False),max_stack_load_kg=o.get('ms',1e5),incompatible_group=o.get('g'))
        pl.append(dict(instance_id='%s#%d'%(s,i),sku=s,stop=st,load_step=step,x=x,y=y,z=z,dx=dx,dy=dy,dz=dz,weight_kg=kg))
    m=dict(scenario_id='t',freight_cost_per_truck_eur=1,vehicle=veh or V,stops=[1,2,3],items=list(items.values()))
    p=dict(scenario_id='t',solver_name='x',runtime_ms=1,trucks=[dict(truck_index=1,placements=pl)],unplaced=[])
    if extra: extra(m,p)
    json.dump(m,open('m.json','w'));json.dump(p,open('p.json','w'))
    r=subprocess.run([M+'evaluator/run','--manifest','m.json','--plan','p.json'],capture_output=True,text=True);j=json.loads(r.stdout)
    t=(j['trucks'] or [{}])[0]
    print(name,'| exit',r.returncode,j.get('error') or '',[(v['rule'][:2]+'.'+v['check'],v['instance_id'],v['actual'],v['limit']) for v in j['violations']],'| F/D/B/lat',*[round(t.get(k,0),2) for k in('front_kg','drive_kg','bogie_kg','lateral_cg_offset_cm','cargo_only_lateral_cg_offset_cm')],'| beklenen:',expect,flush=True)
Y=72.5
# 1 bridges
ev('kopru_merkez_boslukta_%76',[('A',500,Y,0,38,100,50,100,1,1),('B',562,Y,0,38,100,50,100,1,2),('C',500,Y,50,100,100,50,100,1,3)],expect='muglak: destek %76, merkez boslukta, X/Y sinirlari icinde')
ev('kopru_%74',[('A',500,Y,0,37,100,50,100,1,1),('B',563,Y,0,37,100,50,100,1,2),('C',500,Y,50,100,100,50,100,1,3)],expect='R2.support')
ev('sira_ters',[('A',500,Y,0,100,100,50,100,1,2),('C',500,Y,50,100,100,50,100,1,1)],expect='R2.load_order')
ev('sira_esit',[('A',500,Y,0,100,100,50,100,1,1),('C',500,Y,50,100,100,50,100,1,1)],expect='R2.load_order')
ev('bosluk_0.02',[('A',500,Y,0,100,100,50,100,1,1),('C',500,Y,50.02,100,100,50,100,1,2)],expect='R2.support')
ev('bosluk_0.01',[('A',500,Y,0,100,100,50,100,1,1),('C',500,Y,50.01,100,100,50,100,1,2)],expect='gecerli')
# kapi tarafi once: arkadaki yuk sonradan iceri giremez
ev('kapi_once_on_sonra',[('A',900,0,0,100,245,200,100,1,1),('C',300,0,0,100,245,200,100,1,2)],expect='sozlesme parantezi yalniz destek sirasini sayiyor')
# 2 crush: elmas  D(100) iki kutuya, onlar tabana
ev('elmas',[('T',500,Y,0,100,100,50,100,1,1,{'ms':260}),('L',500,Y,50,50,100,50,80,1,2),('R',550,Y,50,50,100,50,80,1,3),('D',500,Y,100,100,100,50,100,1,4)],expect='T yuku 260 gecerli')
ev('elmas_259',[('T',500,Y,0,100,100,50,100,1,1,{'ms':259.9}),('L',500,Y,50,50,100,50,80,1,2),('R',550,Y,50,50,100,50,80,1,3),('D',500,Y,100,100,100,50,100,1,4)],expect='R3 260>259.9')
ev('asimetrik_80lik',[('L',500,Y,0,60,100,50,80,1,1,{'ms':74.9}),('R',560,Y,0,20,100,50,80,1,2,{'ms':25.1}),('D',500,Y,50,100,100,50,100,1,3)],expect='L 75>74.9, R 25 ok')
for g in (0,.005,.01,.011):
  ev('kirilgan_bosluk_%s'%g,[('A',500,Y,0,100,80,50,100,1,1),('F',500,Y+80,0,100,20,round(50-g,4),10,1,2,{'fr':True}),('C',500,Y,50,100,100,50,100,1,3)],expect='<=0.01 R3.fragile')
# 5 LIFO
ev('lifo_y_kismi',[('A',500,0,0,100,100,100,100,1,1),('B',700,99.9,0,100,100,100,100,2,2)],expect='R5.corridor')
ev('lifo_z_kismi',[('Z',700,0,0,100,100,99.9,100,1,1),('B',700,0,99.9,100,100,100,100,2,2),('A',500,0,0,100,100,100,100,1,3)],expect='R5 corridor+above')
ev('lifo_x_ortusen',[('A',500,0,0,100,100,100,100,1,1),('B',550,100,0,100,100,100,100,2,2)],expect='gecerli')
ev('lifo_yuksekte_temassiz',[('A',500,0,0,100,100,50,100,1,1),('S',400,100,0,300,100,100,300,2,2),('B',500,75,100,100,100,50,10,2,3)],expect='destek 75%: ustte R5.above')
# 4 axle
ev('kapi_ucu_agir',[('A',1160,22.5,0,200,200,100,9000,1,1)],expect='kingpin 160/1030: elle')
ev('on_duvar_agir',[('A',0,22.5,0,200,200,100,9000,1,1)],expect='drive')
ev('yanal',[('A',500,0,0,200,100,100,9000,1,1)],expect='lat')
ev('yanal_hafif',[('A',500,0,0,200,100,100,1000,1,1)],expect='yuk-only 72.5, darali 8.8')
# misc
ev('unpl',[('A',500,Y,0,100,100,50,100,1,1)],lambda m,p:p.update(unplaced=['x']),expect='R1')
ev('bos_ek_arac',[('A',500,Y,0,100,100,50,100,1,1)],lambda m,p:p['trucks'].append(dict(truck_index=2,placements=[])),expect='?')
ev('scenario_farkli',[('A',500,Y,0,100,100,50,100,1,1)],lambda m,p:p.update(scenario_id='BASKA'),expect='?')
ev('stops_disinda',[('A',500,Y,0,100,100,50,100,9,1)],expect='?')
ev('negatif_kg',[('A',500,Y,0,100,100,50,-100,1,1)],expect='exit2')
ev('grup',[('A',500,Y,0,100,100,50,100,1,1,{'g':'k'}),('B',700,Y,0,100,100,50,100,1,2,{'g':'K '})],expect='R6')
