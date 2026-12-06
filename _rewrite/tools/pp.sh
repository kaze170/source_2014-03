#!/bin/bash
# usage: pp.sh <file> <out> [extra defines]
f=$1; out=$2; shift 2
for i in $(seq 1 200); do
  err=$(gcc -E -P -w -x c++ -nostdinc -std=c++98 "$@" -I. -I/tmp/pp/stub -I/tmp/mirror/kncwx2server/common -I/tmp/mirror/kncsdk/include -I/tmp/mirror/x2serverprotocol "$f" -o "$out" 2>&1 | grep -m1 "fatal error")
  [ -z "$err" ] && exit 0
  h=$(echo "$err" | sed -E 's/.*fatal error: ([^:]+): No such.*/\1/')
  [ "$h" = "$err" ] && { echo "$err"; exit 1; }
  mkdir -p "/tmp/pp/stub/$(dirname "$h")"; : > "/tmp/pp/stub/$h"
done
