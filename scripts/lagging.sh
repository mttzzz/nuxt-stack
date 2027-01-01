#!/usr/bin/env bash
# Projects on this package are found by the checkouts' `package.json`, not by a list: a new project
# would be forgotten in a list.
#   scripts/lagging.sh <directory with checkouts>          who is behind the latest tag
#   scripts/lagging.sh <directory with checkouts> --overdue   who has been behind for more than a day
#   scripts/lagging.sh <directory with checkouts> --dirs   directories of all projects, for consumers.ts
# The version is read from the main branch on GitHub, for a checkout without origin from HEAD.
# A closed project gets no versions and is left out: `git -C <checkout> config nuxt-stack.closed true`.
# If the version could not be determined, it is exit code 1, not "behind".
set -euo pipefail
root=${1:?каталог с чекаутами}
mode=${2:-}

# Prints "directory version" for a project on the package; silent for the others.
project() {
  local dir=$1 origin main known spec
  [ "$(git -C "$dir" config --bool nuxt-stack.closed || true)" != true ] || return 0
  # The checkout may be old, and the main branch may not have it merged yet: either of the two is enough.
  known=$(cat "$dir/package.json"; git -C "$dir" show origin/HEAD:package.json 2>/dev/null || true)
  [[ $known == *'"@mttzzz/nuxt-stack":'* ]] || return 0
  if origin=$(git -C "$dir" remote get-url origin 2>/dev/null); then
    main=$(gh api "repos/$(sed -E 's#^.*github\.com[:/]##; s#\.git$##' <<<"$origin")/contents/package.json" -H 'Accept: application/vnd.github.raw')
  else
    main=$(git -C "$dir" show HEAD:package.json)
  fi
  spec=$(jq -r '(.dependencies + .devDependencies)["@mttzzz/nuxt-stack"] // empty' <<<"$main")
  [ -z "$spec" ] || echo "$dir ${spec##*#}"
}
export -f project

tags=$(git ls-remote --tags --sort=-v:refname https://github.com/mttzzz/nuxt-stack 'v*')
tag=$(grep -v '\^{}$' <<<"$tags" | sed -n '1s#.*/##p')
[ -n "$tag" ]
# A project may roll out on the commit before the tag stands on it: that is the same version.
commit=$(grep -F "refs/tags/$tag^{}" <<<"$tags" | cut -f1)
[ -n "$commit" ]
found=$(printf '%s\n' "$root"/*/package.json | xargs -P 8 -I{} bash -euo pipefail -c 'dir=$(dirname "$1"); [ ! -d "$dir/.git" ] || project "$dir"' _ {} | sort)
[ -n "$found" ]

if [ "$mode" = --dirs ]; then
  cut -d' ' -f1 <<<"$found"
elif [ "$mode" = --overdue ]; then
  # Behind since the first release after the one it has: with a release every day the age of the latest would say nothing.
  own=$(dirname "${BASH_SOURCE[0]}")
  git -C "$own" fetch -q --tags origin
  behind=
  while read -r dir spec; do
    next=$(git -C "$own" for-each-ref --contains "$spec" --sort=creatordate --format='%(refname:short) %(creatordate:unix) %(*objectname)' 'refs/tags/v*' |
      awk -v spec="$spec" '$1 != spec && !(length(spec) >= 7 && index($3, spec) == 1)' | head -1)
    [ -z "$next" ] && continue
    read -r _ since _ <<<"$next"
    (($(date +%s) - since < 86400)) || behind+=" ${dir##*/}($spec)"
  done <<<"$found"
  echo "больше суток без новой версии:${behind:- никто}"
else
  behind=$(awk -v tag="$tag" -v commit="$commit" '$2 != tag && !(length($2) >= 7 && index(commit, $2) == 1) { n = split($1, path, "/"); printf " %s(%s)", path[n], $2 }' <<<"$found")
  echo "$tag:${behind:- на ней все}"
fi
