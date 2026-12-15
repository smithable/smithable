#!/usr/bin/env bash
# Copy an existing pnpm installation into a fresh Linux worktree.
set -euo pipefail

fail() { echo "prepare-worktree-deps: $*" >&2; exit 1; }
[[ $# = 1 ]] || fail 'usage: scripts/prepare-worktree-deps.sh /path/to/prepared/checkout'
source_root=$(cd -- "$1" && pwd -P) || fail 'cannot read the source checkout'
target_root=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
[[ "$source_root" != "$target_root" ]] || fail 'choose a different checkout'
cmp -s "$source_root/pnpm-lock.yaml" "$target_root/pnpm-lock.yaml" || fail 'the lockfiles differ'
[[ -d "$source_root/node_modules/.pnpm" ]] || fail 'the source needs an existing pnpm installation'

modules=(node_modules)
packages=(.)
for path in "$target_root"/{apps,packages}/*/package.json; do
  [[ -f "$path" ]] || continue
  path=${path%/package.json}
  package=${path#"$target_root/"}
  packages+=("$package")
  relative=$package/node_modules
  [[ ! -e "$target_root/$relative" && ! -L "$target_root/$relative" ]] || fail "$relative already exists in the worktree"
  if [[ -d "$source_root/$relative" ]]; then modules+=("$relative"); fi
done
[[ ! -e "$target_root/node_modules" && ! -L "$target_root/node_modules" ]] || fail 'node_modules already exists in the worktree'

staged=$(mktemp -d "$target_root/.worktree-deps.XXXXXX")
installed=()
cleanup() {
  local status=$?
  if (( status != 0 )); then
    for path in "${installed[@]}"; do rm -rf -- "$target_root/$path"; done
  fi
  rm -rf -- "$staged"
}
trap cleanup EXIT
(
  cd -- "$source_root"
  # pnpm's relative package links still resolve after the copy. A linked checkout is not a source.
  for path in "${modules[@]}"; do
    [[ ! -L "$path" ]] || fail "$path is linked in the source checkout"
  done
  linked=$(find "${modules[@]}" -type l -lname '/*' -print -quit)
  [[ -z "$linked" ]] || fail "$linked points outside the copied layout"
  tar --exclude=.pnpm-store --exclude=.pnpm-task-run-state-v1 --exclude=.cache \
    --exclude=.vite --exclude=.vite-temp -cf - "${modules[@]}"
) | tar -xf - -C "$staged"

for path in "${modules[@]}"; do
  mv -T -- "$staged/$path" "$target_root/$path"
  installed+=("$path")
done

node --input-type=module - "$source_root" "$target_root" "${packages[@]}" <<'NODE'
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [source, target, ...packages] = process.argv.slice(2);
const stat = (path) => statSync(path, { throwIfNoEntry: false });

function fail(message) {
  console.error(`prepare-worktree-deps: ${message}`);
  process.exit(1);
}

for (const path of packages) {
  const manifest = JSON.parse(readFileSync(join(target, path, "package.json"), "utf8"));
  const dependencies = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  };
  const required = Object.keys(dependencies).filter(
    (name) => !Object.hasOwn(manifest.optionalDependencies ?? {}, name) &&
      !manifest.peerDependenciesMeta?.[name]?.optional,
  );
  if (!required.length) continue;

  const label = `${manifest.name ?? path} (${path})`;
  if (!stat(join(source, path, "package.json"))?.isFile()) {
    fail(`${label} is missing from the source checkout. Prepare from a checkout at current main.`);
  }
  const modules = join(target, path, "node_modules");
  if (!stat(modules)?.isDirectory()) fail(`${label} is missing node_modules`);
  // Follow pnpm's links to package manifests. Workspace entry points may still need a build.
  for (const name of required) {
    if (!stat(join(modules, name, "package.json"))?.isFile()) {
      fail(`${label} cannot resolve ${name} from its node_modules`);
    }
  }
}
NODE

echo 'Worktree dependencies are ready. See docs/development.md for the pnpm commands.'
