"""
Ajuste fino del vínculo carpeta de Drive ↔ equipo (UT), para administradores.

- Lista los equipos con su carpeta y un estado: OK, INVALIDA, SIN_CARPETA, REVISAR o PENDIENTE.
- Sugiere carpetas leyendo `drive_folders_cache` (sin consultar Drive): prioriza las hijas
  de la carpeta de la ubicación cuyo prefijo numérico ("20- Ducto D0") coincide con el tag.
- Valida una carpeta contra Drive (ID o URL), la guarda en `equipos.drive_folder_id` y
  reindexa el árbol del equipo (`indexar_arbol_equipo`).
"""
import re
import logging
from typing import Any, Dict, List, Optional

from app.core.db import get_db_connection

logger = logging.getLogger(__name__)

ESTADO_OK = "OK"
ESTADO_INVALIDA = "INVALIDA"
ESTADO_SIN_CARPETA = "SIN_CARPETA"
ESTADO_REVISAR = "REVISAR"
ESTADO_PENDIENTE = "PENDIENTE"

_MIME_CARPETA = "application/vnd.google-apps.folder"
_MIME_ACCESO_DIRECTO = "application/vnd.google-apps.shortcut"
_PATRON_ID_DRIVE = re.compile(r"^[A-Za-z0-9_-]{10,}$")


# ---------------------------------------------------------------------------
# Utilidades
# ---------------------------------------------------------------------------

def es_carpeta_vacia(folder_id: Optional[str]) -> bool:
    """True si el valor guardado no es una carpeta real (vacío, marcador '**?**' o auto_*)."""
    if not folder_id:
        return True
    valor = str(folder_id).strip()
    if not valor or "?" in valor or valor.lower() in ("none", "null", "root", "local"):
        return True
    return valor.startswith("auto_") or not _PATRON_ID_DRIVE.match(valor)


def extraer_id_drive(entrada: str) -> Optional[str]:
    """Obtiene el ID de carpeta a partir de un ID pegado o de una URL de Drive."""
    if not entrada:
        return None
    texto = entrada.strip()
    for patron in (r"/folders/([A-Za-z0-9_-]{10,})", r"/d/([A-Za-z0-9_-]{10,})", r"[?&]id=([A-Za-z0-9_-]{10,})"):
        coincidencia = re.search(patron, texto)
        if coincidencia:
            return coincidencia.group(1)
    return texto if _PATRON_ID_DRIVE.match(texto) else None


def _prefijo_numerico(nombre: Optional[str]) -> Optional[str]:
    """'20- Ducto D0' -> '20'; '28 A-...' -> '28A'; '05' -> '5' (sin ceros a la izquierda)."""
    if not nombre:
        return None
    coincidencia = re.match(r"^\s*0*(\d+)\s*([A-Za-z])?\s*[-–_.]", str(nombre))
    if not coincidencia:
        return None
    return (coincidencia.group(1) or "0") + (coincidencia.group(2) or "").upper()


def _solo_numero(prefijo: Optional[str]) -> Optional[str]:
    """'28A' -> '28'. Las sub-líneas ('6A-') se consideran del mismo número que el tag ('6')."""
    return re.sub(r"[A-Z]$", "", prefijo) if prefijo else prefijo


def _normalizar_tag(tag: Optional[str]) -> Optional[str]:
    if tag is None:
        return None
    coincidencia = re.match(r"^\s*0*(\d+)\s*([A-Za-z])?\s*$", str(tag))
    if not coincidencia:
        return None
    return (coincidencia.group(1) or "0") + (coincidencia.group(2) or "").upper()


def _ruta_carpeta(cursor, folder_id: str, max_niveles: int = 6, mapa: Optional[Dict[str, tuple]] = None) -> str:
    """Ruta legible desde drive_folders_cache (sin consultar Drive). `mapa` evita una consulta por nivel."""
    partes: List[str] = []
    actual = folder_id
    vistos = set()
    while actual and actual not in vistos and len(partes) < max_niveles:
        vistos.add(actual)
        if mapa is not None:
            fila = mapa.get(actual)
        else:
            cursor.execute("SELECT nombre, parent_id FROM drive_folders_cache WHERE drive_id = ?", (actual,))
            fila = cursor.fetchone()
        if not fila:
            break
        partes.append(fila[0] or "Carpeta")
        actual = fila[1]
    return " / ".join(reversed(partes))


