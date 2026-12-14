#!/usr/bin/env bash
# One-time setup on a new machine (safe to run again):
#   1. checks Node and Python
#   2. creates skills/.env from skills/.env.example if there isn't one
#   3. installs every skill's npm packages (one npm install, thanks to workspaces)
#   4. creates the Python venvs for semantic-search, recommendations, and rag-assistant
#   5. builds the listing embeddings and the RAG index if they don't exist yet
#
# Usage:  ./scripts/setup.sh                    normal setup
#         ./scripts/setup.sh --rebuild-indexes  also refresh both indexes (uses the OpenAI API)
#         ./scripts/setup.sh --skip-indexes     don't build the indexes
set -euo pipefail
source "$(dirname "$0")/lib.sh"

REBUILD=0; SKIP_INDEXES=0
for arg in "$@"; do
  case "$arg" in
    --rebuild-indexes) REBUILD=1 ;;
    --skip-indexes) SKIP_INDEXES=1 ;;
    -h|--help) sed -n '2,13p' "$0"; exit 0 ;;
    *) die "Unknown option: $arg (try --help)" ;;
  esac
done

step "Checking tools"
command -v node >/dev/null || die "Node.js isn't installed. Install Node $MIN_NODE or newer from https://nodejs.org"
version_at_least "$(node_version)" "$MIN_NODE" || die "Node $(node_version) is too old. Install Node $MIN_NODE or newer."
ok "Node $(node_version)"
command -v npm >/dev/null || die "npm isn't installed (it comes with Node.js)."
ok "npm $(npm -v)"
command -v "$PYTHON" >/dev/null || die "$PYTHON isn't installed. Install Python 3, or run with PYTHON=/path/to/python3."
ok "$("$PYTHON" --version 2>&1)"

step "Settings file"
if [ ! -f "$SKILLS_DIR/.env" ]; then
  cp "$SKILLS_DIR/.env.example" "$SKILLS_DIR/.env"
  warn "Created skills/.env from skills/.env.example."
  die "Fill in your real values in skills/.env, then run ./scripts/setup.sh again."
fi
missing=""
for key in $REQUIRED_SETTINGS; do has_setting "$key" "$SKILLS_DIR/.env" || missing="$missing $key"; done
[ -z "$missing" ] || die "skills/.env is missing:$missing. Fill them in (see skills/.env.example), then run this again."
placeholders="$(still_example_values "$SKILLS_DIR/.env")"
[ -z "$placeholders" ] || die "skills/.env still has the example values for:$placeholders. Replace them with your real ones, then run this again."
ok "skills/.env has every required setting"

step "Installing npm packages (all skills)"
(cd "$SKILLS_DIR" && npm install --no-audit --no-fund)
ok "npm packages installed in skills/node_modules"

step "Python venvs"
for s in $PYTHON_SKILLS; do make_venv "$SKILLS_DIR/$s"; done

step "Indexes"
if [ "$SKIP_INDEXES" = 1 ]; then
  warn "Skipped (--skip-indexes)"
else
  if [ "$REBUILD" = 1 ] || [ ! -f "$SKILLS_DIR/semantic-search/embeddings/listings.json" ]; then
    echo "  Embedding active listings (needs MySQL and the OpenAI API; later runs only embed changed listings)..."
    (cd "$SKILLS_DIR/semantic-search" && venv/bin/python3 scripts/build.py) || die "semantic-search/scripts/build.py failed (see above). Is MySQL running?"
    ok "Listing embeddings built"
  else
    ok "Listing embeddings already built (use --rebuild-indexes to refresh)"
  fi
  if [ "$REBUILD" = 1 ] || [ ! -f "$SKILLS_DIR/rag-assistant/index/index.json" ]; then
    echo "  Indexing the documents in rag-assistant/docs (uses the OpenAI API)..."
    (cd "$SKILLS_DIR/rag-assistant" && venv/bin/python3 scripts/build_index.py) || die "rag-assistant/scripts/build_index.py failed (see above)."
    ok "RAG index built"
  else
    ok "RAG index already built (use --rebuild-indexes to refresh)"
  fi
fi

step "Done"
echo "  Next:"
echo "    ./scripts/check.sh      make sure everything is ready"
echo "    ./scripts/test-all.sh   run every skill's tests"
echo "    ./scripts/deploy.sh     install the skills into OpenClaw and restart the gateway"
