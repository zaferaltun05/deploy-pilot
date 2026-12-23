#!/bin/sh
# Stands in for docker on the test server. State is kept in $FAKE; tags that begin with "bad" start but answer 503.
echo "$RELEASE_TAG|$*" >> "$FAKE/calls"
running() { cat "$FAKE/running" 2>/dev/null; }
case "$1" in
  version) [ -e "$FAKE/denied" ] && { echo "permission denied while trying to connect" ; exit 1; }; echo 27.0.0; exit 0;;
  compose) shift;;
esac
[ "$1" = version ] && { echo 2.30.0; exit 0; }
[ "$1" = -f ] && { file=$2; shift 2; }
case "$1" in
  config) grep -q '^services:' "$file" || { echo "services must be a mapping"; exit 15; }
    [ "$2" = --images ] && sed -n "s/.*image: *\"*\([^\":]*\):.*/\1:$RELEASE_TAG/p" "$file"; exit 0;;
  pull) case "$RELEASE_TAG" in missing*) echo "manifest unknown"; exit 1;; slow*) echo "pulling slowly"; sleep 20;; esac; printf 'web Pulling\r\033[32mweb Pulled\033[0m\n';;
  up) case "$RELEASE_TAG" in broken*) echo "port is already allocated"; exit 1;; esac; echo "$RELEASE_TAG" > "$FAKE/running"; echo "Container web-1 Started";;
  ps) [ -n "$(running)" ] && printf '{"Service":"web","Name":"web-1","Image":"example/web:%s","State":"running","Health":"","ExitCode":0,"Status":"Up 3 seconds","Ports":"127.0.0.1:8080->80/tcp"}\n' "$(running)"; exit 0;;
  logs) echo "web-1 | GET /?q=<b>world</b> 200"; exec sleep 30;;
  restart|stop|start) echo "Container $2 ${1}ed";;
  *) echo "unknown $*"; exit 64;;
esac
