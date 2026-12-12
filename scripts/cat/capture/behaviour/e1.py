def load(p):
    global s,P
    P=p; s=open(p).read()
def rep(a,b,cnt=1):
    global s
    assert s.count(a)==cnt,(s.count(a),a[:80])
    s=s.replace(a,b)
def cut(a,b,new=''):
    global s
    assert s.count(a)==1,(s.count(a),a[:80])
    i=s.index(a); j=s.index(b,i); s=s[:i]+new+s[j:]
def save(): open(P,'w').write(s)
