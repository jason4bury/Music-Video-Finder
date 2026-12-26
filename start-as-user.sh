#!/bin/sh
# Starts Music Video Finder as the ordinary user "node" (uid 1000) instead of root.
#
# The container starts as root only to make the data folder (DATA_DIR) belong to that user, as
# versions before 1.09 ran as root and the files they wrote belong to root. Only the data folder
# is changed: your songs are only read, and the music video folder is never handed over, only
# written into (downloads). Then it drops to the user and starts the app.
#
# PUID and PGID (in .env) run it as a different user and group instead, such as your NAS user.
# Without them, if "node" can't write to the music video folder, the app runs as the user that
# owns that folder. If the user still can't write to the data folder or the music video folder,
# or can't read the songs, the app runs as root as it did before, and the log says why.
set -e

# Started as a user already (docker run --user, or user: in docker-compose.yml): just start.
if [ "$(id -u)" != "0" ]; then exec "$@"; fi

uid="${PUID:-1000}"
gid="${PGID:-1000}"
data="${DATA_DIR:-/data}"
music="${MUSIC_PATH:-/music}"
videos="${VIDEO_PATH:-/videos}"

as_user() { setpriv --reuid="$uid" --regid="$gid" --clear-groups "$@"; }
why_root() { echo "Running as root: user $uid $1. Set PUID and PGID to a user that can, to run as a normal user." >&2; }
can_write() { as_user sh -c ': > "$1/.write-test" && rm -f "$1/.write-test"' sh "$1" 2>/dev/null; }

# No PUID given and "node" can't save downloads: use the owner of the music video folder instead.
if [ -z "$PUID" ] && [ -d "$videos" ] && ! can_write "$videos"; then
  owner="$(stat -c %u "$videos")"
  if [ "$owner" != "0" ]; then
    uid="$owner"
    gid="$(stat -c %g "$videos")"
    echo "Running as user $uid, the owner of $videos, so downloads can be saved there." >&2
  fi
fi

mkdir -p "$data"
find "$data" \( ! -user "$uid" -o ! -group "$gid" \) -exec chown -h "$uid:$gid" {} + 2>/dev/null || true

if ! can_write "$data"; then
  why_root "can't write to $data"
  exec "$@"
fi
if [ -d "$videos" ] && ! can_write "$videos"; then
  why_root "can't save downloads in $videos"
  exec "$@"
fi
if [ -d "$music" ] && ! as_user test -r "$music" -a -x "$music"; then
  why_root "can't read $music"
  exec "$@"
fi

if [ "$uid" = "1000" ]; then HOME=/home/node; else HOME=/tmp; fi
export HOME
exec setpriv --reuid="$uid" --regid="$gid" --clear-groups "$@"