def _asegurar_tabla_errores(cursor) -> None:
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS drive_vinculo_errores (
            equipo_id INTEGER PRIMARY KEY,
            folder_id VARCHAR(255),
            error TEXT,
            detectado_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    """)


def registrar_error_vinculo(conn, equipo_id: int, folder_id: str, error: str) -> None:
    """Guarda el último error de indexación del equipo (ej. Drive 404) para mostrarlo en el panel."""
    try:
        cursor = conn.cursor()
        _asegurar_tabla_errores(cursor)
        cursor.execute("DELETE FROM drive_vinculo_errores WHERE equipo_id = ?", (equipo_id,))
        cursor.execute(
            "INSERT INTO drive_vinculo_errores (equipo_id, folder_id, error, detectado_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)",
            (equipo_id, folder_id, (error or "")[:500]),
        )
        conn.commit()
    except Exception as e:
        logger.error(f"No se pudo registrar el error de vínculo del equipo {equipo_id}: {e}")
        try:
            conn.rollback()
        except Exception:
            pass


def limpiar_error_vinculo(conn, equipo_id: int) -> None:
    try:
        cursor = conn.cursor()
        _asegurar_tabla_errores(cursor)
        cursor.execute("DELETE FROM drive_vinculo_errores WHERE equipo_id = ?", (equipo_id,))
        conn.commit()
    except Exception as e:
        logger.error(f"No se pudo limpiar el error de vínculo del equipo {equipo_id}: {e}")
        try:
            conn.rollback()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Listado
# ---------------------------------------------------------------------------

def _calcular_estado(folder_id: Optional[str], carpeta_nombre: Optional[str], tag: Optional[str],
                     indice_folder: Optional[str], error_folder: Optional[str]) -> Dict[str, str]:
    if es_carpeta_vacia(folder_id):
        return {"estado": ESTADO_SIN_CARPETA, "motivo": "El equipo no tiene carpeta de Drive asignada."}
    if error_folder and error_folder == folder_id:
        return {"estado": ESTADO_INVALIDA, "motivo": "Drive no encuentra la carpeta o la cuenta de servicio no tiene acceso."}
    tag_norm = _normalizar_tag(tag)
    prefijo = _prefijo_numerico(carpeta_nombre)
    if tag_norm and prefijo and _solo_numero(tag_norm) != _solo_numero(prefijo):
        return {"estado": ESTADO_REVISAR, "motivo": f"El prefijo de la carpeta ({prefijo}) no coincide con el tag ({tag_norm})."}
    if indice_folder and indice_folder == folder_id:
        return {"estado": ESTADO_OK, "motivo": ""}
    if not carpeta_nombre:
        return {"estado": ESTADO_PENDIENTE, "motivo": "La carpeta no figura en la caché de Drive ni está indexada. Validala o reindexá."}
    return {"estado": ESTADO_PENDIENTE, "motivo": "Todavía no se indexó el contenido de la carpeta."}


def listar_vinculos_equipos() -> Dict[str, Any]:
    """Todos los equipos activos con su carpeta de Drive y estado del vínculo."""
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            _asegurar_tabla_errores(cursor)
            from app.services.drive_service import _asegurar_tablas_indice
            _asegurar_tablas_indice(conn)
            cursor = conn.cursor()
            cursor.execute("""
                SELECT e.id, e.codigo, e.nombre, e.tag, e.ubicacion_id, u.nombre AS ubicacion_nombre, u.drive_folder_id AS carpeta_ubicacion,
                       e.drive_folder_id, dfc.nombre AS carpeta_nombre,
                       di.folder_id AS indice_folder, di.total_items, di.indexado_at,
                       de.folder_id AS error_folder, de.error AS error_detalle
                FROM equipos e
                LEFT JOIN ubicaciones u ON u.id = e.ubicacion_id
                LEFT JOIN drive_folders_cache dfc ON dfc.drive_id = e.drive_folder_id
                LEFT JOIN drive_indice_equipos di ON di.equipo_id = e.id
                LEFT JOIN drive_vinculo_errores de ON de.equipo_id = e.id
                WHERE e.activo = 1
                ORDER BY u.nombre, e.codigo
            """)
            filas = [dict(f) for f in cursor.fetchall()]
            cursor.execute("SELECT drive_id, nombre, parent_id FROM drive_folders_cache")
            mapa = {f[0]: (f[1], f[2]) for f in (tuple(x) for x in cursor.fetchall())}

            equipos = []
            resumen = {ESTADO_OK: 0, ESTADO_INVALIDA: 0, ESTADO_SIN_CARPETA: 0, ESTADO_REVISAR: 0, ESTADO_PENDIENTE: 0}
            for f in filas:
                estado = _calcular_estado(f.get("drive_folder_id"), f.get("carpeta_nombre"), f.get("tag"),
                                          f.get("indice_folder"), f.get("error_folder"))
                resumen[estado["estado"]] += 1
                sin_carpeta = estado["estado"] == ESTADO_SIN_CARPETA
                equipos.append({
                    "id": f["id"],
                    "codigo": f.get("codigo"),
                    "nombre": f.get("nombre"),
                    "tag": f.get("tag"),
                    "ubicacion_id": f.get("ubicacion_id"),
                    "ubicacion": f.get("ubicacion_nombre"),
                    "carpeta_ubicacion": None if es_carpeta_vacia(f.get("carpeta_ubicacion")) else f.get("carpeta_ubicacion"),
                    "drive_folder_id": None if sin_carpeta else f.get("drive_folder_id"),
                    "valor_guardado": f.get("drive_folder_id"),
                    "carpeta_nombre": f.get("carpeta_nombre"),
                    "ruta": "" if sin_carpeta else _ruta_carpeta(cursor, f.get("drive_folder_id"), mapa=mapa),
                    "total_items": int(f.get("total_items") or 0) if f.get("indice_folder") == f.get("drive_folder_id") else 0,
                    "indexado_at": str(f.get("indexado_at")) if f.get("indexado_at") else None,
                    "estado": estado["estado"],
                    "motivo": estado["motivo"],
                    "error_detalle": f.get("error_detalle") if estado["estado"] == ESTADO_INVALIDA else None,
                })
            return {"equipos": equipos, "resumen": resumen}
    except Exception as e:
        logger.error(f"Error listando vínculos de Drive de equipos: {e}", exc_info=True)
        return {"equipos": [], "resumen": {}}


# ---------------------------------------------------------------------------
# Búsqueda y sugerencias (desde la caché, sin consultar Drive)
# ---------------------------------------------------------------------------

def buscar_carpetas(texto: str, limite: int = 30) -> List[Dict[str, Any]]:
    """Busca carpetas por nombre (o ID exacto) en drive_folders_cache."""
    texto = (texto or "").strip()
    if len(texto) < 2:
        return []
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            id_pegado = extraer_id_drive(texto)
            cursor.execute("""
                SELECT drive_id, nombre, parent_id FROM drive_folders_cache
                WHERE LOWER(nombre) LIKE ? OR drive_id = ?
                ORDER BY nombre
                LIMIT ?
            """, (f"%{texto.lower()}%", id_pegado or "", int(limite)))
            filas = [tuple(f) for f in cursor.fetchall()]
            return [{"id": f[0], "nombre": f[1], "ruta": _ruta_carpeta(cursor, f[0])} for f in filas]
    except Exception as e:
        logger.error(f"Error buscando carpetas en caché de Drive: {e}")
        return []


def sugerir_carpetas_equipo(equipo_id: int) -> List[Dict[str, Any]]:
    """
    Propone carpetas para el equipo, mejor primero:
    1. Hijas de la carpeta de la ubicación cuyo prefijo numérico coincide con el tag.
    2. Hijas de la ubicación cuyo nombre contiene palabras del nombre del equipo.
    3. Cualquier carpeta de la caché que contenga el código del equipo.
    """
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT e.codigo, e.nombre, e.tag, u.drive_folder_id
                FROM equipos e LEFT JOIN ubicaciones u ON u.id = e.ubicacion_id
                WHERE e.id = ?
            """, (equipo_id,))
            fila = cursor.fetchone()
            if not fila:
                return []
            codigo, nombre, tag, carpeta_ubicacion = tuple(fila)
            tag_norm = _normalizar_tag(tag)
            palabras = [p for p in re.findall(r"[a-z0-9]+", (nombre or "").lower()) if len(p) >= 2]

            sugerencias: Dict[str, Dict[str, Any]] = {}

            def agregar(drive_id: str, nombre_carpeta: str, puntaje: int, razon: str) -> None:
                previa = sugerencias.get(drive_id)
                if previa is None or previa["puntaje"] < puntaje:
                    sugerencias[drive_id] = {"id": drive_id, "nombre": nombre_carpeta, "puntaje": puntaje, "razon": razon}

            if carpeta_ubicacion and not es_carpeta_vacia(carpeta_ubicacion):
                cursor.execute("SELECT drive_id, nombre FROM drive_folders_cache WHERE parent_id = ?", (carpeta_ubicacion,))
                for drive_id, nombre_carpeta in (tuple(f) for f in cursor.fetchall()):
                    prefijo = _prefijo_numerico(nombre_carpeta)
                    if tag_norm and prefijo == tag_norm:
                        agregar(drive_id, nombre_carpeta, 100, f"Prefijo {prefijo} = tag del equipo")
                        continue
                    if tag_norm and prefijo and _solo_numero(prefijo) == _solo_numero(tag_norm):
                        agregar(drive_id, nombre_carpeta, 85, f"Prefijo {prefijo} ≈ tag {tag_norm}")
                        continue
                    nombre_bajo = (nombre_carpeta or "").lower()
                    coincidencias = sum(1 for p in palabras if p in nombre_bajo)
                    if palabras and coincidencias:
                        agregar(drive_id, nombre_carpeta, 40 + int(50 * coincidencias / len(palabras)),
                                "Nombre parecido, dentro de la ubicación")

            if codigo and len(str(codigo)) >= 3:
                cursor.execute("SELECT drive_id, nombre FROM drive_folders_cache WHERE LOWER(nombre) LIKE ? LIMIT 10",
                               (f"%{str(codigo).lower()}%",))
                for drive_id, nombre_carpeta in (tuple(f) for f in cursor.fetchall()):
                    agregar(drive_id, nombre_carpeta, 30, "Contiene el código del equipo")

            ordenadas = sorted(sugerencias.values(), key=lambda s: (-s["puntaje"], s["nombre"] or ""))[:8]
            for s in ordenadas:
                s["ruta"] = _ruta_carpeta(cursor, s["id"])
            return ordenadas
    except Exception as e:
        logger.error(f"Error sugiriendo carpetas para el equipo {equipo_id}: {e}")
        return []


