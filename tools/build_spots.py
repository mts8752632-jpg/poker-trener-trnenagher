import pickle,glob,json,sys,collections,random
sys.path.insert(0,'/home/claude');sys.path.insert(0,'/home/claude/trainer')
import rfi
H='ciceron86'
RG=json.load(open('/mnt/user-data/outputs/trainer/data/ranges.json'))
CH={s['id']:s['chart'] for s in RG['spots']}
D25={p['name']:p for p in json.load(open('/mnt/user-data/outputs/players/players_nl25.json'))['players']}
D50={p['name']:p for p in json.load(open('/mnt/user-data/outputs/players/players_nl50.json'))['players']}
files=sorted(glob.glob('/mnt/user-data/outputs/daily/*.pkl'))+['/home/claude/wk_new.pkl']
seen=set();recs=[]
for f in files:
    for r in pickle.load(open(f,'rb')):
        if r['id'] in seen or H not in r['pos'] or r['bb'] not in (0.25,0.5): continue
        seen.add(r['id']);recs.append(r)
print('hands',len(recs),min(r['d'] for r in recs),max(r['d'] for r in recs))
def vtype(name,bb):
    d=(D50 if bb==0.5 else D25).get(name) or D25.get(name)
    if not d: return 'неизвестный',None
    return d['type'],d
def amap(a):
    return {'f':'fold','c':'call','x':'check'}.get(a,'raise')
out=collections.defaultdict(list)
for r in recs:
    P=r['A']['P'];pos=r['pos'];hp=pos[H]
    first=next((i for i,a in enumerate(P) if a[0]==H),None)
    if first is None: continue
    before=P[:first];raises=[a for a in before if a[1]=='r'];calls=[a for a in before if a[1]=='c']
    hand=rfi.lab(r['hole']);eff=None
    sid=None;vill=None;ctx={}
    hero_act=P[first]
    if hp in('BB','SB') and len(raises)==1 and not calls:
        vill=raises[0][0];vp=pos[vill];ctx['open']=raises[0][4]
        if hp=='BB': sid={'UTG':'bb_vs_utg','MP':'bb_vs_mp','CO':'bb_vs_co','BTN':'bb_vs_btn','SB':'bb_vs_sb'}.get(vp)
        else: sid={'UTG':'sb_vs_ep','MP':'sb_vs_ep','CO':'sb_vs_co','BTN':'sb_vs_btn'}.get(vp)
        act=amap(hero_act[1]); act={'raise':'3bet'}.get(act,act)
    elif hp in('SB','BTN') and not raises and not calls:
        sid=hp.lower()+'_rfi'; act=amap(hero_act[1]); act={'call':'limp'}.get(act,act)
        if hp=='SB': vill=[p for p,q in pos.items() if q=='BB'][0]
    if sid:
        out[sid].append(dict(r=r,hand=hand,act=act,vill=vill,ctx=ctx))
    # second decision: hero opened, faced 3bet / hero 3bet faced 4bet
    hr=[i for i,a in enumerate(P) if a[0]==H]
    if len(hr)>=2:
        i1,i2=hr[0],hr[1];a1=P[i1]
        mid=P[i1+1:i2];mr=[a for a in mid if a[1]=='r']
        if a1[1]=='r' and len(mr)==1 and not [a for a in mid if a[1]=='c']:
            v=mr[0][0];act2=amap(P[i2][1])
            if hp in('SB','BTN') and not raises and not calls:  # hero open, faced 3bet
                vp=pos[v]
                if hp=='SB' and vp=='BB':
                    out['sb_vs_bb3bet'].append(dict(r=r,hand=hand,act={'raise':'4bet'}.get(act2,act2),vill=v,ctx={'open':a1[4],'3bet':mr[0][4]}))
                if hp=='BTN' and vp in('SB','BB'):
                    ratio=mr[0][4]/max(a1[4],0.1)
                    sidb='btn_vs_3bet_big' if ratio>=5 else 'btn_vs_3bet_std'
                    out[sidb].append(dict(r=r,hand=hand,act={'raise':'4bet'}.get(act2,act2),vill=v,ctx={'open':a1[4],'3bet':mr[0][4],'x':round(ratio,1)}))
            if hp=='BTN' and len(raises)==1 and not calls:  # hero 3bet, faced 4bet
                t,d=vtype(v,r['bb']);fb=d.get('fb_range') if d else None
                b='r3' if fb is None else ('r2' if fb<=2 else 'r3' if fb<=3.2 else 'r4' if fb<=4.5 else 'r6' if fb<=7.5 else 'r10')
                out['btn3bet_vs_4bet_'+b].append(dict(r=r,hand=hand,act={'raise':'push','call':'push'}.get(act2,act2),vill=v,ctx={'3bet':a1[4],'4bet':mr[0][4],'fb_range':fb}))
def grade(sid,hand,act):
    c=CH[sid].get(hand,{});f=c.get(act,0)
    return 'верно' if f>=0.7 else ('допустимо' if f>=0.2 else 'ошибка')
res={'version':'2026-12-01','source':f'база игрока: {len(recs)} рук NL25/NL50 Zoom, {min(r["d"] for r in recs)} – {max(r["d"] for r in recs)}','spots':{}}
rnd=random.Random(7)
for sid,L in sorted(out.items()):
    tot=len(L);G=collections.Counter();errs=collections.Counter();vt=collections.Counter();sizes=collections.Counter()
    ex=[]
    for e in L:
        g=grade(sid,e['hand'],e['act']);G[g]+=1
        if g=='ошибка': errs[(e['hand'],e['act'])]+=1
        t,d=vtype(e['vill'],e['r']['bb']) if e['vill'] else ('—',None);vt[t]+=1
        for k,v in e['ctx'].items():
            if k in('open','3bet','4bet'): sizes[f"{k} {round(v*2)/2}bb"]+=1
    sample=rnd.sample(L,min(400,tot))
    for e in sample:
        t,d=vtype(e['vill'],e['r']['bb']) if e['vill'] else ('—',None)
        st=e['r']['st'];eff=min(st[H],st[e['vill']]) if e['vill'] in st else st[H]
        ex.append(dict(hand=e['hand'],hole=[f"{'23456789TJQKA'[c[0]-2]}{c[1]}" for c in e['r']['hole']],limit='NL'+str(int(e['r']['bb']*100)),
            villain_type=t,villain_stats=({k:d.get(k) for k in('vpip','pfr','tb3','f3','f4','fb_range','bbf','hands')} if d else None),
            eff_bb=round(eff),ctx=e['ctx'],hero_action=e['act'],verdict=grade(sid,e['hand'],e['act'])))
    res['spots'][sid]=dict(count=tot,share_of_hands_pct=round(tot/len(recs)*100,2),
        baseline={k:round(v/tot*100,1) for k,v in G.items()},
        top_errors=[{'hand':h,'action':a,'n':n} for (h,a),n in errs.most_common(15)],
        villain_types={k:round(v/tot*100,1) for k,v in vt.most_common()},
        sizes=dict(sizes.most_common(8)),examples=ex)
    print(sid,tot,res['spots'][sid]['baseline'],errs.most_common(6))
json.dump(res,open('/mnt/user-data/outputs/trainer/data/spots.json','w'),ensure_ascii=False)
