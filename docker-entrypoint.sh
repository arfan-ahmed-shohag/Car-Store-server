#!/bin/sh
# Container start: apply pending migrations (safe to repeat: already-applied ones are skipped),
# then hand the process over to Node so it receives Render's stop signal directly.
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Applying database migrations..."
  npx --no-install prisma migrate deploy
fi

exec node dist/main.js
