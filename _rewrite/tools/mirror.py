import os,re,sys
src='/home/user/source_2014-03'; dst='/tmp/mirror'
inc=re.compile(rb'^(\s*#\s*include\s*)"([^"]+)"',re.M)
def fix(m): return m.group(1)+b'"'+m.group(2).replace(b'\\',b'/').lower()+b'"'
for top in ['KncWX2Server/Common','KTDXLIB','X2Lib','X2ServerProtocol','X2','KNCSDK/Include']:
    for r,d,f in os.walk(os.path.join(src,top)):
        if '.svn' in r: continue
        for x in f:
            if not x.lower().endswith(('.h','.hpp','.inl')): continue
            p=os.path.join(r,x); rel=os.path.relpath(p,src).lower()
            o=os.path.join(dst,rel); os.makedirs(os.path.dirname(o),exist_ok=True)
            b=open(p,'rb').read()
            if b.startswith(b'\xef\xbb\xbf'): b=b[3:]
            open(o,'wb').write(inc.sub(fix,b.replace(b'\r\n',b'\n')))
# packet serializer translation units (needed by pp.sh / packet_schema.py)
for rel in ['KncWX2Server/Common/CommonPacket.cpp','KncWX2Server/Common/SystemPacket.cpp','KncWX2Server/Common/ClientPacket.cpp','KncWX2Server/Common/ServerPacket.cpp',
            'KncWX2Server/Common/OnlyGlobal/Packet/CommonPacket_Global.cpp','KncWX2Server/Common/OnlyGlobal/Packet/SystemPacket_Global.cpp',
            'KncWX2Server/Common/OnlyGlobal/Packet/ClientPacket_Global.cpp','KncWX2Server/Common/OnlyGlobal/Packet/ServerPacket_Global.cpp']:
    p=os.path.join(src,rel); o=os.path.join(dst,rel.lower())
    if not os.path.exists(p): continue
    b=open(p,'rb').read()
    if b.startswith(b'\xef\xbb\xbf'): b=b[3:]
    os.makedirs(os.path.dirname(o),exist_ok=True)
    open(o,'wb').write(inc.sub(fix,b.replace(b'\r\n',b'\n')))
open(os.path.join(dst,'kncwx2server/common/all.cpp'),'w').write('''#include "commonpacket.cpp"
#include "systempacket.cpp"
#include "clientpacket.cpp"
#include "onlyglobal/packet/commonpacket_global.cpp"
#include "onlyglobal/packet/systempacket_global.cpp"
#include "onlyglobal/packet/clientpacket_global.cpp"
#pragma SERVER_ONLY_BEGIN
#include "serverpacket.cpp"
#include "onlyglobal/packet/serverpacket_global.cpp"
''')
print('ok')
