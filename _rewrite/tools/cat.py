import sys
for p in sys.argv[1:]:
    b=open(p,'rb').read()
    for enc in ('utf-8-sig','cp949','big5','cp1252'):
        try: s=b.decode(enc); break
        except: pass
    else: s=b.decode('cp949','replace')
    sys.stdout.write(s.replace('\r\n','\n'))
