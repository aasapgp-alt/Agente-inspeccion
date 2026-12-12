#!/usr/bin/env bash
# Mantenimiento del VPS de Agente-Inspector.
# Uso: inspector-maint.sh daily   -> salud + backup de Postgres + limpieza Docker
#      inspector-maint.sh weekly  -> lo anterior + reinicio solo si el SO lo pide
set -uo pipefail

MODE="${1:-daily}"
COMPOSE_DIR="/home/ubuntu/agente-inspector"
BACKUP_DIR="/home/ubuntu/backups"
KEEP_DAYS=14
HEALTH_URL="https://157.151.18.150.sslip.io/api/health"
LOG="/var/log/inspector-maint.log"

log() { echo "$(date -u '+%F %T UTC') [$MODE] $*" >> "$LOG"; }

health_ok() { curl -fsS -m 10 "$HEALTH_URL" | grep -q '"ok"'; }

log "inicio"

# 1. Contenedores arriba
for c in inspector-postgres inspector-backend inspector-caddy; do
  state=$(docker inspect -f '{{.State.Running}}' "$c" 2>/dev/null || echo missing)
  if [ "$state" != "true" ]; then
    log "WARN $c no está corriendo ($state): docker compose up -d"
    (cd "$COMPOSE_DIR" && docker compose up -d) >> "$LOG" 2>&1
    sleep 20
    break
  fi
done

# 2. Salud del backend (3 intentos, si falla se reinicia el contenedor)
ok=0
for i in 1 2 3; do health_ok && { ok=1; break; }; sleep 10; done
if [ "$ok" -eq 0 ]; then
  log "WARN /api/health falla: reiniciando inspector-backend"
  docker restart inspector-backend >> "$LOG" 2>&1
  sleep 20
  health_ok && log "backend recuperado" || log "ERROR backend sigue sin responder"
else
  log "salud OK"
fi

# 3. Backup completo de Postgres, se guardan $KEEP_DAYS días
mkdir -p "$BACKUP_DIR"
f="$BACKUP_DIR/pg-agente_inspector-$(date +%Y%m%d-%H%M).sql.gz"
if docker exec inspector-postgres pg_dump -U inspector -d agente_inspector | gzip > "$f" && [ -s "$f" ]; then
  log "backup OK $(du -h "$f" | cut -f1) $f"
else
  log "ERROR backup falló"; rm -f "$f"
fi
find "$BACKUP_DIR" -name 'pg-agente_inspector-*.sql.gz' -mtime +"$KEEP_DAYS" -delete

# 4. Limpieza Docker: imágenes sin usar y caché de build de más de 7 días
docker image prune -af --filter "until=168h" >> "$LOG" 2>&1
docker builder prune -f --filter "until=168h" >> "$LOG" 2>&1
log "disco: $(df -h / | awk 'NR==2{print $5" usado, "$4" libres"}')"

# 5. Sincronizar el índice de Google Drive (carpetas y archivos de cada equipo) para que la
#    ficha de equipo vea también lo subido directo en Drive. Máximo 30 minutos.
if timeout 1800 docker exec inspector-backend python scripts/sincronizar_drive.py >> "$LOG" 2>&1; then
  log "sincronización Drive OK"
else
  log "WARN sincronización Drive con errores (ver líneas anteriores)"
fi

# 6. Reinicio semanal solo si el sistema lo pide (los contenedores vuelven solos: restart: always)
if [ "$MODE" = "weekly" ] && [ -f /var/run/reboot-required ]; then
  log "reboot-required presente: reiniciando el servidor"
  /sbin/shutdown -r +1 "Mantenimiento semanal Agente-Inspector"
fi

log "fin"
