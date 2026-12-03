#!/usr/bin/env bash
set -euo pipefail

dest="data/replays"
mkdir -p "$dest"

# replays descargados que estén sueltos en la raíz del repo
# bucle con read: el bash 3.2 de macOS no trae mapfile
files=()
while IFS= read -r f; do
  files+=("$f")
done < <(find . -maxdepth 1 -name 'Gen9*VGC*.html' | sort)

if [ ${#files[@]} -eq 0 ]; then
  echo "No hay replays Gen9*VGC*.html en la raíz. Nada que mover."
  exit 0
fi

# continúa la numeración si ya hay replays en el destino
i=$(( $(find "$dest" -maxdepth 1 -name 'replay-*.html' 2>/dev/null | wc -l) + 1 ))

for f in "${files[@]}"; do
  new="$dest/replay-$(printf '%02d' "$i").html"
  mv -n "$f" "$new"
  echo "  ${f#./} -> $new"
  i=$((i+1))
done

echo "Listo. Replays en $dest/"
