# Guía de instalación y despliegue

Agente Inspector corre en dos partes:

| Parte | Dónde | URL |
| :--- | :--- | :--- |
| Backend FastAPI + PostgreSQL | VPS Oracle Cloud (Ubuntu 24.04), con Docker Compose y Caddy | https://157.151.18.150.sslip.io |
| Frontend Next.js (PWA) | Vercel, carpeta `frontend/` del repo | https://agente-inspeccion.vercel.app |

> Esta guía no contiene claves. Los secretos viven solo en el `.env` del servidor, en el `.env` local y en el panel de Vercel. El repo de GitHub es **público**: nunca commitees claves.

---

## 1. Arquitectura del VPS

Todo está en `~/agente-inspector` del usuario `ubuntu`:

```
~/agente-inspector/
├── docker-compose.yml   # define los 3 contenedores, lee los secretos de .env
├── .env                 # SECRETOS (permisos 600, nunca se sube al repo)
├── .dockerignore        # evita que .env y credenciales entren a la imagen
├── Caddyfile            # HTTPS automático con Let's Encrypt (dominio sslip.io)
├── Dockerfile           # imagen del backend (python:3.11-slim)
├── app/                 # código del backend, montado como volumen
└── scripts/             # scripts auxiliares, montados como volumen
```

Contenedores:

| Contenedor | Imagen | Función | Puertos |
| :--- | :--- | :--- | :--- |
| `inspector-postgres` | `postgres:16-alpine` | Base de datos (volumen `pgdata`) | solo red interna |
| `inspector-backend` | build local | FastAPI / uvicorn | 8000 (bloqueado desde afuera por la Security List de Oracle) |
| `inspector-caddy` | `caddy:2-alpine` | Proxy HTTPS hacia `backend:8000` | 80 → redirige a 443 |

Los tres tienen `restart: always`, así que vuelven solos después de un reinicio del servidor.

---

## 2. Acceso al servidor

```bash
ssh -i "ssh-key-2026-08-26 .key" ubuntu@157.151.18.150
```

- La clave privada está en la raíz de la carpeta local del proyecto. Antes de usarla, copiala a un lugar con permisos `600`, porque ssh rechaza claves con permisos abiertos.
- El login con contraseña está deshabilitado y root solo entra con clave.
- No hace falta entrar a la consola de Oracle salvo para cambiar la red (Security List) o la instancia.

---

## 3. Variables de entorno

### 3.1 Servidor: `~/agente-inspector/.env`

| Variable | Para qué |
| :--- | :--- |
| `POSTGRES_USER` | Usuario de la base (`inspector`) |
| `POSTGRES_DB` | Nombre de la base (`agente_inspector`) |
| `POSTGRES_PASSWORD` | Contraseña de Postgres; el compose arma `DATABASE_URL` con ella |
| `JWT_SECRET` | Firma de los tokens de login. Generalo con `openssl rand -hex 32` |
| `GEMINI_API_KEY` | Clave de Google AI Studio |

Reglas:
- Permisos `600` (`chmod 600 .env`).
- Si cambiás `JWT_SECRET`, se cierra la sesión de todos los usuarios.
- `POSTGRES_PASSWORD` solo se aplica al crear la base. Para cambiarla en una base existente, primero corré `ALTER USER inspector WITH PASSWORD '...'` dentro del contenedor y después actualizá el `.env`.
- Después de editar el `.env`, recreá el backend: `docker compose up -d --no-deps backend`. Con `docker restart` no alcanza, porque no relee las variables.

**Cambiar la clave de Gemini.** Pegá la clave nueva en `GEMINI_API_KEY` del `.env` local y corré:

```bash
bash scripts/actualizar-gemini-vps.sh
```

El script prueba la clave contra Gemini, guarda un backup del `.env` del servidor, la carga y recrea el backend. Si la clave no es válida o es la misma que ya está, no cambia nada.

### 3.2 Local: `.env` en la raíz del proyecto

Se usa para desarrollo en tu máquina (ver `.env.example`). Es un archivo oculto: en el explorador se ve con **Ctrl+H**.

### 3.3 Vercel

En **Settings → Environment Variables** del proyecto:

| Variable | Valor |
| :--- | :--- |
| `NEXT_PUBLIC_API_URL` | `https://157.151.18.150.sslip.io/api` |

Si no está definida, el frontend usa `http://127.0.0.1:8000/api` (ver `frontend/services/api.js`).

---

## 4. Desplegar el backend

### 4.1 Cambios de código (`app/`): el caso normal

En Windows, corré `deploy_backend.bat`. Desde Linux, en la raíz del proyecto:

```bash
python scripts/pack_for_deploy.py
scp -i <clave> deploy_backend.tar.gz ubuntu@157.151.18.150:~/
ssh -i <clave> ubuntu@157.151.18.150 "tar -xzf ~/deploy_backend.tar.gz -C ~/ && cp -r ~/app ~/agente-inspector/ && docker restart inspector-backend"
```

Esto actualiza solo `app/`. **No pisa** el `.env` ni el `docker-compose.yml` del servidor.

> `pack_for_deploy.py` excluye `.env`, `mycreds.txt`, `service_account.json`, `client_secret*.json` y los `.odt`: los secretos nunca viajan en el paquete.
>
> Las credenciales de Google que usa el backend (`mycreds.txt`, `service_account.json`, `settings.yaml`, `client_secret*.json`) viven en `~/agente-inspector` del servidor y entran a la imagen al reconstruirla. Por eso el `.dockerignore` **no** debe excluirlas.

