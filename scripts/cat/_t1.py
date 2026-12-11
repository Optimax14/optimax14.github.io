import sys, time, numpy as np
from glbrig import Glb
import reshape as RS
S='/tmp/claude-1000/s/556894559676/scratchpad'
t0=time.time()
go=Glb(S+'/backup-orig/cat.glb'); g=Glb(S+'/backup-orig/cat.glb')
E,info,old_t,_=RS.reshape(g)
print(info)
names=sys.argv[1].split(',') if len(sys.argv)>1 else None
new=RS.retarget(go,g,E,old_t,names)
for name,c in new.items():
    g.set_clip(name,None,c)
g.compact(); print(g.save(S+'/sitecopy-anim/client/public/cat/cat_t1.glb'), time.time()-t0)
