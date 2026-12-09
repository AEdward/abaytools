#!/usr/bin/env bash
# Builds whisper.cpp (MIT) for Linux x64 from the source pinned in scripts/binaries.json and puts
# the program in src-tauri/binaries/whisper/whisper (no official Linux binary exists).
# Needs: cmake, a C++ compiler. CPU build for any x86-64 (no -march=native), static libraries.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
entry=$(node -e 'const m=require(process.argv[1]);const a=m.archives.find(x=>x.id.startsWith("whisper.cpp")&&x.triple==="x86_64-unknown-linux-gnu");console.log(a.url+" "+a.sha256)' "$root/scripts/binaries.json")
url=${entry% *}; sha=${entry#* }
out="$root/src-tauri/binaries/whisper"
stamp="$root/src-tauri/binaries/.whisper-linux.sha256"
if [ -x "$out/whisper" ] && [ "$(cat "$stamp" 2>/dev/null)" = "$sha" ]; then echo "whisper: up to date"; exit 0; fi
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
mirror="${ABAY_ENGINE_MIRROR-https://downloads.abaytools.com/engines}/$sha-$(basename "$url")"
curl -fsSL -o "$work/src.tar.gz" "$mirror" 2>/dev/null && echo "$sha  $work/src.tar.gz" | sha256sum -c - || curl -fsSL --retry 3 -o "$work/src.tar.gz" "$url"
echo "$sha  $work/src.tar.gz" | sha256sum -c -
tar -xzf "$work/src.tar.gz" -C "$work"
src=$(find "$work" -maxdepth 1 -type d -name 'whisper.cpp-*')
cmake -S "$src" -B "$work/build" -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DGGML_NATIVE=OFF \
  -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_SDL2=OFF -DWHISPER_CURL=OFF
cmake --build "$work/build" --config Release -j "$(nproc)" --target whisper-cli
rm -rf "$out"; mkdir -p "$out"
cp "$work/build/bin/whisper-cli" "$out/whisper"
chmod 755 "$out/whisper"
echo "$sha" > "$stamp"
echo "whisper -> $out/whisper"
