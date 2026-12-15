#!/bin/sh
# Confere que nenhum post nao listado aparece onde os posts sao listados.
# Um post e nao listado quando o index.html dele tem <meta name="daeese:unlisted" content="true">.
# Esses posts tambem precisam de <meta name="robots" content="noindex, nofollow">.
# Uso: tools/checar-nao-listados.sh (na raiz do repo). Sai com erro se achar problema.
cd "$(dirname "$0")/.." || exit 2

# Lugares que listam posts. O site nao tem RSS/Atom, tags nem "posts recentes";
# se um dia tiver, acrescente o arquivo aqui.
LISTAGENS="index.html blog/index.html sitemap.xml robots.txt 404.html filearchive/i18n/dict/blog.js filearchive/i18n/dict/home.js"

erros=0
achados=0
for post in blog/*/index.html; do
	grep -q '<meta name="daeese:unlisted" content="true"' "$post" || continue
	achados=$((achados + 1))
	antes=$erros
	slug=$(basename "$(dirname "$post")")
	if ! grep -q '<meta name="robots" content="noindex, nofollow"' "$post"; then
		echo "ERRO: $slug nao tem <meta name=\"robots\" content=\"noindex, nofollow\">"
		erros=$((erros + 1))
	fi
	for f in $LISTAGENS; do
		[ -f "$f" ] || continue
		if grep -q "$slug" "$f"; then
			echo "ERRO: $slug aparece em $f"
			erros=$((erros + 1))
		fi
	done
	# Nenhum outro post nem pagina do site pode linkar pra ele.
	outros=$(grep -rl --include='*.html' --include='*.xml' --include='*.js' "$slug" . 2>/dev/null |
		grep -v "^\./blog/$slug/" | grep -v '^\./\.git/' | grep -v '^\./\.claude/')
	if [ -n "$outros" ]; then
		echo "ERRO: $slug e citado em: $outros"
		erros=$((erros + 1))
	fi
	[ "$erros" -eq "$antes" ] && echo "ok: $slug fora das listagens"
done
echo "$achados post(s) nao listado(s), $erros erro(s)"
[ "$erros" -eq 0 ]