def listar_subcarpetas(parent_id: str) -> List[Dict[str, Any]]:
    """Hijas de una carpeta desde la caché (para navegar el árbol sin consultar Drive)."""
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT drive_id, nombre FROM drive_folders_cache WHERE parent_id = ? ORDER BY nombre", (parent_id,))
            return [{"id": f[0], "nombre": f[1]} for f in (tuple(x) for x in cursor.fetchall())]
    except Exception as e:
        logger.error(f"Error listando subcarpetas de {parent_id}: {e}")
        return []


# ---------------------------------------------------------------------------
# Validación, guardado y reindexado
# ---------------------------------------------------------------------------

def validar_carpeta(entrada: str) -> Dict[str, Any]:
    """Comprueba contra Drive que el ID/URL sea una carpeta accesible por la cuenta de servicio."""
    folder_id = extraer_id_drive(entrada)
    if not folder_id:
        return {"valida": False, "motivo": "No se reconoce un ID ni una URL de carpeta de Drive."}

    from app.services.drive_service import get_drive_instance
    drive = get_drive_instance()
    if not drive:
        return {"valida": False, "id": folder_id, "motivo": "Google Drive no está disponible en el servidor."}

    try:
        meta = drive.auth.service.files().get(
            fileId=folder_id,
            fields="id,title,mimeType,labels,parents,shortcutDetails",
            supportsAllDrives=True,
        ).execute()
    except Exception as e:
        texto = str(e)
        motivo = ("Drive no encuentra la carpeta o la cuenta de servicio no tiene acceso (404)."
                  if "404" in texto or "notFound" in texto else f"Error consultando Drive: {texto[:200]}")
        logger.error(f"Validación de carpeta {folder_id} fallida: {texto}")
        return {"valida": False, "id": folder_id, "motivo": motivo}

    mime = meta.get("mimeType")
    if mime == _MIME_ACCESO_DIRECTO:
        destino = (meta.get("shortcutDetails") or {}).get("targetId")
        if destino and destino != folder_id:
            return validar_carpeta(destino)
    if mime != _MIME_CARPETA:
        return {"valida": False, "id": folder_id, "motivo": "El ID corresponde a un archivo, no a una carpeta."}
    if (meta.get("labels") or {}).get("trashed"):
        return {"valida": False, "id": folder_id, "motivo": "La carpeta está en la papelera de Drive."}

    resultado = {"valida": True, "id": folder_id, "nombre": meta.get("title"), "motivo": ""}
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            padres = meta.get("parents") or []
            padre = padres[0].get("id") if padres else None
            # Mantener la caché al día para que la ruta y el nombre se vean en el panel
            cursor.execute("SELECT 1 FROM drive_folders_cache WHERE drive_id = ?", (folder_id,))
            if cursor.fetchone():
                cursor.execute("UPDATE drive_folders_cache SET nombre = ?, parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE drive_id = ?",
                               (meta.get("title"), padre, folder_id))
            else:
                cursor.execute("INSERT INTO drive_folders_cache (drive_id, nombre, parent_id) VALUES (?, ?, ?)",
                               (folder_id, meta.get("title"), padre))
            conn.commit()
            resultado["ruta"] = _ruta_carpeta(cursor, folder_id)
            cursor.execute("SELECT id, codigo, nombre FROM equipos WHERE drive_folder_id = ? AND activo = 1", (folder_id,))
            resultado["otros_equipos"] = [{"id": f[0], "codigo": f[1], "nombre": f[2]} for f in (tuple(x) for x in cursor.fetchall())]
    except Exception as e:
        logger.error(f"Error actualizando caché tras validar la carpeta {folder_id}: {e}")
        resultado.setdefault("ruta", meta.get("title") or "")
        resultado.setdefault("otros_equipos", [])
    return resultado


