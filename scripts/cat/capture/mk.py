import json,sys,math
tag=sys.argv[1]; G='/tmp/claude-1000/s/556894559676/scratchpad/gait/'
PI=math.pi
def w(name,segs,cols=6,**k):
    json.dump(dict(out=G+f'{tag}-{name}.png',cols=cols,segs=segs,**k),open(G+f'spec-{name}.json','w'))
mv=lambda g,r=1,**k: dict(act='move',gait=g,rate=r,mood='run' if g in('run','chase_ball') else 'idle',**k)
w('run',[dict(label='run',th=0,ctl=mv('run'),warm=1.0,n=14,dt=1/30), dict(label='run L',th=PI,ctl=mv('run'),warm=1.0,n=7,dt=2/30),dict(label='run 3/4',th=0.9,ctl=mv('run'),warm=1.0,n=7,dt=2/30)],cols=7)
w('trot',[dict(label='trot',th=0,ctl=mv('trot'),warm=1.0,n=16,dt=1/30)],cols=8)
w('chase',[dict(label='chase',th=0,ctl=mv('chase_ball'),warm=1.0,n=14,dt=1/30)],cols=7)
w('walk',[dict(label='walk',th=0,ctl=mv('walk'),warm=1.0,n=12,dt=1/12)],cols=6)
w('stop',[dict(label='run>stop',th=0,ctl=mv('run'),warm=1.0,n=14,dt=1/20,then=dict(at=3,ctl=dict(act='idle',rate=0,mood='idle'))),
          dict(label='idle>run',th=0,ctl=dict(act='idle'),warm=1.0,n=14,dt=1/20,then=dict(at=2,ctl=mv('run')))],cols=7)
w('shift',[dict(label='walk>trot',th=0,ctl=mv('walk'),warm=1.0,n=12,dt=1/20,then=dict(at=2,ctl=mv('trot',0.8))),
           dict(label='trot>run',th=0,ctl=mv('trot'),warm=1.0,n=12,dt=1/20,then=dict(at=2,ctl=mv('run',0.75)))],cols=6)
w('turn',[dict(label='turn',th=0,ctl=mv('run',0.8,turn=5.0),warm=0.0,n=14,dt=1/15)],cols=7)
moods=[('idle',dict(act='idle',mood='idle')),('happy',dict(act='idle',mood='happy')),('annoyed',dict(act='idle',mood='annoyed')),('stalk',dict(act='crouch',mood='stalk',gait='stalk')),('run',mv('run'))]
segs=[]
for th,nm in((0,'R'),(PI/2,'toward'),(-PI/2,'away')):
    for m,c in moods: segs.append(dict(label=f'{m} {nm}',th=th,ctl=c,warm=2.5,n=5,dt=0.2 if m!='run' else 0.1,w=300))
w('tail',segs,cols=10,w=288,h=260)
