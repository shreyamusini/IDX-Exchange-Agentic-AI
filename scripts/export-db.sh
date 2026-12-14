#!/usr/bin/env bash
# Exports the two MLS tables from the MySQL on this computer into
# docker/mysql-init/idx_exchange.sql.gz, which the Docker MySQL container loads the
# first time it starts. Uses the login in skills/.env (the password is passed through
# the environment, never on the command line). The dump is MLS data: it's gitignored,
# and it should only be copied to machines your mentor has approved.
#
# Usage:  ./scripts/export-db.sh
set -euo pipefail
source "$(dirname "$0")/lib.sh"

[ -f "$SKILLS_DIR/.env" ] || die "skills/.env is missing."
command -v mysqldump >/dev/null || die "mysqldump isn't installed. It comes with MySQL (e.g. brew install mysql-client)."

host="$(setting_value MYSQL_HOST "$SKILLS_DIR/.env")"
user="$(setting_value MYSQL_USER "$SKILLS_DIR/.env")"
db="$(setting_value MYSQL_DATABASE "$SKILLS_DIR/.env")"
[ -n "$user" ] && [ -n "$db" ] || die "skills/.env needs MYSQL_USER and MYSQL_DATABASE."
OUT="$ROOT/docker/mysql-init/idx_exchange.sql.gz"
mkdir -p "$(dirname "$OUT")"

step "Exporting rets_property and california_sold from $db"
MYSQL_PWD="$(setting_value MYSQL_PASSWORD "$SKILLS_DIR/.env")" \
  mysqldump --host="${host:-localhost}" --user="$user" \
    --single-transaction --no-tablespaces --set-gtid-purged=OFF --skip-lock-tables \
    "$db" rets_property california_sold \
  | gzip > "$OUT.tmp" || { rm -f "$OUT.tmp"; die "mysqldump failed (see above). Is MySQL running?"; }
mv "$OUT.tmp" "$OUT"
ok "Saved $(du -h "$OUT" | cut -f1) to docker/mysql-init/idx_exchange.sql.gz"
echo "  The Docker MySQL loads it the first time it starts with an empty database."
echo "  To load a newer export later: ./scripts/dc.sh down -v  (this deletes the Docker database), then deploy again."
