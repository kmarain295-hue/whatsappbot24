#!/bin/bash
# Watchdog for the cloned bolt.diy dev server (port 3000).
# Restarts `pnpm run dev` if it exits or stops answering, logs to dev-server.log.
cd /home/z/repo-clone

for i in $(seq 1 40); do
  echo "[watchdog] launch attempt $i — $(date)" >> dev-server.log
  pnpm run dev >> dev-server.log 2>&1 &
  PID=$!
  echo "[watchdog] started pid $PID" >> dev-server.log

  # Wait up to 90s for the server to answer HTTP on :3000.
  ok=0
  for j in $(seq 1 90); do
    sleep 1
    if ! kill -0 "$PID" 2>/dev/null; then
      echo "[watchdog] process died after ${j}s" >> dev-server.log
      break
    fi
    code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 http://localhost:3000/ 2>/dev/null)
    if [ "$code" = "200" ]; then
      ok=1
      break
    fi
  done

  if [ "$ok" = "1" ]; then
    echo "[watchdog] server healthy (pid $PID), monitoring" >> dev-server.log
    # Monitor forever: restart if the process exits.
    while kill -0 "$PID" 2>/dev/null; do
      sleep 5
    done
    echo "[watchdog] server exited, restarting in 3s" >> dev-server.log
    sleep 3
  else
    echo "[watchdog] launch attempt $i failed, retrying in 3s" >> dev-server.log
    sleep 3
  fi
done

echo "[watchdog] giving up after 40 attempts" >> dev-server.log
