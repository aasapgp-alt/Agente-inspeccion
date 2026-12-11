"""Endpoints de administración del vínculo carpeta de Drive ↔ equipo. Solo administradores."""
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from app.core.audit import log_modificacion
from app.core.dependencies import require_role
from app.services import drive_vinculos_service as vinculos

router = APIRouter(prefix="/api/drive/vinculos", tags=["drive-vinculos"])


class VincularCarpeta(BaseModel):
    carpeta: str  # ID o URL de Drive


class ValidarCarpeta(BaseModel):
    carpeta: str


@router.get("", response_model=Dict[str, Any])
def listar_vinculos(current_user: dict = Depends(require_role("admin"))):
    return vinculos.listar_vinculos_equipos()


@router.get("/buscar", response_model=Dict[str, Any])
def buscar_carpetas(q: str = Query(..., min_length=2), current_user: dict = Depends(require_role("admin"))):
    return {"carpetas": vinculos.buscar_carpetas(q)}


@router.get("/subcarpetas", response_model=Dict[str, Any])
def listar_subcarpetas(parent_id: str, current_user: dict = Depends(require_role("admin"))):
    return {"carpetas": vinculos.listar_subcarpetas(parent_id)}


@router.get("/{equipo_id}/sugerencias", response_model=Dict[str, Any])
def sugerencias_equipo(equipo_id: int, current_user: dict = Depends(require_role("admin"))):
    return {"sugerencias": vinculos.sugerir_carpetas_equipo(equipo_id)}


@router.post("/validar", response_model=Dict[str, Any])
def validar_carpeta(datos: ValidarCarpeta, current_user: dict = Depends(require_role("admin"))):
    return vinculos.validar_carpeta(datos.carpeta)


@router.put("/{equipo_id}", response_model=Dict[str, Any])
def vincular_carpeta(equipo_id: int, datos: VincularCarpeta, current_user: dict = Depends(require_role("admin"))):
    resultado = vinculos.vincular_carpeta_equipo(equipo_id, datos.carpeta)
    if not resultado.get("ok"):
        raise HTTPException(status_code=400, detail=resultado.get("motivo") or "No se pudo vincular la carpeta.")
    log_modificacion(current_user.get("id"), "equipos", equipo_id, {
        "drive_folder_id": {"anterior": resultado.get("anterior"), "nuevo": resultado["validacion"]["id"]},
    })
    return resultado


@router.post("/{equipo_id}/reindexar", response_model=Dict[str, Any])
def reindexar(equipo_id: int, current_user: dict = Depends(require_role("admin"))):
    resultado = vinculos.reindexar_equipo(equipo_id)
    if not resultado.get("ok"):
        raise HTTPException(status_code=400, detail=resultado.get("motivo") or "No se pudo reindexar.")
    return resultado


@router.post("/{equipo_id}/crear_carpeta", response_model=Dict[str, Any])
def crear_carpeta(equipo_id: int, current_user: dict = Depends(require_role("admin"))):
    """Equipos sin carpeta: vincula la hija de la ubicación con prefijo = tag o crea 'NN- Nombre UT'."""
    resultado = vinculos.crear_o_vincular_carpeta_equipo(equipo_id)
    if not resultado.get("ok"):
        raise HTTPException(status_code=400, detail=resultado.get("motivo") or "No se pudo crear la carpeta.")
    log_modificacion(current_user.get("id"), "equipos", equipo_id, {
        "drive_folder_id": {"anterior": resultado.get("anterior"), "nuevo": resultado["validacion"]["id"]},
        "accion": resultado.get("accion"),
    })
    return resultado
