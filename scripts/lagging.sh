#!/usr/bin/env bash
# Проекты на этом пакете — по `package.json` чекаутов, а не по списку: новый проект в списке забыли бы.
#   scripts/lagging.sh <каталог с чекаутами>          кто отстал от последнего тега
#   scripts/lagging.sh <каталог с чекаутами> --dirs   каталоги всех проектов, для consumers.ts
# Версия берётся из основной ветки на GitHub, у чекаута без origin — из HEAD. Не узнали версию — код 1, а не «отстал».
set -euo pipefail
root=${1:?каталог с чекаутами}
mode=${2:-}

# Печатает «каталог версия» проекта на пакете; у остальных молчит.
project() {
  local dir=$1 origin main known spec
  # Чекаут бывает старым, а основная ветка — ещё не слитой: хватает любого из двух.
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

tag=$(git ls-remote --tags --refs --sort=-v:refname https://github.com/mttzzz/nuxt-stack 'v*' | sed -n '1s#.*/##p')
[ -n "$tag" ]
found=$(printf '%s\n' "$root"/*/package.json | xargs -P 8 -I{} bash -euo pipefail -c 'dir=$(dirname "$1"); [ ! -d "$dir/.git" ] || project "$dir"' _ {} | sort)
[ -n "$found" ]

if [ "$mode" = --dirs ]; then
  cut -d' ' -f1 <<<"$found"
else
  behind=$(awk -v tag="$tag" '$2 != tag { n = split($1, path, "/"); printf " %s(%s)", path[n], $2 }' <<<"$found")
  echo "$tag:${behind:- на ней все}"
fi
