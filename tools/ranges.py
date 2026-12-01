R="23456789TJQKA"
def idx(c): return R.index(c)
ALL=[]
for i in range(12,-1,-1):
    for j in range(12,-1,-1):
        a,b=R[i],R[j]
        if i==j: ALL.append(a+b)
        elif i>j: ALL.append(a+b+'s')
        else: ALL.append(b+a+'o')
COMBO={h:(6 if len(h)==2 else 4 if h[2]=='s' else 12) for h in ALL}
def expand(tok):
    tok=tok.strip()
    if '-' in tok:
        a,b=tok.split('-')
        if len(a)==2:  # pairs
            lo,hi=sorted([idx(a[0]),idx(b[0])]);return [R[k]*2 for k in range(lo,hi+1)]
        hi_c=a[0];s=a[2];k1,k2=sorted([idx(a[1]),idx(b[1])])
        return [hi_c+R[k]+s for k in range(k1,k2+1)]
    if tok.endswith('+'):
        t=tok[:-1]
        if len(t)==2: return [R[k]*2 for k in range(idx(t[0]),13)]
        return [t[0]+R[k]+t[2] for k in range(idx(t[1]),idx(t[0]))]
    return [tok]
def S(s):
    out=[]
    for t in s.split(','):
        if t.strip(): out+=expand(t)
    for h in out: assert h in COMBO,h
    return out
def pct(hands): return round(sum(COMBO[h] for h in hands)/1326*100,1)
