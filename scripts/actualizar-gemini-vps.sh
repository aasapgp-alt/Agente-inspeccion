#!/usr/bin/env bash
# Copia GEMINI_API_KEY del .env local al .env del VPS, saca Telegram y reinicia el backend.
# No cambia nada si la clave es igual a la actual o si Gemini no la acepta.
set -euo pipefail
D="$(cd "$(dirname "$0")/.." && pwd)"
KEY="$D/ssh-key-2026-08-26 .key"
HOST=ubuntu@157.151.18.150
TMPK=$(mktemp); cp "$KEY" "$TMPK"; chmod 600 "$TMPK"; trap 'rm -f "$TMPK"' EXIT

NEW=$(grep -E "^GEMINI_API_KEY=" "$D/.env" | tail -1 | cut -d= -f2- | tr -d "\"' \r")
[ -n "$NEW" ] || { echo "No encontré GEMINI_API_KEY en $D/.env"; exit 1; }

printf %s "$NEW" | ssh -i "$TMPK" -o BatchMode=yes "$HOST" 'set -e; cd ~/agente-inspector
NEW=$(cat)
OLD=$(grep ^GEMINI_API_KEY= .env | cut -d= -f2-)
[ "$NEW" = "$OLD" ] && { echo "Es la misma clave que ya usa el servidor. No cambio nada."; exit 1; }
code=$(curl -s -o /dev/null -w "%{http_code}" -m 15 "https://generativelanguage.googleapis.com/v1beta/models?key=$NEW")
echo "Prueba de la clave nueva contra Gemini: $code"
[ "$code" = 200 ] || { echo "Gemini no acepta la clave nueva. No cambio nada."; exit 1; }
cp -p .env ~/backups/env.bak-$(date +%Y%m%d%H%M); chmod 600 ~/backups/env.bak-*
grep -vE "^(GEMINI_API_KEY|TELEGRAM_BOT_TOKEN)=" .env > .env.tmp
echo "GEMINI_API_KEY=$NEW" >> .env.tmp; mv .env.tmp .env; chmod 600 .env
sed -i -E "/^\s+- TELEGRAM_BOT_TOKEN=/d" docker-compose.yml
docker compose config -q
sudo docker compose up -d --no-deps backend 2>&1 | tail -1
sleep 15
curl -s -m 10 https://157.151.18.150.sslip.io/api/health; echo
sudo docker logs --since 1m inspector-backend 2>&1 | grep -iE "error|exception" | head -3 || true
echo "LISTO: clave nueva cargada y Telegram eliminado."'

sed -i -E "/^\s+- TELEGRAM_BOT_TOKEN=/d" "$D/docker-compose.yml"
