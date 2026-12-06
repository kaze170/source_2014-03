import struct, zlib, re, sys
K30,K42,K14,K22,K40,K49=0xcc3d4ffb,0x593cdeaf,0xcf4235de,0xde34bd78,0x52b34a75,0x38d2dfa4
def mktable():
    t=[]
    for i in range(256):
        c=i
        for _ in range(8): c=(c>>1)^0xEDB88320 if c&1 else c>>1
        t.append(c)
    return t
T=mktable()
KEY1=b''.join(struct.pack('<I',k^K49) for k in (K30,K42,K14,K22,K40))
def xorcrc_decrypt(data,name):
    pre=bytearray()
    for ch in name.lower():
        v=ord(ch); pre.append(v&0xff); v>>=8
        if v: pre.append(v&0xff)
    n=len(data)
    for i in range(4):
        if n==0: break
        pre.append(n&0xff); n>>=8
    crc=0xFFFFFFFF
    for i,b in enumerate(pre):
        crc=(crc>>8)^T[(crc&0xff)^b^KEY1[i%20]]
    idx=len(pre)%20
    key=KEY1[idx:]+KEY1[:idx]
    out=bytearray(data)
    for i in range(len(out)):
        comp=(crc&0xff)^key[i%20]
        stored=out[i]^0xff^comp
        enc=T[stored]
        out[i]=(enc&0xff)^comp
        crc=(crc>>8)^((enc&0xFFFFFF00)|stored)
    return bytes(out)
def read_kom(path):
    b=open(path,'rb').read()
    assert b[:27]==b'KOG GC TEAM MASSFILE V.0.3.'
    cnt,comp=struct.unpack_from('<IB',b,52)
    ft,adl,hs=struct.unpack_from('<III',b,60)
    xml=b[72:72+hs].decode('cp950','replace')
    off=72+hs
    out=[]
    for m in re.finditer(r'<File ([^>]*)/>',xml):
        a=dict(re.findall(r'(\w+)="([^"]*)"',m.group(1)))
        cs=int(a['CompressedSize']); raw=b[off:off+cs]; off+=cs
        out.append((a,raw))
    return dict(count=cnt,compressed=comp,filetime=ft,adler=adl,headersize=hs,end=off,size=len(b)),out
if __name__=='__main__':
    info,files=read_kom(sys.argv[1]); print(info)
    for a,raw in files:
        alg=a['Algorithm']
        data=raw
        try:
            if alg=='2': data=xorcrc_decrypt(raw,a['Name'])
            dec=zlib.decompress(data)
            ok=len(dec)==int(a['Size'])
            print(alg,a['Name'],a['Size'],ok,'%08x'%zlib.adler32(raw),a['Checksum'],'%08x'%(zlib.crc32(raw)),dec[:60])
        except Exception as e:
            print(alg,a['Name'],'ERR',e, raw[:16].hex())
