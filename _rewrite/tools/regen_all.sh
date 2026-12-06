#!/bin/bash
# Regenerate every artifact in _rewrite/data from the repository + HK assets.
# Requirements: gcc, g++, python3, git; optional: pip install lupa (Lua syntax check).
# usage: regen_all.sh [assets_dir]   (assets_dir = clone of kaze170/Els_HK_2014-03-13 with data/*.kom)
set -e
R=$(cd "$(dirname "$0")/../.." && pwd)        # repo root
T=$R/_rewrite/tools; D=$R/_rewrite/data
A=${1:-/tmp/assets}
mkdir -p /tmp/pp/stub
# 1. lower-case include mirror (Linux gcc) + packet TUs
python3 $T/mirror.py
cd /tmp/mirror/kncwx2server/common
# 2. effective macro sets
echo '#include "serverdefine.h"' > /tmp/sd.c
head -612 /tmp/mirror/ktdxlib/ktdx.h > /tmp/mirror/ktdxlib/ktdx_head.h; echo '#endif' >> /tmp/mirror/ktdxlib/ktdx_head.h
mkdir -p /tmp/cstub; : > /tmp/cstub/antihackingstring.h
printf '#include "ktdx_head.h"\n#include "serverdefine.h"\n' > /tmp/cl2.c
for c in HK TW; do l=$(echo $c | tr A-Z a-z)
  gcc -E -dM -x c -DWIN32 -DNDEBUG -D_WINDOWS -DSERV_COUNTRY_$c -I. /tmp/sd.c | grep -v '^#define __' > $D/server_defines_$l.h
  (cd /tmp/mirror && gcc -E -dM -x c -DWIN32 -DNDEBUG -D_WINDOWS -DSERV_COUNTRY_$c -DCLIENT_COUNTRY_$c -D_SERVICE_ -D_USE_32BIT_TIME_T -DBUILD_BY_HUDSON \
     -I/tmp/cstub -Iktdxlib -Ikncwx2server/common -Ix2lib /tmp/cl2.c | grep -v '^#define __' > $D/client_defines_$l.h)
  # 3. event ids
  gcc -E -P -x c -DSERV_COUNTRY_$c -I. $T/ev.c -o /tmp/ev_$l.i
  python3 $T/evparse.py /tmp/ev_$l.i $D/eventids_$l.tsv
  # 4. packet schema
  $T/pp.sh all.cpp /tmp/pp/all_$l.i -DSERV_COUNTRY_$c
  python3 $T/packet_schema.py /tmp/pp/all_$l.i $D/packet_schema_$l.json
  # 5. country-preprocessed source tree + event usage
  python3 $T/mk_country_tree.py $R /tmp/${l}src $l
  python3 $T/event_usage.py /tmp/${l}src $D/eventids_$l.tsv $D/event_usage$( [ $l = tw ] && echo _tw ).json
done
# 6. stored procedures used by the HK build
python3 $T/db_callsites.py /tmp/hksrc $D/packet_schema_hk.json $D/db_callsites_hk.json $D/db_sp_signatures_hk.json
python3 $T/gen_db_ref.py $D/db_sp_signatures_hk.json $R/_rewrite/docs/ref_db_sp.md $D/stored_procs_used_hk.txt $R
python3 $T/dbthread_reach.py /tmp/hksrc $D/db_callsites_hk.json $D/dbthread_reach_hk.json
# 7. assets: KOM index, Lua extraction + decompilation
if [ -d "$A/data" ]; then
  python3 $T/kom_index.py $D/kom_index_hk.tsv $A/data/*.kom
  python3 $T/extract_kom.py /tmp/hk/luac $A/data/*.kom --ext .lua --std-luajit
  python3 $T/extract_kom.py /tmp/hk/misc $A/data/*.kom --ext .txt,.kim,.xml,.fx,.ini
  [ -x $T/ljdec/ljdec ] || $T/ljdec/build.sh
  mkdir -p /tmp/hk/lua; : > /tmp/hk/declist.txt
  for f in /tmp/hk/luac/*c; do b=$(basename "$f"); b=${b%c}; printf '%s\t%s\n' "$f" "/tmp/hk/lua/$b" >> /tmp/hk/declist.txt; done
  $T/ljdec/ljdec -l /tmp/hk/declist.txt
  python3 $T/lua_syntax_check.py /tmp/hk/lua || true
  python3 $T/lua_bindings.py $R $D/lua_bindings.json /tmp/hk/lua
  # optional: full-corpus run in wasmoon-lua5.1 (needs: npm i wasmoon-lua5.1@1.18.13 bun, in $LUAVM)
  LUAVM=${LUAVM:-/tmp/luavm}
  if [ -x $LUAVM/node_modules/.bin/bun ]; then
    cp $T/lua_vm_fulltest.ts $LUAVM/ && (cd $LUAVM && ./node_modules/.bin/bun lua_vm_fulltest.ts /tmp/hk/lua $D/lua_vm_fulltest_hk.json | head -3)
    # game-data tables read by the TS server (server/src/data/gamedata.ts; 06 §2.4)
    cp $T/extract_gamedata.ts $LUAVM/ && (cd $LUAVM && ./node_modules/.bin/bun extract_gamedata.ts /tmp/hk/lua $R/KncWX2Server/ServerResource/TW $D/gamedata)
  fi
  # item templets from the client's item.kim (after extract_gamedata: it rewrites index.json; doc 14 §5.1)
  python3 $T/slim_items.py /tmp/hk/misc/item.kim $D/gamedata
fi
# 8. markdown references
python3 $T/gen_docs.py $R/_rewrite
# 9. OnlyGlobal event provenance
python3 $T/event_global.py $R
# 10. NetError table (+ exe cross-check when the HK client is available)
python3 $T/neterror.py $R $( [ -f "$A/data/x2.exe" ] && echo "$A/data/x2.exe" )
# 11. D4: SPs reached by the login → village flow (doc 13 appendix)
{ echo '# ref — 登入→進村莊流程的 SP 簽章（自動產生，勿手改）'; echo
  echo '> 由 `tools/sp_flow.py --list data/sp_flow_login_entries.txt --md` 產生。順序 = 依 entry 清單遞迴走訪時的首次出現順序；行號為 repo 原檔（unifdef keep_lines）。語意見 13_sp_semantics_login.md。'; echo
  python3 $T/sp_flow.py --list $D/sp_flow_login_entries.txt --md; } > $R/_rewrite/docs/ref_sp_login.md
# 12. Phase 3: TS protocol tables for the server (server/src/proto/gen/*)
python3 $T/gen_ts_proto.py $R
# 13. E3: cross-check docs (links, § refs, ERR/event/SP names, source file + line numbers against repo / hksrc)
python3 $T/doccheck.py
