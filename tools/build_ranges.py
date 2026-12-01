import json,sys
sys.path.insert(0,'/home/claude/trainer')
from ranges import *
spots=[]
def spot(id,title,hero,vill,ctx,actions,acts,note,src):
    # acts: list of (action, handlist_str, freq) ; unspecified -> fold
    m={}
    for a,lst,f in acts:
        for h in S(lst):
            m.setdefault(h,{}); m[h][a]=m[h].get(a,0)+f
    chart={}
    for h in ALL:
        d=m.get(h,{}); tot=sum(d.values())
        if tot<0.999: d=dict(d); d['fold']=round(1-tot,2)
        chart[h]={k:round(v,2) for k,v in d.items()}
    stats={a:round(sum(COMBO[h]*chart[h].get(a,0) for h in ALL)/1326*100,1) for a in actions}
    spots.append(dict(id=id,title=title,hero=hero,villain=vill,context=ctx,actions=actions,chart=chart,freq_pct=stats,note=note,source=src))
SIZES_BB_OPEN="опен 2–2,5bb, 100bb"
# ---------- BB defense
bb_call_base="JJ-22,AJs-A6s,A3s-A2s,KQs-K9s,QJs-Q9s,JTs-J9s,T9s-T8s,98s-97s,87s,76s,65s,54s,AQo-ATo,KQo-KJo,QJo"
spot('bb_vs_utg','BB против опена UTG','BB','UTG',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','QQ+,AKs,AKo,AQs,A5s,A4s',1),('call',bb_call_base,1)],
 '3-бет ~3,5%: QQ+, AK, AQs + блеф A5s/A4s. AJs, ATs, KQs, JJ–22 — колл. Размер 3-бета 4–4,5x.','дайджест №6–8')
spot('bb_vs_mp','BB против опена MP','BB','MP',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','QQ+,AKs,AKo,AQs,A5s,A4s',1),('call',bb_call_base+',86s,75s,KTo',1)],
 'Как против UTG; одномастные Kx ниже K9s — фолд.','дайджест №6–8')
spot('bb_vs_co','BB против опена CO','BB','CO',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','QQ+,AKs,AKo,AQs,AQo,A5s-A3s',1),('3bet','JJ,AJo',0.5),('call','JJ,AJo',0.5),
  ('call','TT-22,AJs-A6s,A2s,KJs-K7s,KQs,QJs-Q8s,JTs-J8s,T9s-T8s,98s-97s,87s-86s,76s-75s,65s-64s,54s,ATo-A9o,KQo-KTo,QJo-QTo,JTo',1)],
 '3-бет ~5,5%: + AQo, A3s, половина JJ и AJo. Колл ~27%.','дайджест №6–8')
spot('bb_vs_btn','BB против опена BTN','BB','BTN',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','88+,ATs+,AJo+,KTs+,KQo,QTs+,JTs,A5s-A2s,K9s-K6s,Q9s,J9s,T9s,98s,87s',1),
  ('call','77-22,A9s-A6s,K5s-K4s,Q8s-Q7s,J8s,T8s,97s,86s,76s,65s,54s,ATo-A8o,KJo-KTo,QJo-QTo,JTo',1)],
 'План 25.11: 3-бет ~15%, колл ~13%; офсьют ниже ATo/KJo/QJo/JTo/QTo/KTo/A9o/A8o — фолд. 3-бет в позиции? нет — BB без позиции: 4–4,5x.','План по блайндам 25.11')
spot('bb_vs_sb','BB против опена SB','BB','SB','опен SB 2,5–3bb, 100bb',['fold','call','3bet'],
 [('3bet','66+,A6s+,A5s-A2s,A9o+,K7s+,KTo+,Q9s+,QTo+,J9s+,JTo,T9s,98s,87s,76s,65s,54s',1),
  ('call','55-22,A8o-A7o,K6s-K5s,K9o,Q8s-Q7s,Q9o,J8s,J9o,T8s,T9o,97s,86s,75s',1)],
 'План 25.11: 3-бет ~20% (KQo, AJo — 3-бет), колл ~12%. Размер 3-бета в позиции 3–3,5x к опену.','План по блайндам 25.11')
