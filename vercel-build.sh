set -eu
target=build
remote=false
if [ "${VERCEL_ENV:-}" = production ]; then
  remote=true
  if [ "${PARTY_BETA:-}" != false ]; then target=build:beta; fi
fi
if [ "${PARTY_BETA:-}" = true ]; then target=build:beta; fi
if [ -n "${REMOTE_ENABLED:-}" ]; then
  remote=false
  if [ "$REMOTE_ENABLED" = true ]; then remote=true; fi
fi
npm run "$target" -- --define=REMOTE_ENABLED="$remote"
