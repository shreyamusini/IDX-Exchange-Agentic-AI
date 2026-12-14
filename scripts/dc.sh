#!/usr/bin/env bash
# docker compose for the IDX assistant, with the right files and settings, so
#   ./scripts/dc.sh <anything>   is the same as the long   docker compose -f ... <anything>
# plus one shortcut for OpenClaw commands inside the gateway container:
#   ./scripts/dc.sh openclaw <command>
#
# Examples:
#   ./scripts/dc.sh ps                                       what's running
#   ./scripts/dc.sh logs -f gateway                          follow the gateway's log
#   ./scripts/dc.sh openclaw onboard                         one-time OpenClaw setup
#   ./scripts/dc.sh openclaw channels login --channel whatsapp   link WhatsApp (QR code)
#   ./scripts/dc.sh openclaw status                          OpenClaw status
#   ./scripts/dc.sh down                                     stop everything (data stays in volumes)
set -euo pipefail
source "$(dirname "$0")/lib.sh"

if [ "${1:-}" = "openclaw" ]; then
  shift
  if dc ps --status running --services 2>/dev/null | grep -qx gateway; then
    # The gateway is running: run the command in its container
    dc exec gateway node /app/openclaw.mjs "$@"
  else
    # Not running yet (e.g. before onboarding): a one-off container with the same state
    dc run --rm --no-deps --entrypoint node gateway /app/openclaw.mjs "$@"
  fi
else
  dc "$@"
fi
