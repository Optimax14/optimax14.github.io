import sys
from PIL import Image
import numpy as np
tag=sys.argv[1]
for n in ["rest","walk","walk2","held"]:
    try: a=Image.open(f"{tag}-{n}-cpu.png").convert("RGB"); b=Image.open(f"{tag}-{n}-gpu.png").convert("RGB")
    except Exception as e: print(n,e); continue
    A=np.asarray(a).astype(int); B=np.asarray(b).astype(int); d=np.abs(A-B).max(axis=2)
    ys,xs=np.nonzero(d>24)
    print(n, a.size, "px differing>24:", len(ys), "of", d.size, "mean abs", d.mean().round(3), "bbox", (xs.min(),ys.min(),xs.max(),ys.max()) if len(ys) else None)
    o=Image.new("RGB",(a.width*2+10,a.height),(255,0,255)); o.paste(a,(0,0)); o.paste(b,(a.width+10,0)); o.save(f"cmp-{tag}-{n}.png")
    if len(ys):
        cx,cy=int(np.median(xs)),int(np.median(ys)); box=(max(0,cx-60),max(0,cy-45),max(0,cx-60)+120,max(0,cy-45)+90)
        z=Image.new("RGB",(250,90),(255,0,255)); z.paste(a.crop(box),(0,0)); z.paste(b.crop(box),(130,0)); z.resize((2000,720),Image.NEAREST).save(f"zoom-{tag}-{n}.png")