# ---------- SB
spot('sb_vs_ep','SB против опена UTG/MP','SB','UTG/MP',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','TT+,AKs,AKo,AQs,AQo,AJs,KQs',1),('3bet','99,ATs,A5s,KJs,KTs,QJs',0.5),('call','99',0.5),('call','88-22',1)],
 'SB 3-бет ~6,5%; колл из SB — только пары. Размер 3-бета 4–5x (без позиции).','План по блайндам 25.11')
spot('sb_vs_co','SB против опена CO','SB','CO',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','99+,AKs,AKo,AQs,AQo,AJs,AJo,ATs,A5s-A4s,KQs,KJs,KTs,QJs,JTs,KQo',1),('call','88-22',1)],
 'SB против CO: 3-бет ~10%, колл — только пары.','План по блайндам 25.11')
spot('sb_vs_btn','SB против опена BTN','SB','BTN',SIZES_BB_OPEN,['fold','call','3bet'],
 [('3bet','88+,ATs+,A9s-A8s,A5s-A2s,ATo+,KTs+,K9s,KJo+,QTs+,JTs,T9s,98s',1),('call','77-22',1)],
 'SB против BTN: 3-бет ~14%, колл — только пары.','План по блайндам 25.11')
spot('sb_rfi','SB опен (до тебя все сфолдили)','SB','BB','опен 2,5–3bb',['fold','raise'],
 [('raise','22+,A2s+,A2o+,K2s+,K7o+,Q2s+,Q9o+,J5s+,J9o+,T6s+,T9o,96s+,85s+,74s+,64s+,53s+,43s',1)],
 'SB опен ~46%.','План по блайндам 25.11')
spot('btn_rfi','BTN опен','BTN','—','опен 2–2,5bb',['fold','raise'],
 [('raise','22+,A2s+,A2o+,K2s+,K7o+,Q2s+,Q8o+,J4s+,J8o+,T6s+,T8o+,95s+,98o,85s+,74s+,63s+,53s+,43s',1)],
 'BTN опен ~50%.','дайджест №6')
# ---------- vs 3-bet
spot('sb_vs_bb3bet','SB против 3-бета BB','SB','BB','SB опен 3bb, BB 3-бет 9–10bb',['fold','call','4bet'],
 [('4bet','QQ+,AKs,AKo,AQs,A5s-A2s,KJs',1),
  ('call','JJ-22,AQo,AJs-A6s,AJo-ATo,KQs,KTs-K9s,KQo-KJo,QJs-Q9s,QJo,JTs-J9s,T9s-T8s,98s-97s,87s,76s,65s',1)],
 'Продолжать ~40% опен-ренжа. 4-бет ~2,3x; A5s–A2s, KJs — 4-бет-блеф, на пуш фолд.','План по блайндам 25.11, дайджест №7')
spot('btn_vs_3bet_std','BTN против 3-бета блайнда до 4,5x','BTN','SB/BB','BTN опен 2–2,5, 3-бет 4–4,5x, 100bb',['fold','call','4bet'],
 [('4bet','QQ+,AKs,AKo,A5s-A2s',1),('4bet','AQs,AQo,AJs,KQs',0.7),('call','AQs,AQo,AJs,KQs',0.3),
  ('call','JJ-44,ATs-A9s,KJs-KTs,QJs-QTs,JTs,T9s,98s,87s,AJo,KQo',1)],
 'В позиции — колл или 4-бет (2,1–2,2x); AQ, AJs, KQs, A5s–A2s чаще 4-бет.','дайджест №6–8')
spot('btn_vs_3bet_big','BTN против 3-бета блайнда 5x+','BTN','SB/BB','3-бет 5x+, 100bb',['fold','call','4bet'],
 [('4bet','QQ+,AKs,AKo,A5s-A4s',1),('call','JJ-77,AQs,AQo,AJs,ATs,KQs',1)],
 'Против 3-бета 5x+ при 100bb: KJs, QTs, K9s, коннекторы, мелкие пары — фолд.','дайджест №6')
