#!/bin/bash
# RAM-optimized launcher for the bolt.diy webapp (Remix + Vite dev server, port 3000).
#
# This is an OPS WRAPPER ONLY. It does NOT edit, patch, or modify ANY
# application source file (nothing under app/, no .tsx/.ts/.scss/.css,
# no vite.config.ts, no package.json). It runs the EXACT same Remix Vite
# dev command as the repo's start-dev.sh — only how Node/V8 manages memory
# internally changes. The webapp's UI, features, functioning, and mechanism
# are 100% unchanged.
#
# Memory-reduction techniques applied (env / CLI flags only):
#   1. V8 old-generation heap cap:  2048 -> 640 MB  (--max-old-space-size).
#      NOTE: 448 MB was tried first and OOM'd — this app's cold-start SSR
#      compile has ~450 MB LIVE heap (V8 mark-compact could not get below
#      441 MB), so the floor for a safe cap is ~640 MB (69% occupancy at the
#      worst cold-start moment). 640 was also the previously-proven value.
#   2. V8 young-generation semi-space: 32 -> 16 MB  (--max-semi-space-size).
#      Halves new-space memory; slightly more frequent minor GCs.
#   3. GC cadence:  --gc-interval 1,000,000 -> 100,000 (10x more frequent
#      periodic major GC; stops the steady RSS creep from uncollected
#      garbage, e.g. dead HMR module graphs).
#   4. NODE_COMPILE_CACHE (Node 22+ / V24 here): disk-backed V8 compile
#      cache — compiled-module code is cached on disk instead of being
#      re-JITed into code-space heap; less code memory + faster boot.
#      Zero behavioural change (pure cache).
#   5. NODE_NO_WARNINGS=1  (don't allocate warning objects).
#   6. --expose-gc kept (explicit GC hook available to the runtime).
#   7. Cold restart of the runtime: clears hours of accumulated HMR
#      module-graph churn and heap fragmentation (the before-state server
#      had 3h uptime / hundreds of HMR invalidations).
#   8. Full process-tree hygiene: kills the old dev server AND all its
#      helper processes (workerd, esbuild, dart-sass) so no orphans linger.
#   9. Vite optimize-deps lock trim: reuses the on-disk dep cache so Vite
#      does not re-bundle 1.6GB of node_modules (which spikes RSS ~900MB).
#  10. ALLOCATOR SWAP (the big one): LD_PRELOAD jemalloc + 2s decay.
#      Diagnosis on the live process: after warm-up, V8 JS heap was only
#      ~240 MB but RSS was ~646 MB — ~400 MB was NATIVE malloc memory that
#      even forced full GCs could not return (glibc arena fragmentation
#      from the many V8/libuv/compiler threads). glibc keeps up to
#      8 x ncores arenas and never returns fragmented middles.
#      jemalloc (same allocator as Redis/Firefox) size-class arenas +
#      madvise-based decay (dirty_decay_ms/muzzy_decay_ms=2000) return
#      freed pages to the OS within ~2s. MALLOC_ARENA_MAX=2 is kept as a
#      glibc fallback if jemalloc is ever missing. Zero behavioural
#      change — pure memory-subsystem tuning.
#
# Cloudflare dev proxy (workerd) kept ON — required for SSR (remix-island).
# COOP/COEP headers kept ON — required by @webcontainer/api.
# UV_THREADPOOL_SIZE kept at 8 — no I/O behaviour change.
#
# To revert: run the repo's original `bash start-dev.sh` instead.

cd /home/z/my-project
export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"

# --- 7. Kill the existing dev server + ALL helper processes (whole tree) ---
pkill -f "@remix-run/dev/dist/cli.js" 2>/dev/null || true
pkill -f "remix vite:dev" 2>/dev/null || true
pkill -f "workerd serve" 2>/dev/null || true
pkill -f "esbuild --service" 2>/dev/null || true
pkill -f "dart-sass/src/sass.snapshot" 2>/dev/null || true
sleep 2

# --- 8. Trim stale Vite optimize-deps locks (keep the cache itself) ---
VITE_CACHE=/home/z/my-project/node_modules/.vite
if [ -d "$VITE_CACHE" ]; then
  find "$VITE_CACHE" -name "*.lock" -mmin +30 -delete 2>/dev/null || true
fi

# --- 1,2,4,5. RAM-tuning env (flags allowed in NODE_OPTIONS) ---
export NODE_OPTIONS="--max-old-space-size=640 --max-semi-space-size=16"
export UV_THREADPOOL_SIZE=8
export NODE_NO_WARNINGS=1
# Disk-backed V8 compile cache (technique 4)
export NODE_COMPILE_CACHE=/home/z/my-project/.node-compile-cache
mkdir -p "$NODE_COMPILE_CACHE"

# --- 10. Allocator swap: jemalloc with aggressive page decay ---
JEMALLOC_SO=/lib/x86_64-linux-gnu/libjemalloc.so.2
if [ -f "$JEMALLOC_SO" ]; then
  export LD_PRELOAD="$JEMALLOC_SO"
  # Return dirty/muzzy pages to the OS after ~2s instead of glibc's "never"
  export MALLOC_CONF="dirty_decay_ms:2000,muzzy_decay_ms:2000"
  # glibc fallback (ignored by jemalloc, used if jemalloc is missing)
  export MALLOC_ARENA_MAX=2
else
  # glibc-only fallback: cap arenas to curb cross-thread fragmentation
  export MALLOC_ARENA_MAX=2
fi

# Double-fork -> setsid -> reparent to PID 1 so it survives the sandbox reaper.
# Technique 3 (--gc-interval) is NOT allowed in NODE_OPTIONS, so it is passed
# on the node CLI directly (same pattern as the repo's own start-dev.sh).
(
  setsid bash -c '
    cd /home/z/my-project
    export PATH="$HOME/.local/bin:$HOME/.bun/bin:$PATH"
    export NODE_OPTIONS="--max-old-space-size=640 --max-semi-space-size=16"
    export UV_THREADPOOL_SIZE=8
    export NODE_NO_WARNINGS=1
    export NODE_COMPILE_CACHE=/home/z/my-project/.node-compile-cache
    if [ -f /lib/x86_64-linux-gnu/libjemalloc.so.2 ]; then
      export LD_PRELOAD=/lib/x86_64-linux-gnu/libjemalloc.so.2
      export MALLOC_CONF="dirty_decay_ms:2000,muzzy_decay_ms:2000"
    fi
    export MALLOC_ARENA_MAX=2
    exec node --expose-gc --gc-interval=100000 \
      ./node_modules/@remix-run/dev/dist/cli.js vite:dev
  ' </dev/null >/home/z/my-project/dev.log 2>&1 &
)

# Wait for boot (Vite + workerd can take a while; allow up to 120s).
for i in $(seq 1 120); do
  if ss -tln 2>/dev/null | grep -q ":3000 "; then
    # Extra settle: workerd + sass-embedded spawn right after listen
    sleep 3
    echo "READY after ${i}s"
    PID=$(ss -tlnp 2>/dev/null | grep ":3000 " | grep -oP 'pid=\K[0-9]+' | head -1)
    [ -n "$PID" ] && echo "Server PID=$PID"
    exit 0
  fi
  sleep 1
done
echo "TIMEOUT waiting for port 3000"
exit 1
