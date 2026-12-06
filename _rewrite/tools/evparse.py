import re,sys
s=open(sys.argv[1],encoding='latin1').read()
toks=re.findall(r'@@\s*(.*?)\s*@@|(SYS_BEGIN|CLI_BEGIN|SRV_BEGIN)',s,re.S)
out=[];n=0;sec=None;sym={}
for e,b in toks:
    if b:
        sec=b
        if b=='CLI_BEGIN': sym['E_CLIENT_EVENT_ID_BEGIN']=n
        if b=='SRV_BEGIN': sym['E_SERVER_EVENT_ID_BEGIN']=n
        continue
    e=' '.join(e.split())
    if '=' in e:
        name,v=[x.strip() for x in e.split('=',1)]
        n=int(v,0) if re.match(r'^(0x)?[0-9a-fA-F]+$',v) else sym[v]
    else: name=e
    sym[name]=n; out.append((sec,name,n)); n+=1
open(sys.argv[2],'w').write('\n'.join(f'{a}\t{b}\t{c}' for a,b,c in out)+'\n')
print(len(out), sym['E_SYSTEM_EVENT_ID_END'], sym['EGS_CLIENT_EVENT_ID_END'], out[-1])
d={}
for a,b,c in out: d.setdefault(b,[]).append(c)
print('dups',[k for k,v in d.items() if len(v)>1][:10])
