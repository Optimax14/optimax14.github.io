import sys,glob
from PIL import Image
import numpy as np
for pre in sorted(set(f.rsplit('-',1)[0] for f in glob.glob("cast-*.png"))):
  if True:
    fs=sorted(glob.glob(pre+"-*.png")); ims=[Image.open(f).convert("RGB") for f in fs]
    import json
    m=json.load(open(pre+".json")); k=ims[0].width/1440
    cx,cy=m["at"][0]*k,m["at"][1]*k
    x0,y0=int(max(0,cx-200*k)),int(max(0,cy-230*k)); x1,y1=int(min(ims[0].width,x0+400*k)),int(min(ims[0].height,y0+300*k))
    cr=[i.crop((x0,y0,x1,y1)) for i in ims]; w,h=cr[0].size; n=len(cr); cols=8
    o=Image.new("RGB",(cols*(w+3),((n+cols-1)//cols)*(h+3)),(255,0,255))
    for k,c in enumerate(cr): o.paste(c,((k%cols)*(w+3),(k//cols)*(h+3)))
    o.save("sheet-"+pre[5:]+".png"); print(pre,o.size,(x0,y0,x1,y1))
