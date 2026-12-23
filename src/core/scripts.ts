// The programs that run on the server. They only use POSIX sh, coreutils and docker, and every value arrives as a quoted variable.
// Lines that begin with "@" are answers for DeployPilot, everything else is shown in the log.

/** Reads only. TAG may be empty. */
export const CHECK = `
answer() { printf '@%s=%s\\n' "$1" "$2"; }
if ! command -v docker >/dev/null 2>&1; then answer docker missing; exit 0; fi
if v=$(docker version --format '{{.Server.Version}}' 2>&1); then answer docker "$v"; else answer docker denied; printf '%s\\n' "$v"; exit 0; fi
if v=$(docker compose version --short 2>/dev/null); then answer compose "$v"; else answer compose missing; exit 0; fi
if ! cd -- "$DIR" 2>/dev/null; then answer dir missing; exit 0; fi
if [ -w . ]; then answer dir ok; else answer dir readonly; fi
answer free "$(df -Pk . | awk 'NR==2 {print $4}')"
if [ -r .deploypilot/state ]; then sed -n -e 's/^current=/@current=/p' -e 's/^previous=/@previous=/p' .deploypilot/state; fi
if [ -d .deploypilot/lock ]; then answer lock "$(cat .deploypilot/lock/owner 2>/dev/null || echo unknown)"; fi
if [ ! -r "$FILE" ]; then answer file missing; exit 0; fi
if grep -q 'RELEASE_TAG' -- "$FILE"; then answer tagged yes; else answer tagged no; fi
export RELEASE_TAG="\${TAG:-check}"
if v=$(dc config -q 2>&1); then answer file ok; else answer file invalid; printf '%s\\n' "$v"; exit 0; fi
dc config --images 2>/dev/null | sort -u | sed 's/^/@image=/'
`;

/** The lock is a folder because creating one succeeds only once. A lock older than two hours belongs to a run that died. */
export const LOCK = `
cd -- "$DIR"
mkdir -p .deploypilot
if [ -n "$(find .deploypilot/lock -maxdepth 0 -mmin +120 2>/dev/null)" ]; then rm -rf .deploypilot/lock; fi
if ! mkdir .deploypilot/lock 2>/dev/null; then cat .deploypilot/lock/owner 2>/dev/null; exit 9; fi
printf '%s\\n' "$RUN" > .deploypilot/lock/owner
if [ -r .deploypilot/state ]; then sed -n -e 's/^current=/@current=/p' -e 's/^previous=/@previous=/p' .deploypilot/state; fi
`;
export const UNLOCK = `
cd -- "$DIR"
if [ "$(cat .deploypilot/lock/owner 2>/dev/null)" = "$RUN" ]; then rm -rf .deploypilot/lock; fi
`;

export const PULL = `
cd -- "$DIR"
export RELEASE_TAG="$TAG"
dc pull 2>&1
`;
export const UP = `
cd -- "$DIR"
export RELEASE_TAG="$TAG"
dc up -d 2>&1
`;
/** Written to a second file first: a broken connection never leaves half a state. */
export const COMMIT = `
cd -- "$DIR"
printf 'current=%s\\nprevious=%s\\n' "$TAG" "$PREVIOUS" > .deploypilot/state.new
mv -f .deploypilot/state.new .deploypilot/state
`;

const WITH_CURRENT = `
cd -- "$DIR"
RELEASE_TAG=$(sed -n 's/^current=//p' .deploypilot/state 2>/dev/null || true)
export RELEASE_TAG="\${RELEASE_TAG:-unknown}"
`;
export const SERVICES = `${WITH_CURRENT}dc ps -a --format json`;
export const LOGS = `${WITH_CURRENT}exec docker compose -f "$FILE" logs --no-color --tail 200 -f \${SERVICE:+"$SERVICE"} 2>&1`;
export const CONTROL = `${WITH_CURRENT}
case "$DO" in restart|stop|start) dc "$DO" "$SERVICE" 2>&1;; *) exit 2;; esac
`;

export const READ_FILE = `
cd -- "$DIR"
if [ ! -r "$FILE" ]; then exit 8; fi
head -c 200000 -- "$FILE"
`;
/** "ln" fails when the name exists, so a file that somebody else wrote is never replaced. */
export const WRITE_FILE = `
mkdir -p -- "$DIR"
cd -- "$DIR"
if [ -e "$FILE" ]; then exit 7; fi
umask 027
printf '%s' "$CONTENT" > ".deploypilot-$RUN"
if ln -- ".deploypilot-$RUN" "$FILE" 2>/dev/null; then rm -f -- ".deploypilot-$RUN"; else rm -f -- ".deploypilot-$RUN"; exit 7; fi
`;

/** One request from the server itself. Prints the HTTP status, or 0. */
export const PROBE = `
if [ -n "$URL" ]; then
  if command -v curl >/dev/null 2>&1; then code=$(curl -s -o /dev/null -m 5 -w '%{http_code}' -- "$URL" || true); printf '@http=%s\\n' "\${code:-0}"
  elif command -v wget >/dev/null 2>&1; then if wget -q -T 5 -O /dev/null -- "$URL"; then echo '@http=200'; else echo '@http=0'; fi
  else echo '@http=notool'; fi
fi
if [ "$PORT" != 0 ]; then
  if command -v nc >/dev/null 2>&1; then if nc -z -w 5 127.0.0.1 "$PORT" >/dev/null 2>&1; then echo '@tcp=ok'; else echo '@tcp=no'; fi
  elif command -v bash >/dev/null 2>&1; then if bash -c 'exec 3<>/dev/tcp/127.0.0.1/$1' probe "$PORT" 2>/dev/null; then echo '@tcp=ok'; else echo '@tcp=no'; fi
  else echo '@tcp=notool'; fi
fi
`;

export function answers(out: string): { values: Record<string, string>; images: string[] } {
  const values: Record<string, string> = {}, images: string[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^@([a-z]+)=(.*)$/.exec(line);
    if (m && m[1] === "image") images.push(m[2]); else if (m) values[m[1]] = m[2].trim();
  }
  return { values, images };
}
