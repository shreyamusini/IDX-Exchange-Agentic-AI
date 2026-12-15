#!/usr/bin/env bash
# Installs the skills into OpenClaw and restarts the gateway. Run it after any code change.
#   1. runs every skill's tests (stops if any fail)
#   2. copies skills/ (code, indexes, and skills/.env) to OpenClaw's skills folder,
#      leaving out node_modules, venvs, and per-user data (sessions, drafts, saved searches)
#   3. installs npm packages and Python venvs in the copy
#   4. installs the hook that clears the skills' saved searches on /new
#   5. makes orchestrator the agent's only skill, sets the WhatsApp reply settings,
#      and restarts the gateway
#   6. runs check.sh on the copy
#
# Usage:  ./scripts/deploy.sh               normal deploy
#         ./scripts/deploy.sh --skip-tests  deploy without running the tests first
#         (--in-container is used by docker-deploy.sh: no tests, no restart from inside)
# The destination is OPENCLAW_SKILLS_DIR in scripts/lib.sh.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

SKIP_TESTS=0; IN_CONTAINER=0
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=1 ;;
    --in-container) IN_CONTAINER=1; SKIP_TESTS=1 ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) die "Unknown option: $arg (try --help)" ;;
  esac
done

[ -f "$SKILLS_DIR/.env" ] || die "skills/.env is missing. Run ./scripts/setup.sh first."
[ "$IN_CONTAINER" = 1 ] || [ -d "$SKILLS_DIR/node_modules" ] || die "npm packages aren't installed. Run ./scripts/setup.sh first."

if [ "$SKIP_TESTS" = 0 ]; then
  step "Running tests"
  "$ROOT/scripts/test-all.sh" || die "Tests failed, so nothing was deployed. Fix them, or run with --skip-tests."
fi

step "Copying skills to $OPENCLAW_SKILLS_DIR"
mkdir -p "$OPENCLAW_SKILLS_DIR"
# A skill's own .env overrides skills/.env, so an old one left in the copy would win over
# your current settings. Move any aside (outside the skills folder) instead of deleting them.
for s in $SKILLS; do
  if [ -f "$OPENCLAW_SKILLS_DIR/$s/.env" ]; then
    backup="$(dirname "$OPENCLAW_SKILLS_DIR")/old-skill-env-backup"
    mkdir -p "$backup"
    mv "$OPENCLAW_SKILLS_DIR/$s/.env" "$backup/$s.env"
    warn "Moved the old $s/.env out of the way, to $backup/$s.env"
  fi
done
rsync -a \
  --exclude node_modules --exclude venv --exclude __pycache__ --exclude .DS_Store \
  --exclude sessions --exclude drafts --exclude saved-searches \
  --exclude '/*/.env' --exclude '*.env.bak' \
  "$SKILLS_DIR/" "$OPENCLAW_SKILLS_DIR/"
ok "Copied code, indexes, and skills/.env"

# Since the switch to one shared skills/node_modules, each skill's own node_modules,
# package-lock.json, and tsconfig.json are no longer used. Point them out so they can be removed.
leftovers=""
for s in $SKILLS; do
  for f in node_modules package-lock.json tsconfig.json; do
    [ -e "$OPENCLAW_SKILLS_DIR/$s/$f" ] && leftovers="$leftovers $s/$f"
  done
done
# Old embeddings format (one big JSON file), replaced by listings.npy + listings.meta.json.
for f in "$SKILLS_DIR/semantic-search/embeddings/listings.json" "$OPENCLAW_SKILLS_DIR/semantic-search/embeddings/listings.json"; do
  [ -e "$f" ] && leftovers="$leftovers $f"
done
[ -z "$leftovers" ] || warn "No longer used (safe to move to the Trash):$leftovers"

step "Installing packages in the copy"
(cd "$OPENCLAW_SKILLS_DIR" && npm install --omit=dev --no-audit --no-fund --silent)
ok "npm packages installed"
for s in $PYTHON_SKILLS; do make_venv "$OPENCLAW_SKILLS_DIR/$s"; done

step "Installing the /new hook in $OPENCLAW_HOOKS_DIR"
# /new clears OpenClaw's chat, and this hook also clears the skills' own saved search for that user
HOOK=reset-skill-sessions
mkdir -p "$OPENCLAW_HOOKS_DIR/$HOOK"
rsync -a --delete "$SKILLS_DIR/orchestrator/hooks/$HOOK/" "$OPENCLAW_HOOKS_DIR/$HOOK/"
ok "Copied $HOOK"

step "OpenClaw settings"
if [ -n "$OPENCLAW_CLI" ] || { [ -d "$OPENCLAW_DIR" ] && command -v pnpm >/dev/null; }; then
  openclaw_cli config set "agents.entries.$AGENT.skills" '["orchestrator"]' && ok "orchestrator is the agent's only skill"
  openclaw_cli config set channels.whatsapp.streaming.chunkMode newline && ok "Long WhatsApp replies split at line breaks"
  openclaw_cli config set agents.defaults.typingMode instant && ok "Typing indicator starts right away"
  # In self-chat, OpenClaw stays offline so the phone keeps its notifications, and WhatsApp hides
  # "typing..." from offline devices. A reaction on the user's message shows the work instead.
  openclaw_cli config set messages.ackReaction "💬" &&
    openclaw_cli config set messages.ackReactionScope direct &&
    openclaw_cli config set messages.statusReactions.enabled true && ok "💬 reaction while a reply is being prepared"
  # Same as `openclaw hooks enable`, which only works while the gateway is stopped
  openclaw_cli config set "hooks.internal.entries.$HOOK.enabled" true && ok "/new also starts a new search in the skills"
  if [ "$IN_CONTAINER" = 1 ]; then
    ok "Gateway restart is done by docker-deploy.sh"
  else
    openclaw_cli gateway restart && ok "Gateway restarted"
  fi
else
  warn "OpenClaw isn't at $OPENCLAW_DIR (or pnpm is missing), so these weren't set. Run them in your OpenClaw folder:"
  echo "      pnpm openclaw config set agents.entries.coordinator.skills '[\"orchestrator\"]'"
  echo "      pnpm openclaw config set channels.whatsapp.streaming.chunkMode newline"
  echo "      pnpm openclaw config set agents.defaults.typingMode instant"
  echo "      pnpm openclaw config set messages.ackReaction 💬"
  echo "      pnpm openclaw config set messages.ackReactionScope direct"
  echo "      pnpm openclaw config set messages.statusReactions.enabled true"
  echo "      pnpm openclaw config set hooks.internal.entries.$HOOK.enabled true"
  echo "      pnpm openclaw gateway restart"
fi

if [ "$IN_CONTAINER" = 1 ]; then
  exit 0   # docker-deploy.sh restarts the gateway and runs the check
fi

step "Checking the deployed copy"
sleep 2   # give the gateway a moment to start listening
"$ROOT/scripts/check.sh" --deployed || die "Deployed, but the check found problems (see above)."

printf '\n%s✔ Deployed.%s Send /new on WhatsApp so the agent loads the updated skills.\n' "$GREEN" "$RESET"
