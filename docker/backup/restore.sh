#!/bin/sh
# The database steps of `scripts/restore.sh`, which runs each of them in a
# throwaway container of the `backup` service. Not to be run on its own.
set -u
umask 077

directory=/backups
# Without the name of the database `daymo`.
server=${DATABASE_URL%/*}
export PGCONNECT_TIMEOUT=10
export PGOPTIONS="-c client_min_messages=warning"

# query <database> [<psql option>...], with the statements on standard input.
query() {
  database=$1
  shift
  psql --no-psqlrc --quiet --tuples-only --no-align --no-password --set=ON_ERROR_STOP=1 \
    --dbname="$server/$database" "$@"
}

# As in backup.sh: only the error lines of pg_restore, shortened.
reason() {
  grep -E '^pg_restore: error:' /tmp/restore.err | head -n 2 | cut -c 1-200 | tr '\n' ' '
}
fail() {
  echo "$1" >&2
  exit 1
}

# A backup file by its plain name. Sets `file`.
find_backup() {
  case $1 in
    daymo-[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z.dump) ;;
    *) fail "Not the name of a backup." ;;
  esac
  file=$directory/$1
  [ -f "$file" ] && [ ! -L "$file" ] || fail "There is no file $1 in the backup directory."
}

case ${1:-} in
  list)
    found=false
    # In the order of their names, so the newest comes last.
    for file in "$directory"/daymo-[0-9]*T[0-9]*Z.dump; do
      [ -f "$file" ] && [ ! -L "$file" ] || continue
      found=true
      name=${file##*/}
      time=$(echo "$name" | sed 's/^daymo-\(....\)\(..\)\(..\)T\(..\)\(..\)\(..\)Z\.dump$/\1-\2-\3 \4:\5:\6 UTC/')
      size=$(stat -c %s "$file" | awk '{ if ($1 < 1000000) printf "%.0f kB", $1 / 1000; else printf "%.1f MB", $1 / 1000000 }')
      echo "$name   $time   $size"
    done
    "$found" || echo "There is no backup in the backup directory."
    ;;
  check)
    find_backup "$2"
    # Reads all of the file. Its list alone would not show that it is cut off.
    pg_restore --file=/dev/null "$file" 2>/tmp/restore.err ||
      fail "The file cannot be read completely. $(reason)"
    pg_restore --list "$file" >/tmp/restore.list 2>/tmp/restore.err ||
      fail "The file cannot be read. $(reason)"
    grep -q ' TABLE public users ' /tmp/restore.list &&
      grep -q ' TABLE drizzle __drizzle_migrations ' /tmp/restore.list ||
      fail "This is not a backup of Daymo."
    ;;
  state)
    # What the present database holds, and whether an earlier run left one.
    present=$(echo "select case
        when not exists (select from pg_tables
          where schemaname not in ('pg_catalog', 'information_schema')) then 'empty'
        when to_regclass('public.users') is not null then 'daymo'
        else 'other' end" | query daymo) || present=unreadable
    left=$(echo "select case
        when d.oid is null then 'none'
        when shobj_description(d.oid, 'pg_database') = 'saved' then 'saved'
        else 'unsaved' end
      from (select) one left join pg_database d on d.datname = 'daymo_replaced'" | query postgres) ||
      exit 1
    echo "$present $left"
    ;;
  load)
    find_backup "$2"
    # With the encoding and locale of the present database.
    query postgres <<'SQL' || exit 1
drop database if exists daymo_restore with (force);
select concat(
    format('create database daymo_restore template template0 encoding %L lc_collate %L lc_ctype %L',
      pg_encoding_to_char(encoding), datcollate, datctype),
    case datlocprovider
      when 'i' then format(' locale_provider icu icu_locale %L', datlocale)
      when 'b' then format(' locale_provider builtin builtin_locale %L', datlocale)
      else ' locale_provider libc' end,
    case when daticurules is not null then format(' icu_rules %L', daticurules) end)
  from pg_database where datname in ('daymo', 'postgres') order by datname limit 1
\gexec
SQL
    pg_restore --dbname="$server/daymo_restore" --no-password --single-transaction --exit-on-error \
      --no-owner --no-privileges "$file" 2>/tmp/restore.err ||
      fail "The backup could not be restored. $(reason)"
    ;;
  inspect)
    # The newest migration and the number of users of the restored database.
    echo "select coalesce(max(created_at), 0) || ' ' || (select count(*) from public.users)
      from drizzle.__drizzle_migrations" | query daymo_restore
    ;;
  revoke)
    # A backup must not bring back access that was taken away since. An old one
    # may not have all of these tables.
    query daymo_restore <<'SQL'
select 'delete from public.sessions' where to_regclass('public.sessions') is not null
\gexec
select 'delete from public.login_failures' where to_regclass('public.login_failures') is not null
\gexec
select 'update public.api_tokens set revoked_at = now() where revoked_at is null'
  where to_regclass('public.api_tokens') is not null
\gexec
SQL
    ;;
  analyze)
    echo analyze | query daymo_restore
    ;;
  exchange)
    # <mark>: `saved` if the present data is in a backup, or there is none, else
    # empty. A later run only drops a left-over database with that mark.
    query postgres --set=mark="$2" <<'SQL'
\o /dev/null
select pg_terminate_backend(pid, 5000) from pg_stat_activity
  where datname in ('daymo', 'daymo_restore', 'daymo_replaced') and pid <> pg_backend_pid();
drop database if exists daymo_replaced with (force);
begin;
alter database daymo rename to daymo_replaced;
alter database daymo_restore rename to daymo;
comment on database daymo_replaced is :'mark';
commit;
SQL
    ;;
  exchanged)
    # The exchange is one transaction, so this name is gone exactly after it.
    echo "select case when exists (select from pg_database where datname = 'daymo_restore')
      then 'no' else 'yes' end" | query postgres
    ;;
  discard)
    echo 'drop database if exists daymo_restore with (force)' | query postgres
    ;;
  drop-replaced)
    echo 'drop database if exists daymo_replaced with (force)' | query postgres
    ;;
  *)
    fail "Run scripts/restore.sh instead."
    ;;
esac
