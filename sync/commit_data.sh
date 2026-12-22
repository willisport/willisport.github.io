#!/usr/bin/env bash
# Aufruf in den Workflows: bash sync/commit_data.sh "Betreff" datei [datei ...]
#
# Committet die genannten Dateien, soweit dieser Lauf sie veraendert hat, und schiebt sie nach main. Ist main inzwischen
# weiter, wird der neue Stand geholt und NUR diese Dateien kommen in unserer Fassung oben drauf: die frisch gerechneten
# gewinnen, alles andere bleibt, wie es auf main steht. Bewusst kein Rebase mit Zusammenfuehren - verschluesselte Dateien
# lassen sich nicht mischen.
set -euo pipefail
subject="$1"; shift
git config user.name "basis-sync-bot"
git config user.email "actions@users.noreply.github.com"

changed=()
for f in "$@"; do
  if [ -f "$f" ] && [ -n "$(git status --porcelain -- "$f")" ]; then changed+=("$f"); fi
done
if [ ${#changed[@]} -eq 0 ]; then echo "Nichts zu speichern."; exit 0; fi

for try in 1 2 3 4 5 6; do
  git add -- "${changed[@]}"
  if git diff --staged --quiet; then echo "Nichts zu speichern."; exit 0; fi
  git commit --quiet -m "$subject"
  if git push origin HEAD:main; then exit 0; fi
  echo "main ist inzwischen weiter, neuer Versuch ($try) ..."
  sleep "${COMMIT_RETRY_SLEEP:-$((try * 2))}"
  git fetch --quiet origin main
  git reset --quiet FETCH_HEAD          # nur HEAD und Index: unsere Dateien liegen unveraendert im Arbeitsordner
done
echo "Konnte nach mehreren Versuchen nicht speichern." >&2
exit 1
