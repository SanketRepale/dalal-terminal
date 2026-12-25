#!/bin/sh
# Starts the app on macOS or Linux. For sample data: ./start.sh --demo
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Get the LTS version from https://nodejs.org, then run this again."
  exit 1
fi
exec node scripts/launch.js "$@"
