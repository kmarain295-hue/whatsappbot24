#!/bin/bash
# RAM measurement for the bolt.diy webapp (Remix + Vite dev server on :3000).
# Captures: (1) dev-server process tree RSS, (2) system memory, (3) timestamp.
# Usage: bash measure-ram.sh <label>   -> writes /home/z/my-project/ram-<label>.txt

LABEL="${1:-snapshot}"
OUT="/home/z/my-project/ram-${LABEL}.txt"

# Find PID of process listening on :3000
PID=$(ss -tlnp 2>/dev/null | grep ":3000 " | grep -oP 'pid=\K[0-9]+' | head -1)

{
  echo "=== RAM SNAPSHOT: ${LABEL} @ $(date '+%Y-%m-%d %H:%M:%S') ==="
  if [ -z "$PID" ]; then
    echo "ERROR: no process listening on :3000"
    exit 1
  fi
  echo "Dev-server main PID: $PID"
  echo ""
  echo "--- Process tree (main + children) ---"
  TOTAL_KB=0
  MAIN_KB=$(ps -o rss= -p "$PID" | tr -d ' ')
  TOTAL_KB=$((TOTAL_KB + MAIN_KB))
  printf "%-8s %-10s %s\n" "PID" "RSS_KB" "CMD"
  printf "%-8s %-10s %s\n" "$PID" "$MAIN_KB" "$(ps -o cmd= -p "$PID" | cut -c1-80)"
  for CHILD in $(ps -o pid= --ppid "$PID" 2>/dev/null); do
    CKB=$(ps -o rss= -p "$CHILD" | tr -d ' ')
    [ -z "$CKB" ] && CKB=0
    TOTAL_KB=$((TOTAL_KB + CKB))
    printf "%-8s %-10s %s\n" "$CHILD" "$CKB" "$(ps -o cmd= -p "$CHILD" | cut -c1-80)"
  done
  echo ""
  echo "TOTAL_TREE_KB=$TOTAL_KB"
  echo "TOTAL_TREE_MB=$((TOTAL_KB / 1024)) MB"
  echo "MAIN_RSS_MB=$((MAIN_KB / 1024)) MB"
  echo ""
  echo "--- Orphaned webapp helper processes (not children of $PID) ---"
  ORPHAN_KB=0
  while IFS= read -r line; do
    OPID=$(echo "$line" | awk '{print $1}')
    OKB=$(echo "$line" | awk '{print $2}')
    OPPID=$(ps -o ppid= -p "$OPID" 2>/dev/null | tr -d ' ')
    if [ "$OPPID" != "$PID" ] && [ "$OPPID" != "1" ] || { [ "$OPPID" == "1" ] && ! ps -o cmd= -p "$OPPID" | grep -q "cli.js vite:dev"; }; then
      :
    fi
    echo "$line (ppid=$OPPID)"
  done < <(ps -eo pid,rss,cmd | grep -E "(workerd serve|esbuild --service|dart-sass/src/sass.snapshot|cli.js vite:dev)" | grep -v grep | awk '{print $1" "$2}')
  echo ""
  echo "--- System memory ---"
  free -m
  echo ""
  echo "--- Node/V8 flags of main process ---"
  tr '\0' '\n' < /proc/$PID/environ 2>/dev/null | grep -E '^(NODE_OPTIONS|UV_THREADPOOL_SIZE|NODE_NO_WARNINGS)' || echo "(none)"
  ps -o cmd= -p "$PID" | tr ' ' '\n' | grep -E '^--' || echo "(no V8 CLI flags)"
} > "$OUT" 2>&1

cat "$OUT"
