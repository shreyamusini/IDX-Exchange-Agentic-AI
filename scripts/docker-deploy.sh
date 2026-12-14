#!/usr/bin/env bash
# Runs the IDX assistant in Docker: the OpenClaw gateway with our skills, plus MySQL.
# Works the same on a Mac (Docker Desktop) and on a Linux server (e.g. AWS Lightsail).
#   1. checks Docker and the settings files (creates docker/.env with a gateway token)
#   2. builds the image and starts MySQL and the gateway
#   3. the first time: stops and lists the one-time OpenClaw steps (onboard, agent), then
#      you link WhatsApp after the next run
#   4. copies the skills into the container, installs their packages and venvs, and sets
#      the OpenClaw configs (scripts/deploy.sh --in-container)
#   5. restarts the gateway and runs the check inside the container
#
# Usage:  ./scripts/docker-deploy.sh               deploy (run tests first on this machine)
#         ./scripts/docker-deploy.sh --skip-tests  deploy without running the tests
set -euo pipefail
source "$(dirname "$0")/lib.sh"

SKIP_TESTS=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) die "Unknown option: $arg (try --help)" ;;
  esac
done

step "Checking Docker"
command -v docker >/dev/null || die "Docker isn't installed. Install Docker Desktop (Mac) or Docker Engine (Linux), then run this again."
docker info >/dev/null 2>&1 || die "Docker isn't running. Start Docker Desktop (or: sudo systemctl start docker), then run this again."
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is missing (docker compose version)."
ok "$(docker --version)"

step "Settings"
[ -f "$SKILLS_DIR/.env" ] || die "skills/.env is missing. Copy skills/.env.example to skills/.env and fill it in."
if [ ! -f "$ROOT/docker/.env" ]; then
  cp "$ROOT/docker/.env.example" "$ROOT/docker/.env"
  token="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
  sed -i.bak "s/^OPENCLAW_GATEWAY_TOKEN=.*/OPENCLAW_GATEWAY_TOKEN=$token/" "$ROOT/docker/.env" && rm -f "$ROOT/docker/.env.bak"
  ok "Created docker/.env with a new gateway token"
else
  ok "docker/.env"
fi
ok "skills/.env"

if [ "$SKIP_TESTS" = 0 ] && [ -d "$SKILLS_DIR/node_modules" ]; then
  step "Running tests on this machine"
  "$ROOT/scripts/test-all.sh" || die "Tests failed, so nothing was deployed. Fix them, or run with --skip-tests."
fi

# The gateway and a non-Docker gateway can't both use port 18789 or the same WhatsApp number
port="$(setting_value GATEWAY_HOST_PORT "$ROOT/docker/.env")"; port="${port:-18789}"
if ! dc ps --status running --services 2>/dev/null | grep -qx gateway && nc -z 127.0.0.1 "$port" >/dev/null 2>&1; then
  die "Something is already using port $port, probably the gateway running outside Docker. Stop it first: (cd $OPENCLAW_DIR && pnpm openclaw gateway stop)"
fi

if ! docker volume inspect idx-assistant_mysql-data >/dev/null 2>&1 && ! ls "$ROOT"/docker/mysql-init/*.sql* >/dev/null 2>&1; then
  warn "No database export in docker/mysql-init/, so the Docker MySQL will start empty."
  warn "On the computer with the data, run ./scripts/export-db.sh and copy docker/mysql-init/ here first."
fi

step "Building the image and starting MySQL (the first start loads the database, which can take a few minutes)"
dc build
dc up -d --wait mysql
ok "MySQL is up"

# One-time OpenClaw setup. Docker has its own OpenClaw state (in a volume), separate
# from this computer's ~/.openclaw, so it needs its own onboarding and agent.
in_state() { dc run --rm --no-deps -T --entrypoint test gateway "$@" >/dev/null 2>&1; }
if ! in_state -f /home/node/.openclaw/openclaw.json || ! in_state -d "/home/node/.openclaw/workspace/$AGENT"; then
  step "One-time OpenClaw setup"
  cat <<STEPS
  Run these once, then run ./scripts/docker-deploy.sh again:

  1. Onboard (sign in to the model provider; skip installing a gateway service, Docker runs it):
       ./scripts/dc.sh openclaw onboard
  2. Create the agent and its workspace:
       ./scripts/dc.sh openclaw agents add $AGENT --workspace /home/node/.openclaw/workspace/$AGENT --non-interactive

  After the next deploy, link WhatsApp and approve your number:
       ./scripts/dc.sh openclaw channels login --channel whatsapp
       ./scripts/dc.sh openclaw pairing approve whatsapp <CODE>
STEPS
  exit 0
fi

step "Starting the gateway"
dc up -d gateway
ok "Gateway is up"

step "Installing the skills inside the container"
dc exec -T \
  -e OPENCLAW_SKILLS_DIR="/home/node/.openclaw/workspace/$AGENT/skills" \
  -e OPENCLAW_CLI="node /app/openclaw.mjs" \
  gateway bash /opt/idx/scripts/deploy.sh --in-container

step "Restarting the gateway"
dc restart gateway
ok "Restarted"

step "Checking inside the container"
sleep 5
dc exec -T -e OPENCLAW_SKILLS_DIR="/home/node/.openclaw/workspace/$AGENT/skills" \
  gateway bash /opt/idx/scripts/check.sh --deployed || die "Running, but the check found problems (see above)."

printf '\n%s✔ Running in Docker.%s Send /new on WhatsApp so the agent loads the updated skills.\n' "$GREEN" "$RESET"
echo "  First time? Link WhatsApp:  ./scripts/dc.sh openclaw channels login --channel whatsapp"
echo "  Logs: ./scripts/dc.sh logs -f gateway    Stop: ./scripts/dc.sh down"
