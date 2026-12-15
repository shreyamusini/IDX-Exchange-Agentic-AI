# Shared settings and helpers for the setup, check, test, and deploy scripts.
# Not run on its own: the other scripts load it with `source`.
# Works with the bash that ships with macOS (3.2).
# shellcheck disable=SC2034  # the variables here are used by the scripts that load this file

# ---- Settings you might change --------------------------------------------------------
# Where OpenClaw's coordinator agent loads its skills from (deploy.sh copies them here)
OPENCLAW_SKILLS_DIR="${OPENCLAW_SKILLS_DIR:-$HOME/.openclaw/workspace/coordinator/skills}"
# Where OpenClaw loads hooks from (deploy.sh copies the /new hook here)
OPENCLAW_HOOKS_DIR="${OPENCLAW_HOOKS_DIR:-$HOME/.openclaw/hooks}"
# Where OpenClaw itself is installed (for `pnpm openclaw ...`)
OPENCLAW_DIR="${OPENCLAW_DIR:-$HOME/openclaw}"
# The OpenClaw gateway's port
GATEWAY_PORT="${GATEWAY_PORT:-18789}"
# The Python used to create each skill's venv
PYTHON="${PYTHON:-python3}"
# The OpenClaw agent the skills belong to
AGENT="${AGENT:-coordinator}"
# How to run OpenClaw commands. Empty: `pnpm openclaw` in OPENCLAW_DIR.
# Inside Docker, docker-deploy.sh sets this to "node /app/openclaw.mjs".
OPENCLAW_CLI="${OPENCLAW_CLI:-}"
# ----------------------------------------------------------------------------------------

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKILLS_DIR="$ROOT/skills"

SKILLS="property_search mls-integration market-analytics semantic-search recommendations rag-assistant orchestrator email-agent"
PYTHON_SKILLS="semantic-search recommendations rag-assistant"

# Settings every skill needs in skills/.env, and optional ones
REQUIRED_SETTINGS="MYSQL_HOST MYSQL_USER MYSQL_PASSWORD MYSQL_DATABASE OPENAI_API_KEY EMAIL_USER EMAIL_PASSWORD"
OPTIONAL_SETTINGS="MY_EMAIL CHAT_MODEL"

MIN_NODE="22.6"   # first Node version that can run .ts files with --experimental-strip-types

