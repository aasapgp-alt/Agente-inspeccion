from fastapi import Request, status
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.exceptions import HTTPException as FastAPIHTTPException
from app.core.security import verify_access_token
from app.services.db_service import get_db_connection
import logging
import threading
import time
from typing import Any, Dict
from starlette.concurrency import run_in_threadpool

logger = logging.getLogger(__name__)

# Rutas que no requieren autenticación
EXCLUDED_PATHS = [
    "/api/auth/login",
    "/api/auth/register",
    "/docs",
    "/openapi.json",
    "/api/health",
    "/redoc"
]


# Las grillas de fotos piden decenas de imágenes por segundo con el mismo token.
# Se recuerda por unos segundos que la sesión es válida para no consultar la base en cada foto.
_TTL_SESION_IMAGENES = 20.0
_sesiones_validas: Dict[str, float] = {}
_sesiones_lock = threading.Lock()


def _sesion_en_cache(token: str) -> bool:
    with _sesiones_lock:
        vence = _sesiones_validas.get(token)
        return vence is not None and vence > time.monotonic()


def _guardar_sesion_en_cache(token: str) -> None:
    ahora = time.monotonic()
    with _sesiones_lock:
        if len(_sesiones_validas) > 500:
            for t in [t for t, v in _sesiones_validas.items() if v <= ahora]:
                _sesiones_validas.pop(t, None)
        _sesiones_validas[token] = ahora + _TTL_SESION_IMAGENES


def _verificar_sesion_bd(token: str, user_id: Any) -> str:
    """Devuelve 'ok', 'sesion_invalida' o 'usuario_inactivo'."""
    with get_db_connection() as conn:
        cursor = conn.cursor()
        cursor.execute("SELECT 1 FROM sesiones_activas WHERE token = ? AND user_id = ?", (token, user_id))
        if not cursor.fetchone():
            return "sesion_invalida"
        cursor.execute("SELECT activo FROM usuarios WHERE id = ?", (user_id,))
        user_row = cursor.fetchone()
        if not user_row or not user_row["activo"]:
            return "usuario_inactivo"
    return "ok"


class AuthMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # Permitir peticiones OPTIONS por CORS
        if request.method == "OPTIONS":
            return await call_next(request)
            
        path = request.url.path
        
        # Verificar si la ruta está excluida
        if any(path.startswith(excluded_path) for excluded_path in EXCLUDED_PATHS):
            try:
                return await call_next(request)
            except (StarletteHTTPException, FastAPIHTTPException) as http_exc:
                return JSONResponse(
                    status_code=http_exc.status_code,
                    content={"detail": http_exc.detail},
                    headers=getattr(http_exc, "headers", None)
                )
            
        # Si es ruta de API y no está en excepciones, verificar token
        if path.startswith("/api/"):
            auth_header = request.headers.get("Authorization")
            token = None
            if auth_header and auth_header.startswith("Bearer "):
                token = auth_header.split(" ")[1]
            elif (
                path.startswith("/api/drive/imagen/")
                or path.startswith("/api/drive/archivo/")
                or path.startswith("/api/drive/proxy_thumbnail")
            ):
                token = request.query_params.get("token")
                
            if not token:
                return JSONResponse(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    content={"detail": "No autenticado o token ausente"}
                )
            try:
                payload = verify_access_token(token)
                user_id = payload.get("id")
                
                # Verificar sesión activa y usuario en BD. La consulta es bloqueante: se corre
                # en el pool de hilos para no frenar el event loop (y con él toda la app).
                es_imagen = path.startswith("/api/drive/imagen/")
                if es_imagen and _sesion_en_cache(token):
                    resultado = "ok"
                else:
                    resultado = await run_in_threadpool(_verificar_sesion_bd, token, user_id)
                    if resultado == "ok" and es_imagen:
                        _guardar_sesion_en_cache(token)
                if resultado == "sesion_invalida":
                    return JSONResponse(
                        status_code=status.HTTP_401_UNAUTHORIZED,
                        content={"detail": "Sesión inválida, expirada o cerrada"}
                    )
                if resultado == "usuario_inactivo":
                    return JSONResponse(
                        status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": "Usuario desactivado"}
                    )
            except Exception as e:
                logger.error(f"Error en middleware de autenticación: {e}")
                return JSONResponse(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    content={"detail": f"Token inválido o error de sesión"}
                )
                
        # Continuar con el request
        try:
            return await call_next(request)
        except (StarletteHTTPException, FastAPIHTTPException) as http_exc:
            return JSONResponse(
                status_code=http_exc.status_code,
                content={"detail": http_exc.detail},
                headers=getattr(http_exc, "headers", None)
            )
