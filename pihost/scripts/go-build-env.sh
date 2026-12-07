#!/bin/sh
# Shared public-module settings. Source this file; never evaluate configuration.
GOPROXY="${GOPROXY:-https://goproxy.cn|https://proxy.golang.org|direct}"
GOSUMDB="${GOSUMDB:-sum.golang.org}"
export GOPROXY GOSUMDB

if [ "$GOSUMDB" = off ]; then
  echo 'Go checksum verification must remain enabled; configure a reachable checksum source instead.' >&2
  exit 2
fi

# Retry dependency operations only. Partial downloads remain in Go's verified
# module cache, and a failed command always remains a failed build.
go_download_retry() {
  go_download_attempt=1
  while :; do
    if "$@"; then return 0; else go_download_status=$?; fi
    if [ "$go_download_attempt" -ge 3 ]; then return "$go_download_status"; fi
    echo "Go dependency operation failed (attempt $go_download_attempt/3); retrying." >&2
    sleep "$go_download_attempt"
    go_download_attempt=$((go_download_attempt + 1))
  done
}