if [ -t 1 ]; then
  BOLD=$'\033[1m'; RED=$'\033[31m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RESET=$'\033[0m'
else
  BOLD=""; RED=""; GREEN=""; YELLOW=""; RESET=""
fi

step() { printf '\n%s==> %s%s\n' "$BOLD" "$1" "$RESET"; }
ok()   { printf '  %s✔%s %s\n' "$GREEN" "$RESET" "$1"; }
warn() { printf '  %s!%s %s\n' "$YELLOW" "$RESET" "$1"; }
bad()  { printf '  %s✘%s %s\n' "$RED" "$RESET" "$1"; }
die()  { printf '\n%s✘ %s%s\n' "$RED" "$1" "$RESET" >&2; exit 1; }

# docker compose with the IDX assistant's compose file and settings
# (database login from skills/.env, Docker settings from docker/.env)
dc() {
  local args=(-f "$ROOT/docker/compose.yml" --env-file "$SKILLS_DIR/.env")
  [ -f "$ROOT/docker/.env" ] && args+=(--env-file "$ROOT/docker/.env")
  docker compose "${args[@]}" "$@"
}

# Runs an OpenClaw command (see OPENCLAW_CLI above), without its output
openclaw_cli() {
  if [ -n "$OPENCLAW_CLI" ]; then
    # shellcheck disable=SC2086  # OPENCLAW_CLI is a command with arguments
    $OPENCLAW_CLI "$@" >/dev/null
  else
    (cd "$OPENCLAW_DIR" && pnpm --silent openclaw "$@" >/dev/null)
  fi
}

# True if version $1 is at least $2 (both like "22.6" or "24.21.0")
version_at_least() {
  local a1 a2 b1 b2
  a1="${1%%.*}"; a2="${1#*.}"; a2="${a2%%.*}"
  b1="${2%%.*}"; b2="${2#*.}"; b2="${b2%%.*}"
  [ "$a1" -gt "$b1" ] || { [ "$a1" -eq "$b1" ] && [ "$a2" -ge "$b2" ]; }
}

node_version() { node -p 'process.versions.node' 2>/dev/null || echo "0.0.0"; }

# True if a setting has a value in an .env file (looks at the name only, never prints the value)
has_setting() { grep -Eq "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=[[:space:]]*[^[:space:]#]" "$2" 2>/dev/null; }

# Settings whose example value is a placeholder that must be replaced
PLACEHOLDER_SETTINGS="MYSQL_PASSWORD OPENAI_API_KEY EMAIL_USER EMAIL_PASSWORD"

# The value of a setting in an .env file (used only to compare, never printed)
setting_value() { grep -E "^[[:space:]]*(export[[:space:]]+)?$1[[:space:]]*=" "$2" 2>/dev/null | tail -1 | sed -E 's/^[^=]*=[[:space:]]*//; s/[[:space:]]+$//; s/^["'"'"']//; s/["'"'"']$//'; }

# Placeholder settings in an .env file that still have skills/.env.example's value
still_example_values() {
  local key left=""
  for key in $PLACEHOLDER_SETTINGS; do
    if [ -n "$(setting_value "$key" "$1")" ] && [ "$(setting_value "$key" "$1")" = "$(setting_value "$key" "$SKILLS_DIR/.env.example")" ]; then
      left="$left $key"
    fi
  done
  echo "$left"
}

# Checks MySQL with the skills' own connection code (db.ts) and skills/.env.
# Prints "ok <rets_property rows> <california_sold rows>" or "error <code>". Never prints secrets.
mysql_status() {
  # shellcheck disable=SC2016  # the ${...} below is JavaScript, not bash
  (cd "$1" && node --experimental-strip-types --no-warnings --input-type=module -e '
    const db = await import("./mls-integration/scripts/db.ts");
    try {
      const [r] = await db.query("SELECT (SELECT COUNT(*) FROM rets_property) AS active, (SELECT COUNT(*) FROM california_sold) AS sold");
      console.log(`ok ${r.active} ${r.sold}`);
    } catch (e) {
      console.log(`error ${e.code ?? e.message}`);
    } finally {
      await db.closePool();
    }' 2>&1 | tail -1)
}

# Turns mysql_status's error into what to do about it
mysql_problem() {
  case "$1" in
    *ECONNREFUSED*|*ENOTFOUND*) echo "MySQL isn't running. Start it (Mac: brew services start mysql; Linux: sudo systemctl start mysql)." ;;
    *ER_ACCESS_DENIED*) echo "MySQL rejected the login. Check MYSQL_USER and MYSQL_PASSWORD in skills/.env." ;;
    *ER_BAD_DB*) echo "The database in MYSQL_DATABASE doesn't exist." ;;
    *ER_NO_SUCH_TABLE*) echo "rets_property or california_sold is missing. Import the MLS data." ;;
    *Missing\ database\ settings*) echo "skills/.env is missing database settings (MYSQL_*)." ;;
    *) echo "Couldn't query MySQL: ${1#error }" ;;
  esac
}

# Creates a skill's Python venv if it's missing, then installs its requirements.txt.
# A venv only works in the folder it was created in, so each copy gets its own.
make_venv() {
  local dir="$1" name
  name="$(basename "$dir")"
  if [ ! -x "$dir/venv/bin/python3" ]; then
    "$PYTHON" -m venv "$dir/venv" || die "Couldn't create a Python venv for $name. Is $PYTHON installed?"
    ok "$name: created venv"
  fi
  "$dir/venv/bin/python3" -m pip install --quiet --disable-pip-version-check -r "$dir/requirements.txt" \
    || die "Couldn't install $name's Python packages (see the pip error above)."
  ok "$name: Python packages installed"
}
