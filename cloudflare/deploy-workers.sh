#!/usr/bin/env bash
#
# Publica os Workers da Cloudflare que este repositorio versiona.
#
# Por que isto existe: os Workers nao tem pipeline. O conteudo do site sobe
# sozinho pelo GitHub Pages a cada commit, mas `cloudflare/` nao - editar um
# Worker e esquecer o `wrangler deploy` deixa o que roda na borda diferente do
# que esta no repositorio, e nada avisa. Foi exatamente o risco registrado no
# INFRA.md.
#
# Por que compara hash em vez de publicar sempre: cada `wrangler deploy` cria
# uma versao nova mesmo quando o codigo e identico. Numa maquina que reinicia
# todo dia isso encheria a lista de versoes de entradas iguais, e ela deixaria
# de servir para achar a mudanca real. Publicando so quando o fonte muda, a
# garantia ("a borda reflete o repositorio") continua valendo e o historico
# continua legivel.
#
# Uso:
#   ./deploy-workers.sh           # publica so o que mudou
#   ./deploy-workers.sh --force   # publica tudo, ignorando o carimbo
#
# Segredos NAO sao publicados por aqui - eles vivem na Cloudflare, nao no
# repositorio. Cada um so precisa ser posto uma vez, e vale conferir depois de
# recriar um Worker:
#
#   npx wrangler secret put DISCORD_CLIENT_SECRET   # daeese-fun-oauth
#   npx wrangler secret put TUNNEL_SECRET           # daese-api-proxy
#   npx wrangler secret put LOOP_GUARD_TOKEN        # daeese-site-router
#   npx wrangler secret put DISCORD_CLIENT_SECRET   # daeese-roblox-verify (mesmo valor do fun-oauth)
#   npx wrangler secret put ROBLOX_CLIENT_SECRET    # daeese-roblox-verify
#   npx wrangler secret put SESSION_KEY             # daeese-roblox-verify
#   npx wrangler secret put BOT_API_SECRET          # daeese-roblox-verify (= robloxVerify.apiSecret do bot)
#   npx wrangler secret put FORUM_BOT_SECRET        # daeese-ginrose-forum (= forum.apiSecret do bot)
#   npx wrangler secret put GITHUB_WEBHOOK_SECRET   # daeese-ginrose-forum (= segredo dos webhooks dos repos)
#
# O daeese-ginrose-forum tambem precisa do banco D1 "ginrose-forum" (o id vai
# no wrangler.toml) e das migracoes: npx wrangler d1 migrations apply
# ginrose-forum --remote, de dentro da pasta dele, a cada migracao nova.
#
# Os do daeese-roblox-verify rodam de dentro de cloudflare/roblox-verify-worker.
# Sem eles o Worker sobe mesmo assim e responde "Verification is not set up yet":
# nada quebra, a verificacao so fica desligada.
#
# O LOOP_GUARD_TOKEN e obrigatorio: sem ele o site-router recusa o atalho de
# subrequisicao por completo (falha fechada). O valor e livre - qualquer string
# aleatoria longa serve; ele so precisa ser dificil de adivinhar de fora.
#
# Roda no boot pelo servico de usuario ccore-workers-deploy.service.

set -euo pipefail

# Versao fixa, nao "wrangler@4".
#
# O `npx --yes wrangler@4` resolvia para a minor mais nova a cada boot, e roda
# com o refresh token da conta Cloudflare em escopo: uma release comprometida
# se publicaria sozinha nesse contexto. Para atualizar, mude aqui de proposito.
WRANGLER_VERSION="${WRANGLER_VERSION:-4.125.0}"

cd "$(dirname "$0")"

WORKERS=(api-proxy-worker site-router-worker ginrose-forum-worker fun-oauth-worker roblox-verify-worker)
FORCE=0
if [[ "${1:-}" == "--force" ]]; then
  FORCE=1
fi

# O wrangler renova o access token sozinho pelo refresh token (escopo
# offline_access), entao nao ha login interativo aqui. Mas as credenciais moram
# em ~/.config/.wrangler: isto tem de rodar como o usuario dono delas, nunca
# como root.
if [[ ! -f "${HOME}/.config/.wrangler/config/default.toml" ]]; then
  echo "[deploy-workers] sem credencial do wrangler em ~/.config/.wrangler. Rode 'npx wrangler login'." >&2
  exit 1
fi

# Hash do que de fato vai para a borda: o codigo e a configuracao.
source_hash() {
  find src wrangler.toml -type f -print0 2>/dev/null \
    | sort -z \
    | xargs -0 sha256sum \
    | sha256sum \
    | cut -d' ' -f1
}

deployed=0
skipped=0
failed=0

for worker in "${WORKERS[@]}"; do
  if [[ ! -d "$worker" ]]; then
    echo "[deploy-workers] $worker: diretorio nao existe, pulando." >&2
    continue
  fi

  rc=0
  (
    cd "$worker"
    stamp=".wrangler/.deployed-hash"   # .wrangler/ e gitignored
    current="$(source_hash)"

    if [[ $FORCE -eq 0 && -f "$stamp" && "$(cat "$stamp")" == "$current" ]]; then
      echo "[deploy-workers] $worker: sem mudanca desde a ultima publicacao."
      exit 10
    fi

    # Tres tentativas: no boot a rede pode estar de pe sem DNS resolvendo
    # ainda, e um unico erro transitorio nao deve deixar a borda desatualizada
    # ate o proximo reinicio.
    for attempt in 1 2 3; do
      echo "[deploy-workers] $worker: publicando (tentativa $attempt)..."
      if npx --yes "wrangler@${WRANGLER_VERSION}" deploy; then
        mkdir -p .wrangler
        printf '%s' "$current" > "$stamp"
        echo "[deploy-workers] $worker: publicado."
        exit 0
      fi

      if [[ $attempt -lt 3 ]]; then
        sleep $((attempt * 10))
      fi
    done

    echo "[deploy-workers] $worker: FALHOU apos 3 tentativas." >&2
    exit 1
  ) || rc=$?

  case ${rc:-0} in
    0)  deployed=$((deployed + 1)) ;;
    10) skipped=$((skipped + 1)) ;;
    *)  failed=$((failed + 1)) ;;
  esac
done

echo "[deploy-workers] resumo: $deployed publicado(s), $skipped sem mudanca, $failed falha(s)."
[[ $failed -eq 0 ]]
