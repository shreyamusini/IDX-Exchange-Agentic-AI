#!/usr/bin/env bash
# Runs every skill's tests and prints one summary. Shows the full output of any that fail.
# Tests that need MySQL are skipped without skills/.env; none call OpenAI or send email.
#
# Usage:  ./scripts/test-all.sh                 all skills
#         ./scripts/test-all.sh email-agent ... only the skills named
set -uo pipefail
source "$(dirname "$0")/lib.sh"

[ -d "$SKILLS_DIR/node_modules" ] || die "npm packages aren't installed. Run ./scripts/setup.sh first."
LIST="${*:-$SKILLS}"
LOG="$(mktemp -d)"
trap 'rm -rf "$LOG"' EXIT

# The live database tests run whenever skills/.env exists, so make sure MySQL is up first
if [ -f "$SKILLS_DIR/.env" ]; then
  db="$(mysql_status "$SKILLS_DIR")"
  case "$db" in
    ok*) ;;
    *) warn "$(mysql_problem "$db")"
       warn "The tests that use the database will fail until that's fixed." ;;
  esac
fi

FAILED=""
printf '%sRunning tests%s\n\n' "$BOLD" "$RESET"
for s in $LIST; do
  [ -f "$SKILLS_DIR/$s/package.json" ] || die "No skill named $s. Skills: $SKILLS"
  printf '  %-18s ' "$s"
  start=$(date +%s)
  if (cd "$SKILLS_DIR/$s" && npm test --silent) >"$LOG/$s.txt" 2>&1; then
    result="${GREEN}pass${RESET}"
  else
    result="${RED}FAIL${RESET}"; FAILED="$FAILED $s"
  fi
  # Totals from Node's runner ("ℹ pass 61" / "# pass 61") and Python's ("Ran 33 tests")
  passed=$(grep -Eh '^(ℹ|#) pass [0-9]+' "$LOG/$s.txt" | awk '{s+=$3} END {print s+0}')
  skipped=$(grep -Eh '^(ℹ|#) skipped [0-9]+' "$LOG/$s.txt" | awk '{s+=$3} END {print s+0}')
  py=$(grep -Eh '^Ran [0-9]+ tests?' "$LOG/$s.txt" | awk '{s+=$2} END {print s+0}')
  detail="$((passed + py)) passed"
  [ "$skipped" -gt 0 ] && detail="$detail, $skipped skipped"
  printf '%s  %s  (%ss)\n' "$result" "$detail" "$(( $(date +%s) - start ))"
done

if [ -n "$FAILED" ]; then
  for s in $FAILED; do
    printf '\n%s---- %s: what failed ----%s\n' "$BOLD" "$s" "$RESET"
    # Just the failing tests and their errors; the full output is long
    grep -E "^not ok|^[[:space:]]+error:|^(FAIL|ERROR):|AssertionError|^# Error|Traceback" "$LOG/$s.txt" | head -30
    echo "  Full output: (cd skills/$s && npm test)"
  done
  printf '\n%s✘ Failed:%s%s\n' "$RED" "$FAILED" "$RESET"
  exit 1
fi
printf '\n%s✔ All tests passed.%s Skipped tests need MySQL (skills/.env) or a venv.\n' "$GREEN" "$RESET"