def reindexar_equipo(equipo_id: int) -> Dict[str, Any]:
    """Vuelve a leer de Drive el árbol del equipo y actualiza el índice y el estado de error."""
    from app.services.drive_service import indexar_arbol_equipo, get_drive_instance
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT drive_folder_id FROM equipos WHERE id = ?", (equipo_id,))
            fila = cursor.fetchone()
            if not fila:
                return {"ok": False, "motivo": "Equipo inexistente."}
            folder_id = fila[0]
            if es_carpeta_vacia(folder_id):
                return {"ok": False, "motivo": "El equipo no tiene carpeta asignada."}
            if not get_drive_instance():
                return {"ok": False, "motivo": "Google Drive no está disponible en el servidor."}
            arbol = indexar_arbol_equipo(conn, equipo_id, folder_id)
            if arbol is None:
                registrar_error_vinculo(conn, equipo_id, folder_id, "Drive no pudo listar la carpeta (inexistente o sin acceso).")
                return {"ok": False, "motivo": "Drive no pudo listar la carpeta (inexistente o sin acceso)."}
            limpiar_error_vinculo(conn, equipo_id)
            total = sum(len(n["carpetas"]) + len(n["archivos"]) for n in arbol.values())
            return {"ok": True, "total_items": total}
    except Exception as e:
        logger.error(f"Error reindexando el equipo {equipo_id}: {e}", exc_info=True)
        return {"ok": False, "motivo": "Error interno al reindexar."}


