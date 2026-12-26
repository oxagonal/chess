#!/bin/sh
# Builds src/workers/maia.wasm from maia.c. Needed only after a change to maia.c: the result (21 KB) is committed.
# Any clang with the wasm32 target and wasm-ld will do (Debian and Ubuntu: apt install clang lld).
set -e
cd "$(dirname "$0")"
clang --target=wasm32 -O3 -ffast-math -msimd128 -mbulk-memory -nostdlib -ffreestanding -Wall -Wextra \
  -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=16384 \
  -o ../../src/workers/maia.wasm maia.c
ls -l ../../src/workers/maia.wasm
