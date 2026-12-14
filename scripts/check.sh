#!/usr/bin/env bash
# Preflight check: is everything ready for the assistant to run? Prints ✔ / ! / ✘ with how
# to fix each problem, and exits with an error if anything is broken. Never prints secrets.
#
# Usage:  ./scripts/check.sh             check the project's skills folder
#         ./scripts/check.sh --deployed  check the copy OpenClaw runs (after deploy.sh)
set -uo pipefail
source "$(dirname "$0")/lib.sh"

DIR="$SKILLS_DIR"; WHERE="skills"
for arg in "$@"; do
  case "$arg" in
    --deployed) DIR="$OPENCLAW_SKILLS_DIR"; WHERE="the OpenClaw copy ($OPENCLAW_SKILLS_DIR)" ;;
    -h|--help) sed -n '2,7p' "$0"; exit 0 ;;
    *) die "Unknown option: $arg (try --help)" ;;
  esac
done

PROBLEMS=0
problem() { bad "$1"; PROBLEMS=$((PROBLEMS + 1)); }

printf '%sChecking %s%s\n' "$BOLD" "$WHERE" "$RESET"
[ -d "$DIR" ] || { problem "$DIR doesn't exist. Run ./scripts/deploy.sh first."; exit 1; }

step "Tools"
if command -v node >/dev/null && version_at_least "$(node_version)" "$MIN_NODE"; then
  ok "Node $(node_version)"
else
  problem "Node $MIN_NODE or newer is needed (found: $(node_version)). Install it from https://nodejs.org"
fi
if command -v "$PYTHON" >/dev/null; then ok "$("$PYTHON" --version 2>&1)"; else problem "$PYTHON isn't installed."; fi

step "Settings (skills/.env)"
ENV_FILE="$DIR/.env"
if [ ! -f "$ENV_FILE" ]; then
  if [ "$DIR" = "$SKILLS_DIR" ]; then
    problem "skills/.env is missing. Copy skills/.env.example to skills/.env and fill it in."
  else
    problem "The OpenClaw copy has no .env. Run ./scripts/deploy.sh (it copies skills/.env)."
  fi
else
  missing=""
  for key in $REQUIRED_SETTINGS; do has_setting "$key" "$ENV_FILE" || missing="$missing $key"; done
  placeholders="$(still_example_values "$ENV_FILE")"
  if [ -n "$missing" ]; then problem "Missing or empty in .env:$missing"
  elif [ -n "$placeholders" ]; then problem "Still the example values from .env.example:$placeholders"
  else ok "Every required setting is filled in"; fi
  for key in $OPTIONAL_SETTINGS; do has_setting "$key" "$ENV_FILE" || warn "$key isn't set (optional; see skills/.env.example)"; done
fi
for s in $SKILLS; do
  [ -f "$DIR/$s/.env" ] && warn "$s/.env exists and overrides skills/.env for that skill. Remove it once skills/.env has everything."
done

step "Packages"
if [ -d "$DIR/node_modules/mysql2" ] && [ -d "$DIR/node_modules/nodemailer" ]; then
  ok "npm packages installed"
else
  problem "npm packages aren't installed. Run: (cd \"$DIR\" && npm install)"
fi
for s in $PYTHON_SKILLS; do
  if [ -x "$DIR/$s/venv/bin/python3" ]; then ok "$s venv"; else problem "$s has no venv. Run ./scripts/setup.sh (or deploy.sh for the OpenClaw copy)."; fi
done

step "Indexes"
if [ -f "$DIR/semantic-search/embeddings/listings.json" ]; then ok "Listing embeddings"; else problem "No listing embeddings. Run ./scripts/setup.sh (it runs semantic-search/scripts/build.py)."; fi
if [ -f "$DIR/rag-assistant/index/index.json" ]; then ok "RAG index"; else problem "No RAG index. Run ./scripts/setup.sh (it runs rag-assistant/scripts/build_index.py)."; fi

step "Database"
if [ -d "$DIR/node_modules/mysql2" ] && [ -f "$ENV_FILE" ]; then
  result="$(mysql_status "$DIR")"
  case "$result" in
    ok*)
      # shellcheck disable=SC2086  # splitting "ok <active> <sold>" into words on purpose
      set -- $result
      ok "MySQL is reachable: $2 rows in rets_property, $3 in california_sold" ;;
    *) if [ -f /.dockerenv ]; then problem "$(mysql_problem "$result") (In Docker: ./scripts/dc.sh logs mysql)"; else problem "$(mysql_problem "$result")"; fi ;;
  esac
else
  warn "Skipped (needs the npm packages and .env first)"
fi

step "Disk space"
free_kb="$(df -Pk "$HOME" | awk 'NR==2 {print $4}')"
free_gb=$((free_kb / 1024 / 1024))
if [ "$free_gb" -lt 2 ]; then
  problem "Only ${free_gb} GB free. The gateway crashes when the disk fills up; free some space."
elif [ "$free_gb" -lt 10 ]; then
  warn "${free_gb} GB free. Under 10 GB, a full disk can stop the gateway."
else
  ok "${free_gb} GB free"
fi

step "OpenClaw"
if nc -z 127.0.0.1 "$GATEWAY_PORT" >/dev/null 2>&1; then
  ok "Gateway is listening on port $GATEWAY_PORT"
else
  if [ -f /.dockerenv ]; then
    problem "The gateway isn't listening on port $GATEWAY_PORT. See its log: ./scripts/dc.sh logs gateway"
  else
    problem "The gateway isn't listening on port $GATEWAY_PORT. Start it: (cd $OPENCLAW_DIR && pnpm openclaw gateway start)"
  fi
fi
if [ "$DIR" = "$SKILLS_DIR" ]; then
  if [ -f "$OPENCLAW_SKILLS_DIR/orchestrator/SKILL.md" ]; then ok "Skills are deployed to OpenClaw"; else warn "Skills aren't deployed to OpenClaw yet. Run ./scripts/deploy.sh"; fi
fi

echo
if [ "$PROBLEMS" -eq 0 ]; then
  printf '%s✔ All good.%s\n' "$GREEN" "$RESET"
else
  printf '%s✘ %d problem(s) to fix (see above).%s\n' "$RED" "$PROBLEMS" "$RESET"
  exit 1
fi