def vincular_carpeta_equipo(equipo_id: int, entrada: str) -> Dict[str, Any]:
    """Valida la carpeta, la guarda en el equipo y reindexa. Devuelve validación + reindexado."""
    validacion = validar_carpeta(entrada)
    if not validacion.get("valida"):
        return {"ok": False, "validacion": validacion, "motivo": validacion.get("motivo")}

    folder_id = validacion["id"]
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT drive_folder_id FROM equipos WHERE id = ?", (equipo_id,))
            fila = cursor.fetchone()
            if not fila:
                return {"ok": False, "validacion": validacion, "motivo": "Equipo inexistente."}
            anterior = fila[0]
            cursor.execute("UPDATE equipos SET drive_folder_id = ? WHERE id = ?", (folder_id, equipo_id))
            conn.commit()
    except Exception as e:
        logger.error(f"Error guardando la carpeta del equipo {equipo_id}: {e}", exc_info=True)
        return {"ok": False, "validacion": validacion, "motivo": "No se pudo guardar la carpeta en la base."}

    reindexado = reindexar_equipo(equipo_id)
    return {"ok": True, "anterior": anterior, "validacion": validacion, "reindexado": reindexado}


def _nombre_carpeta_nueva(tag: Optional[str], nombre: str, parent_id: str) -> str:
    """Convención de Drive 'NN- Nombre UT'. Sin tag numérico, usa el siguiente número libre."""
    tag_norm = _normalizar_tag(tag)
    if tag_norm:
        numero = re.match(r"\d+", tag_norm).group(0)
        prefijo = numero.zfill(2) + tag_norm[len(numero):]
    else:
        from app.services.drive_service import obtener_siguiente_secuencia
        prefijo = str(obtener_siguiente_secuencia(parent_id)).zfill(2)
    limpio = re.sub(r'[\\/:*?"<>|]+', " ", nombre or "").strip()
    return f"{prefijo}- {limpio}" if limpio else prefijo