### 4.2 Cambios en `requirements.txt` o en el `Dockerfile`

Hay que reconstruir la imagen:

```bash
cd ~/agente-inspector
docker compose build backend
docker compose up -d --no-deps backend
```

### 4.3 Cambios de esquema en la base

Antes de tocar nada, sacá un backup:

```bash
docker exec inspector-postgres pg_dump -U inspector -d agente_inspector | gzip > ~/backups/pre-cambio-$(date +%Y%m%d%H%M).sql.gz
```

Después aplicá el cambio con:

```bash
docker exec -it inspector-postgres psql -U inspector -d agente_inspector
```

### 4.4 Verificar

```bash
curl https://157.151.18.150.sslip.io/api/health                       # {"status":"ok"}
ssh ... "docker ps; docker logs --since 5m inspector-backend | tail -30"
```

---

## 5. Desplegar el frontend (Vercel)

1. El proyecto de Vercel está conectado al repo `aasapgp-alt/Agente-inspeccion`, con **Root Directory = `frontend`** (Next.js se detecta solo).
2. Cada push a `master` despliega a producción.
3. Si cambia la URL del backend, actualizá `NEXT_PUBLIC_API_URL` en Vercel y redeployá. Las variables `NEXT_PUBLIC_*` se incrustan en el build, así que con cambiarlas no alcanza.

Para correrlo en local:

```bash
cd frontend
npm install
npm run dev
```

---

## 6. Mantenimiento automático

Script: `/usr/local/sbin/inspector-maint.sh` (hay una copia en `scripts/inspector-maint.sh` del repo). Lo ejecuta el cron de root:

| Cuándo (hora Argentina) | Modo | Qué hace |
| :--- | :--- | :--- |
| Lunes a sábado, 03:30 | `daily` | Revisa que los 3 contenedores estén arriba; chequea `/api/health` y, si falla 3 veces, reinicia el backend; hace backup completo de Postgres en `~/backups` (guarda 14 días); borra imágenes y caché de Docker de más de 7 días; sincroniza el índice de Google Drive (`scripts/sincronizar_drive.py`) |
| Domingo, 04:30 | `weekly` | Todo lo anterior y además reinicia el servidor **solo si** existe `/var/run/reboot-required` |

- Log: `/var/log/inspector-maint.log`
- Para correrlo a mano: `sudo /usr/local/sbin/inspector-maint.sh daily`
- Sincronizar solo Drive a mano: `docker exec inspector-backend python scripts/sincronizar_drive.py` (o `--equipo ID` para uno solo). También desde la app con "Actualizar desde Drive" en la ficha.
- Si actualizás el script del repo, reinstalalo con `sudo install -m 750 scripts/inspector-maint.sh /usr/local/sbin/`.

### Restaurar un backup de Postgres

```bash
gunzip -c ~/backups/pg-agente_inspector-AAAAMMDD-HHMM.sql.gz | docker exec -i inspector-postgres psql -U inspector -d agente_inspector
```

> Para restaurar sobre una base con datos, primero hay que vaciarla o crear una base nueva. Hacelo con cuidado y con un backup reciente a mano.

---

## 7. Instalar desde cero en un VPS nuevo

1. Creá una instancia Ubuntu 24.04. En la Security List de Oracle abrí los puertos **22, 80 y 443** (no el 8000).
2. Instalá Docker y Compose:

   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2
   sudo usermod -aG docker ubuntu
   ```

3. Copiá el proyecto a `~/agente-inspector`. Hace falta: `app/`, `scripts/`, `Dockerfile`, `requirements.txt`, `docker-compose.yml`, `Caddyfile` y `.dockerignore`.
4. Creá `~/agente-inspector/.env` con las variables de la sección 3.1 y corré `chmod 600 .env`.
5. En el `Caddyfile`, reemplazá la IP por la nueva en los dominios `sslip.io`.
6. Levantá todo:

   ```bash
   cd ~/agente-inspector && docker compose up -d --build
   ```

7. Instalá el mantenimiento:

   ```bash
   sudo install -m 750 scripts/inspector-maint.sh /usr/local/sbin/
   # Ajustá HEALTH_URL dentro del script si cambió la IP
   ( sudo crontab -l 2>/dev/null
     echo "30 6 * * 1-6 /usr/local/sbin/inspector-maint.sh daily"
     echo "30 7 * * 0 /usr/local/sbin/inspector-maint.sh weekly" ) | sudo crontab -
   ```

8. Actualizá `NEXT_PUBLIC_API_URL` en Vercel y redeployá el frontend.
9. Verificá `/api/health` y que el login funcione desde el frontend.

---

## 8. Problemas frecuentes

| Síntoma | Qué revisar |
| :--- | :--- |
| El frontend no carga datos | `NEXT_PUBLIC_API_URL` en Vercel; `curl .../api/health` |
| Todos los usuarios quedaron deslogueados | Cambió `JWT_SECRET` (esperable después de rotarlo) |
| El backend no arranca después de tocar el `.env` | `docker logs inspector-backend`; que la contraseña de Postgres coincida con la de la base |
| HTTPS no funciona | `docker logs inspector-caddy`; que los puertos 80/443 estén abiertos en Oracle |
| El disco se llena | `docker system df`; `/var/log/inspector-maint.log`; `~/backups` |
