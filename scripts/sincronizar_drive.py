"""
Sincronización del índice de Google Drive (carpetas + archivos de cada equipo).

La ficha de equipo lee fotos y planos desde la base (drive_arbol_equipo), sin consultar Drive.
Este script vuelve a leer Drive y actualiza ese índice, para que también aparezca lo que se
haya subido directamente en Drive (fuera de la app).

Uso en el VPS (lo corre inspector-maint.sh todas las noches):
    docker exec inspector-backend python scripts/sincronizar_drive.py
Uso local:
    PYTHONPATH=. python scripts/sincronizar_drive.py [--equipo ID]

Código de salida: 0 si todo OK, 1 si Drive no está disponible o falló algún equipo.
"""
import argparse
import logging
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.core.db import get_db_connection
from app.services.drive_service import (
    get_drive_instance,
    indexar_todas_las_carpetas_drive,
    indexar_arbol_equipo,
)

logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(message)s")


def sincronizar(equipo_id: int = None) -> int:
    inicio = time.monotonic()
    if not get_drive_instance():
        print("ERROR: no hay conexión con Google Drive (credenciales de la cuenta de servicio).")
        return 1

    with get_db_connection() as conn:
        if equipo_id is None:
            ok_carpetas = indexar_todas_las_carpetas_drive(conn)
            print(f"Carpetas de Drive: {'OK' if ok_carpetas else 'ERROR'}")
            if not ok_carpetas:
                return 1

        cursor = conn.cursor()
        if equipo_id is None:
            cursor.execute("SELECT id, codigo, drive_folder_id FROM equipos WHERE drive_folder_id IS NOT NULL AND drive_folder_id != ''")
        else:
            cursor.execute("SELECT id, codigo, drive_folder_id FROM equipos WHERE id = ?", (equipo_id,))
        equipos = [(r[0], r[1], r[2]) for r in cursor.fetchall()]

        fallidos = []
        total_items = 0
        for eq_id, codigo, folder_id in equipos:
            arbol = indexar_arbol_equipo(conn, eq_id, folder_id)
            if arbol is None:
                fallidos.append(f"{eq_id} ({codigo})")
                continue
            total_items += sum(len(n["carpetas"]) + len(n["archivos"]) for n in arbol.values())

    duracion = time.monotonic() - inicio
    print(f"Equipos indexados: {len(equipos) - len(fallidos)}/{len(equipos)} · {total_items} carpetas/archivos · {duracion:.0f} s")
    if fallidos:
        print("Equipos con error (se conserva su índice anterior): " + ", ".join(fallidos))
        return 1
    return 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Sincroniza el índice de Google Drive en la base.")
    parser.add_argument("--equipo", type=int, default=None, help="Sincronizar solo este equipo (ID)")
    args = parser.parse_args()
    sys.exit(sincronizar(args.equipo))