spot('btn_vs_wide3bettor','BTN против широкого 3-беттора (3-бет 15%+, фолд на 4-бет 70%+)','BTN','SB/BB','3-бет до 4x, n 15+',['fold','call','4bet'],
 [('4bet','TT+,AQs+,AQo+,AJs,KQs,ATs-A2s,KJs-K9s,QJs-Q9s,JTs-J9s,T9s,98s,87s,76s,65s,54s,A5o-A2o,KJo,QJo',1),('call','99-55,KQo,AJo,ATo',1)],
 'Широкий 4-бет 2,1–2,2x; не больше 35–40% его 3-бетов. На 5-бет-пуш: QQ+, AK колл, блефы фолд.','дайджест №8 (28.11)')
hero3='TT+,AKs,AKo,AQs,AQo,AJs,KQs,A5s-A2s,K9s,Q9s,J9s'
for sid,lab,push in [('r2','до 2%','KK+'),('r3','2,5–3%','QQ+,AKs,AKo'),('r4','~4%','JJ+,AKs,AKo'),('r6','5–7%','TT+,AKs,AKo,AQs'),('r10','10%+','TT+,AKs,AKo,AQs,AQo,AJs')]:
    spot('btn3bet_vs_4bet_'+sid,f'Ты 3-бетнул с BTN, он 4-бетнул (4-бет-ренж {lab})','BTN','CO','100bb; стек 150bb+ — на строку тайтовее',['fold','push'],
     [('push',push,1)],f'Таблица 4-бета: при 4-бет-ренже {lab} пуш {push}; остальное — фолд.','таблица 4-бета (свод правил)')
    # restrict hand pool to hero 3bet range
    spots[-1]['hand_pool']=S(hero3)
# boundary mixes for RFI: first fold below the lowest raise in each high-card/suitedness row -> 50/50
for sp in spots:
    if not sp['id'].endswith('_rfi'): continue
    ch=sp['chart']
    for hi in R:
        for s_ in 'so':
            hs=[hi+R[k]+s_ for k in range(idx(hi)-1,-1,-1)]
            last=None
            for h in hs:
                if ch[h].get('raise',0)>=0.99: last=h
            if last:
                i=hs.index(last)
                if i+1<len(hs): ch[hs[i+1]]={'raise':0.5,'fold':0.5}
                ch[last]={'raise':0.5,'fold':0.5} if i>0 and ch[hs[i-1]].get('raise',0)>=0.99 and hi not in 'A' and False else ch[last]
    sp['freq_pct']={a:round(sum(COMBO[h]*ch[h].get(a,0) for h in ALL)/1326*100,1) for a in sp['actions']}
# monotonic check: continue (not fold) must not decrease with kicker within same high card & suitedness, and pairs
def cont(c): return 1-c.get('fold',0)
problems=[]
for sp in spots:
    ch=sp['chart'];pool=set(sp.get('hand_pool',ALL))
    for hi in R:
        for s in 'so':
            hs=[hi+R[k]+s for k in range(idx(hi)-1,-1,-1)]
            hs=[h for h in hs if h in pool]
            for a,b in zip(hs,hs[1:]):
                if cont(ch[a])+1e-9<cont(ch[b]) and not (b[1] in '2345' and hi=='A'):
                    problems.append((sp['id'],a,b))
    ps=[R[k]*2 for k in range(12,-1,-1)]
    for a,b in zip(ps,ps[1:]):
        if a in pool and b in pool and cont(sp['chart'][a])+1e-9<cont(sp['chart'][b]): problems.append((sp['id'],a,b))
print('monotonic problems:',problems[:30],len(problems))
for sp in spots: print(sp['id'],sp['freq_pct'])
json.dump({'version':'2026-12-01','hand_order':ALL,'combos':COMBO,'spots':spots},open('/mnt/user-data/outputs/trainer/data/ranges.json','w'),ensure_ascii=False,indent=1)
