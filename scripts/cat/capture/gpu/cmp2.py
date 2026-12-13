import sys,glob
from PIL import Image
import numpy as np
for f in sorted(glob.glob("cm-*-gpu.png")):
    a=Image.open(f.replace("-gpu.png","-cpu.png")).convert("RGB"); b=Image.open(f).convert("RGB")
    d=np.abs(np.asarray(a).astype(int)-np.asarray(b).astype(int)).max(axis=2)
    print(f[3:-8], "px differing >24:", int((d>24).sum()), "of", d.size, "mean abs", round(float(d.mean()),3))
    o=Image.new("RGB",(a.width*2+6,a.height),(255,0,255)); o.paste(a,(0,0)); o.paste(b,(a.width+6,0)); o.resize((o.width*2,o.height*2),Image.NEAREST).save("cmp-"+f[3:-8]+".png")
