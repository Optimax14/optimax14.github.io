import sys,glob
from PIL import Image
for tag in sys.argv[1:]:
    names=sorted(set(f.rsplit('-',1)[0] for f in glob.glob(f"st-{tag}-*.png")))
    rows=[]
    for n in names:
        ims=[Image.open(f"{n}-{i}.png").convert("RGB") for i in range(6)]
        ims=[im.resize((im.width*360//im.height,360)) for im in ims]
        w=sum(i.width+4 for i in ims); o=Image.new("RGB",(w,360),(255,0,255)); x=0
        for im in ims: o.paste(im,(x,0)); x+=im.width+4
        rows.append(o)
    for n,r in zip(names,rows): r.save(f"strip-{n[3:]}.png"); print(n,r.size)
