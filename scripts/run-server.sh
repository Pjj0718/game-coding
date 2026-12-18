#!/usr/bin/env bash
set -euo pipefail
cd -P -- "$(dirname -- "$0")/.."
base=/srv/game-coding
export GAME_TAG="${GAME_TAG:-${PWD##*/}}"
image="game-coding:$GAME_TAG"
cert="$base/letsencrypt/live/game-coding"
profile="$base/playwright-1.57.0-seccomp.json"
profile_sha=cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849

fail() { printf '%s\n' "$*" >&2; exit 1; }
compose() { docker compose -p game-coding -f deploy/compose.yaml "$@"; }
check_profile() { printf '%s  %s\n' "$profile_sha" "$1" | sha256sum -c -; }
prepare_profile() {
  if [[ ! -f "$profile" ]]; then
    local tmp
    tmp=$(mktemp "$base/.seccomp-XXXXXX")
    curl --proto '=https' --fail --silent --show-error --max-time 60 --retry 2 \
      https://raw.githubusercontent.com/microsoft/playwright/v1.57.0/utils/docker/seccomp_profile.json \
      -o "$tmp"
    check_profile "$tmp"
    mv -T "$tmp" "$profile"
  fi
  check_profile "$profile"
}

case "${1:-}" in
  check|cert|up|renew|test-renew|stop|status|logs) ;;
  *) fail '用法：bash scripts/run-server.sh check | cert 公网IPv4 | up | test-renew | renew | stop | status | logs' ;;
esac
command -v docker >/dev/null || fail '缺少 Docker，请先查看 docs/部署方案.md'
docker compose version >/dev/null || fail '需要 Docker Compose 插件'
[[ -r "$base/app.env" && -d "$base/data" ]] || fail "请先准备 $base/app.env 和 $base/data"

case "$1" in
  check)
    uname -rm
    prepare_profile
    docker version --format 'Docker Engine {{.Server.Version}}'
    compose config --quiet
    docker run --rm --network none node:24-bookworm-slim node --version
    compose run --rm --no-deps -T certbot --version
    docker run --rm --network none nginx:stable nginx -v
    compose build app
    docker run --rm -i --network none "$image" node --import tsx --input-type=module < deploy/check-image.mjs
    # Test without the production volume, network, or API credentials.
    docker run --rm --init --network none --cap-drop ALL --cap-add SYS_CHROOT -e FORMA_CONTINUOUS=1 \
      --security-opt no-new-privileges --security-opt "seccomp=$profile" \
      --mount "type=bind,src=$PWD/tests,target=/app/tests,readonly" \
      "$image" node --import tsx --test tests/preflight.test.ts
    ;;
  cert)
    [[ ${2:-} =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail '需要服务器的公网 IPv4 地址'
    [[ ! -e "$cert/fullchain.pem" ]] || fail '已有证书，请使用 renew'
    [[ -d "$base/acme" && -d "$base/letsencrypt" ]] || fail '请先准备证书和验证目录'
    # Serve the same challenge directory during bootstrap and later renewals.
    helper=$(docker run --rm -d -p 80:80 -v "$base/acme:/usr/share/nginx/html:ro,z" nginx:stable)
    trap 'docker stop "$helper" >/dev/null' EXIT
    compose run --rm --no-deps certbot certonly --cert-name game-coding \
      --preferred-profile shortlived --webroot -w /var/www/acme --ip-address "$2"
    ;;
  up)
    check_profile "$profile"
    [[ -s "$cert/fullchain.pem" && -s "$cert/privkey.pem" ]] || fail '缺少 HTTPS 证书，请先运行 cert'
    docker image inspect "$image" >/dev/null || fail "请先运行 check 构建 $image"
    compose run --rm -T --no-deps proxy nginx -t
    compose up -d --no-build --wait --wait-timeout 120 app proxy
    compose ps
    ;;
  test-renew)
    compose run --rm -T --no-deps certbot renew --cert-name game-coding --dry-run --no-random-sleep-on-renew
    ;;
  renew)
    compose run --rm -T --no-deps certbot renew --quiet --cert-name game-coding
    compose exec -T proxy nginx -t
    compose exec -T proxy nginx -s reload
    ;;
  stop) compose stop proxy app ;;
  status) compose ps -a ;;
  logs) compose logs --tail 80 app proxy ;;
esac
