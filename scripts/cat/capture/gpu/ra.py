# signatures in a reader run: sprite jumps, heading/facing jumps, missed refreshes by activity
import json,sys,math,collections
d=json.load(open(sys.argv[1])); R=d['rows']; per=1000/d['hz']; vh=d['vh']
T,GAP,SY,CX,CY,TH,FACE,ACT,ACTV,GAIT,SX,SYY,SW,SH,HELD,TK=range(16)
L=195
# the cat's body (not its padded sprite) in the view, below the fixed header
def vis(r): return r[CY]-0.45*L < r[SY]+vh and r[CY]+0.08*L > r[SY]+62 and r[CX]+0.55*L>0 and r[CX]-0.55*L<1058
def wrap(a): return math.atan2(math.sin(a),math.cos(a))
STAND={'move','idle','turnL','turnR','crouch','land','prep'}
jumps=[];turns=[];faces=[];miss=collections.Counter();tot=collections.Counter()
for a,b in zip(R,R[1:]):
    gap=b[T]-a[T]; scr=abs(b[SY]-a[SY])>0.5
    key=(b[ACTV],b[ACT],'scroll' if scr else '-')
    tot[key]+=1; miss[key]+= gap>per*1.5
    if b[HELD] or a[HELD] or b[ACT] in('held','fall'): continue
    if a[SX] is not None and b[SX] is not None and vis(a) and vis(b):
        dd=math.hypot(b[SX]-a[SX],b[SYY]-a[SYY])
        if dd>12: jumps.append(((b[T]-R[0][T])/1000, round(dd), b[ACTV], b[ACT], b[GAIT], 'scroll %d'%(b[SY]-a[SY])))
    if b[TK]!=a[TK] and (vis(a) or vis(b)):
        if abs(wrap(b[TH]-a[TH]))>0.6: turns.append(((b[T]-R[0][T])/1000, round(wrap(b[TH]-a[TH]),2), a[ACT],'->',b[ACT], b[ACTV]))
        if a[ACT] in STAND and b[ACT] in STAND and abs(wrap(b[FACE]-a[FACE]))>0.6: faces.append(((b[T]-R[0][T])/1000, round(wrap(b[FACE]-a[FACE]),2), a[ACT],'->',b[ACT], b[ACTV], a[16] if len(a)>16 else '', '->', b[16] if len(b)>16 else ''))
dur=(R[-1][T]-R[0][T])/1000
sc=[k for k in tot if k[2]=="scroll"]; ns=[k for k in tot if k[2]!="scroll"]
print(f"  scrolling frames: missed {100*sum(miss[k] for k in sc)/max(1,sum(tot[k] for k in sc)):.1f}% of {sum(tot[k] for k in sc)}; not scrolling: {100*sum(miss[k] for k in ns)/max(1,sum(tot[k] for k in ns)):.1f}% of {sum(tot[k] for k in ns)}")
print(f"{sys.argv[1]}: {dur:.0f} s, {len(R)} frames ({len(R)/dur:.0f}/s), missed refreshes {sum(miss.values())} ({100*sum(miss.values())/max(1,sum(tot.values())):.1f}%)")
print(f"  visible sprite jumps >12px: {len(jumps)}"); [print('   %.2f'%j[0],*j[1:]) for j in jumps[:25]]
print(f"  heading jumps >0.6 rad/tick (visible): {len(turns)}"); [print('   %.2f'%j[0],*j[1:]) for j in turns[:15]]
print(f"  DRAWN facing jumps >0.6 rad/tick (visible): {len(faces)}"); [print('   %.2f'%j[0],*j[1:]) for j in faces[:15]]
# script time per tick, by activity
tk=collections.defaultdict(list)
for a,b in zip(R,R[1:]):
    if len(b)>17 and b[TK]!=a[TK]: tk[(b[ACTV],'scroll' if abs(b[SY]-a[SY])>0.5 else '-')].append((b[17]-a[17], b[18]-a[18], b[19]-a[19], b[20]-a[20]))
if tk:
    print("  ms per tick (sim gl band glyph) p95, by activity:")
    for k,v in sorted(tk.items(), key=lambda kv:-len(kv[1]))[:12]:
        q=lambda i: sorted(x[i] for x in v)[int(0.95*(len(v)-1))]
        print(f"   {k}: n {len(v)}  sim {q(0):.1f}  gl {q(1):.1f}  band {q(2):.1f}  glyph {q(3):.1f}")
print("  missed refreshes by (activity, act, scrolling), n>=60:")
for k,n in sorted(tot.items(), key=lambda kv:-kv[1]):
    if n>=60: print(f"   {k}: {100*miss[k]/n:.0f}% of {n}")