def crear_o_vincular_carpeta_equipo(equipo_id: int) -> Dict[str, Any]:
    """
    Para equipos sin carpeta: busca en la carpeta de su ubicación (en vivo en Drive) una subcarpeta
    cuyo prefijo numérico coincide con el tag y la vincula. Si no hay ninguna, crea 'NN- Nombre UT'
    ahí y la vincula. No toca equipos que ya tienen una carpeta asignada.
    """
    from app.services.drive_service import get_drive_instance, listar_carpetas, obtener_o_crear_carpeta_drive
    try:
        with get_db_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("""
                SELECT e.nombre, e.tag, e.drive_folder_id, u.nombre, u.drive_folder_id
                FROM equipos e LEFT JOIN ubicaciones u ON u.id = e.ubicacion_id
                WHERE e.id = ?
            """, (equipo_id,))
            fila = cursor.fetchone()
    except Exception as e:
        logger.error(f"Error leyendo el equipo {equipo_id} para crear su carpeta: {e}")
        return {"ok": False, "motivo": "Error interno leyendo el equipo."}
    if not fila:
        return {"ok": False, "motivo": "Equipo inexistente."}
    nombre, tag, folder_actual, ubicacion_nombre, carpeta_ubicacion = tuple(fila)
    if not es_carpeta_vacia(folder_actual):
        return {"ok": False, "motivo": "El equipo ya tiene una carpeta asignada. Cambiala con 'Elegir carpeta'."}
    if es_carpeta_vacia(carpeta_ubicacion):
        return {"ok": False, "motivo": f"La ubicación '{ubicacion_nombre}' no tiene carpeta de Drive vinculada."}
    if not get_drive_instance():
        return {"ok": False, "motivo": "Google Drive no está disponible en el servidor."}

    tag_norm = _normalizar_tag(tag)
    if tag_norm:
        hijas = listar_carpetas(carpeta_ubicacion)
        exactas = [c for c in hijas if _prefijo_numerico(c.get("title")) == tag_norm]
        if len(exactas) == 1:
            resultado = vincular_carpeta_equipo(equipo_id, exactas[0]["id"])
            resultado["accion"] = "vinculada_existente"
            return resultado
        if len(exactas) > 1:
            nombres = ", ".join(c["title"] for c in exactas)
            return {"ok": False, "motivo": f"Hay varias carpetas con el prefijo {tag_norm} ({nombres}). Elegí una a mano."}

    nombre_carpeta = _nombre_carpeta_nueva(tag, nombre, carpeta_ubicacion)
    nuevo_id = obtener_o_crear_carpeta_drive(nombre_carpeta, carpeta_ubicacion)
    if es_carpeta_vacia(nuevo_id) or str(nuevo_id).startswith("mock_"):
        return {"ok": False, "motivo": "Drive no pudo crear la carpeta."}
    resultado = vincular_carpeta_equipo(equipo_id, nuevo_id)
    resultado["accion"] = "creada"
    resultado["nombre_carpeta"] = nombre_carpeta
    return resultado
