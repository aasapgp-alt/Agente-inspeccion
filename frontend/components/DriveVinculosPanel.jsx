'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { apiService } from '../services/api';

// Colores por estado del vínculo carpeta ↔ equipo
const ESTADOS = {
  INVALIDA: { etiqueta: 'Carpeta inválida', color: '#f87171', fondo: 'rgba(239, 68, 68, 0.12)' },
  SIN_CARPETA: { etiqueta: 'Sin carpeta', color: '#cbd5e1', fondo: 'rgba(148, 163, 184, 0.14)' },
  REVISAR: { etiqueta: 'Revisar', color: '#fbbf24', fondo: 'rgba(245, 158, 11, 0.12)' },
  PENDIENTE: { etiqueta: 'Sin indexar', color: '#7dd3fc', fondo: 'rgba(14, 165, 233, 0.12)' },
  OK: { etiqueta: 'OK', color: '#34d399', fondo: 'rgba(16, 185, 129, 0.12)' },
};

const FILTROS = [
  { clave: 'problemas', etiqueta: 'Con problemas', estados: ['INVALIDA', 'SIN_CARPETA', 'REVISAR'] },
  { clave: 'INVALIDA', etiqueta: 'Inválidas', estados: ['INVALIDA'] },
  { clave: 'SIN_CARPETA', etiqueta: 'Sin carpeta', estados: ['SIN_CARPETA'] },
  { clave: 'REVISAR', etiqueta: 'Revisar', estados: ['REVISAR'] },
  { clave: 'PENDIENTE', etiqueta: 'Sin indexar', estados: ['PENDIENTE'] },
  { clave: 'OK', etiqueta: 'OK', estados: ['OK'] },
  { clave: 'todos', etiqueta: 'Todos', estados: null },
];

const estiloBoton = (primario = false, deshabilitado = false) => ({
  background: primario ? 'var(--accent-primary)' : 'rgba(255,255,255,0.04)',
  color: primario ? 'white' : 'var(--text-primary)',
  border: primario ? 'none' : '1px solid rgba(255,255,255,0.1)',
  borderRadius: '8px',
  padding: '7px 12px',
  fontSize: '0.8rem',
  fontWeight: 600,
  cursor: deshabilitado ? 'not-allowed' : 'pointer',
  opacity: deshabilitado ? 0.5 : 1,
  whiteSpace: 'nowrap',
});

const estiloInput = {
  background: 'rgba(0,0,0,0.25)',
  border: '1px solid rgba(255,255,255,0.1)',
  borderRadius: '8px',
  padding: '8px 12px',
  color: 'var(--text-primary)',
  fontSize: '0.85rem',
  outline: 'none',
  minWidth: 0,
};

function ChipEstado({ estado }) {
  const e = ESTADOS[estado] || ESTADOS.PENDIENTE;
  return (
    <span style={{
      background: e.fondo, color: e.color, borderRadius: '999px', padding: '3px 10px',
      fontSize: '0.75rem', fontWeight: 700, whiteSpace: 'nowrap',
    }}>
      {e.etiqueta}
    </span>
  );
}

function FilaCarpeta({ carpeta, seleccionada, onElegir, onAbrir, detalle }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '7px 10px', borderRadius: '8px',
      background: seleccionada ? 'rgba(59,130,246,0.15)' : 'transparent',
      border: seleccionada ? '1px solid rgba(59,130,246,0.4)' : '1px solid transparent',
    }}>
      <button
        type="button"
        onClick={() => onElegir(carpeta)}
        style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', color: 'var(--text-primary)', cursor: 'pointer', padding: 0 }}
      >
        <div style={{ fontSize: '0.85rem', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          📁 {carpeta.nombre}
        </div>
        {(carpeta.ruta || detalle) && (
          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {detalle ? `${detalle} · ` : ''}{carpeta.ruta}
          </div>
        )}
      </button>
      {onAbrir && (
        <button type="button" onClick={() => onAbrir(carpeta)} style={estiloBoton()} title="Ver subcarpetas">
          Abrir
        </button>
      )}
    </div>
  );
}

const obtenerSubcarpetas = (parentId, token) =>
  apiService.listarSubcarpetasDrive(parentId, token)
    .then(d => d.carpetas || [])
    .catch(() => []);

function EditorVinculo({ equipo, token, onGuardado, onCerrar }) {
  const [sugerencias, setSugerencias] = useState([]);
  const [cargandoSug, setCargandoSug] = useState(true);
  const [texto, setTexto] = useState('');
  const [resultados, setResultados] = useState([]);
  const [buscando, setBuscando] = useState(false);
  const [pila, setPila] = useState([]); // navegación dentro de la carpeta de la ubicación
  const [hijas, setHijas] = useState([]);
  const [pegado, setPegado] = useState('');
  const [elegida, setElegida] = useState(null);
  const [validacion, setValidacion] = useState(null);
  const [validando, setValidando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let activo = true;
    apiService.sugerirCarpetasVinculo(equipo.id, token)
      .then(d => activo && setSugerencias(d.sugerencias || []))
      .catch(() => activo && setSugerencias([]))
      .finally(() => activo && setCargandoSug(false));
    if (equipo.carpeta_ubicacion) {
      const raiz = { id: equipo.carpeta_ubicacion, nombre: equipo.ubicacion || 'Ubicación' };
      obtenerSubcarpetas(raiz.id, token).then(lista => {
        if (!activo) return;
        setPila([raiz]);
        setHijas(lista);
      });
    }
    return () => { activo = false; };
  }, [equipo.id, equipo.carpeta_ubicacion, equipo.ubicacion, token]);

  const abrirCarpeta = async (carpeta) => {
    setPila([...pila, { id: carpeta.id, nombre: carpeta.nombre }]);
    setHijas(await obtenerSubcarpetas(carpeta.id, token));
  };

  const volverA = async (indice) => {
    const nuevaPila = pila.slice(0, indice + 1);
    setPila(nuevaPila);
    setHijas(await obtenerSubcarpetas(nuevaPila[indice].id, token));
  };

  const buscar = async (e) => {
    e?.preventDefault();
    if (texto.trim().length < 2) return;
    setBuscando(true);
    try {
      const d = await apiService.buscarCarpetasDrive(texto.trim(), token);
      setResultados(d.carpetas || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setBuscando(false);
    }
  };

  const validar = async (entrada) => {
    setValidando(true);
    setValidacion(null);
    setError(null);
    try {
      setValidacion(await apiService.validarCarpetaDrive(entrada, token));
    } catch (err) {
      setError(err.message);
    } finally {
      setValidando(false);
    }
  };

  const elegir = (carpeta) => {
    setElegida(carpeta);
    validar(carpeta.id);
  };

  const guardar = async () => {
    if (!validacion?.valida) return;
    setGuardando(true);
    setError(null);
    try {
      const r = await apiService.vincularCarpetaEquipo(equipo.id, validacion.id, token);
      const items = r.reindexado?.ok ? `${r.reindexado.total_items} elementos indexados` : (r.reindexado?.motivo || 'sin reindexar');
      onGuardado(`Equipo ${equipo.tag || equipo.codigo} vinculado a "${validacion.nombre}" (${items}).`);
    } catch (err) {
      setError(err.message);
    } finally {
      setGuardando(false);
    }
  };

  const otros = (validacion?.otros_equipos || []).filter(o => o.id !== equipo.id);

  return (
    <div style={{
      margin: '0.25rem 0 0.75rem', padding: '1rem', borderRadius: '10px',
      background: 'rgba(15, 23, 42, 0.55)', border: '1px solid rgba(59,130,246,0.25)',
      display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem',
    }}>
      {/* Columna 1: sugerencias y explorador de la ubicación */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', minWidth: 0 }}>
        <h5 style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-primary)' }}>Sugeridas</h5>
        {cargandoSug ? (
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Buscando carpetas parecidas…</span>
        ) : sugerencias.length === 0 ? (
          <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>No hay carpetas parecidas en la ubicación. Buscá por nombre o pegá el enlace.</span>
        ) : (
          sugerencias.map(s => (
            <FilaCarpeta key={s.id} carpeta={s} seleccionada={elegida?.id === s.id} onElegir={elegir} detalle={s.razon} />
          ))
        )}

        {pila.length > 0 && (
          <>
            <h5 style={{ margin: '0.5rem 0 0', fontSize: '0.85rem', color: 'var(--text-primary)' }}>Explorar la ubicación</h5>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem', fontSize: '0.75rem' }}>
              {pila.map((p, i) => (
                <button key={p.id} type="button" onClick={() => volverA(i)}
                  style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: i === pila.length - 1 ? '#7dd3fc' : 'var(--text-secondary)' }}>
                  {i > 0 ? '/ ' : ''}{p.nombre}
                </button>
              ))}
            </div>
            <div style={{ maxHeight: '220px', overflowY: 'auto' }}>
              {hijas.length === 0 ? (
                <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>Sin subcarpetas en la caché.</span>
              ) : hijas.map(h => (
                <FilaCarpeta key={h.id} carpeta={h} seleccionada={elegida?.id === h.id} onElegir={elegir} onAbrir={(c) => abrirCarpeta(c)} />
              ))}
            </div>
            <button type="button" style={{ ...estiloBoton(), alignSelf: 'flex-start' }}
              onClick={() => elegir({ id: pila[pila.length - 1].id, nombre: pila[pila.length - 1].nombre })}>
              Usar esta carpeta
            </button>
          </>
        )}
      </div>

      {/* Columna 2: búsqueda, pegar ID/URL y confirmación */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', minWidth: 0 }}>
        <h5 style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-primary)' }}>Buscar en todo el Drive</h5>
        <form onSubmit={buscar} style={{ display: 'flex', gap: '0.5rem' }}>
          <input value={texto} onChange={e => setTexto(e.target.value)} placeholder="Nombre de carpeta, ej. Pipa D0" style={{ ...estiloInput, flex: 1 }} />
          <button type="submit" style={estiloBoton(false, buscando)} disabled={buscando}>{buscando ? 'Buscando…' : 'Buscar'}</button>
        </form>
        {resultados.length > 0 && (
          <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
            {resultados.map(r => (
              <FilaCarpeta key={r.id} carpeta={r} seleccionada={elegida?.id === r.id} onElegir={elegir} />
            ))}
          </div>
        )}

        <h5 style={{ margin: '0.5rem 0 0', fontSize: '0.85rem', color: 'var(--text-primary)' }}>Pegar enlace o ID de carpeta</h5>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <input value={pegado} onChange={e => setPegado(e.target.value)} placeholder="https://drive.google.com/drive/folders/…" style={{ ...estiloInput, flex: 1 }} />
          <button type="button" style={estiloBoton(false, !pegado.trim() || validando)} disabled={!pegado.trim() || validando}
            onClick={() => { setElegida(null); validar(pegado.trim()); }}>
            Validar
          </button>
        </div>

        <div style={{
          marginTop: '0.5rem', padding: '0.75rem', borderRadius: '8px',
          background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.06)', fontSize: '0.82rem',
        }}>
          {validando ? (
            <span style={{ color: 'var(--text-secondary)' }}>Validando con Google Drive…</span>
          ) : validacion ? (
            validacion.valida ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                <span style={{ color: '#34d399', fontWeight: 700 }}>Carpeta válida: {validacion.nombre}</span>
                <span style={{ color: 'var(--text-secondary)', wordBreak: 'break-word' }}>{validacion.ruta}</span>
                {otros.length > 0 && (
                  <span style={{ color: '#fbbf24' }}>
                    También la usa: {otros.map(o => `${o.codigo} ${o.nombre}`).join(', ')}. Se puede compartir.
                  </span>
                )}
              </div>
            ) : (
              <span style={{ color: '#f87171' }}>{validacion.motivo}</span>
            )
          ) : (
            <span style={{ color: 'var(--text-secondary)' }}>Elegí una carpeta de la izquierda, buscala o pegá su enlace.</span>
          )}
        </div>

        {error && <span style={{ color: '#f87171', fontSize: '0.8rem' }}>{error}</span>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: 'auto' }}>
          <button type="button" style={estiloBoton()} onClick={onCerrar}>Cancelar</button>
          <button type="button" style={estiloBoton(true, !validacion?.valida || guardando)} disabled={!validacion?.valida || guardando} onClick={guardar}>
            {guardando ? 'Guardando…' : 'Guardar y reindexar'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function DriveVinculosPanel({ token }) {
  const [equipos, setEquipos] = useState([]);
  const [resumen, setResumen] = useState({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState(null);
  const [aviso, setAviso] = useState(null);
  const [filtro, setFiltro] = useState('problemas');
  const [texto, setTexto] = useState('');
  const [abierto, setAbierto] = useState(null);
  const [ocupado, setOcupado] = useState(null); // id del equipo con una acción en curso

  const cargar = async () => {
    setCargando(true);
    setError(null);
    try {
      const d = await apiService.listarVinculosDrive(token);
      setEquipos(d.equipos || []);
      setResumen(d.resumen || {});
    } catch (err) {
      setError(err.message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    if (!token) return;
    let activo = true;
    apiService.listarVinculosDrive(token)
      .then(d => {
        if (!activo) return;
        setEquipos(d.equipos || []);
        setResumen(d.resumen || {});
      })
      .catch(err => activo && setError(err.message))
      .finally(() => activo && setCargando(false));
    return () => { activo = false; };
  }, [token]);

  const conteo = (f) => (f.estados ? f.estados.reduce((t, e) => t + (resumen[e] || 0), 0) : equipos.length);

  const visibles = useMemo(() => {
    const f = FILTROS.find(x => x.clave === filtro);
    const q = texto.trim().toLowerCase();
    return equipos.filter(e =>
      (!f?.estados || f.estados.includes(e.estado)) &&
      (!q || [e.tag, e.codigo, e.nombre, e.ubicacion, e.carpeta_nombre].some(v => String(v || '').toLowerCase().includes(q)))
    );
  }, [equipos, filtro, texto]);

  const grupos = useMemo(() => {
    const mapa = new Map();
    visibles.forEach(e => {
      const clave = e.ubicacion || 'Sin ubicación';
      if (!mapa.has(clave)) mapa.set(clave, []);
      mapa.get(clave).push(e);
    });
    return [...mapa.entries()];
  }, [visibles]);

  const accion = async (equipo, fn, exito) => {
    setOcupado(equipo.id);
    setError(null);
    setAviso(null);
    try {
      const r = await fn();
      setAviso(exito(r));
      await cargar();
    } catch (err) {
      setError(`${equipo.tag || equipo.codigo} ${equipo.nombre}: ${err.message}`);
    } finally {
      setOcupado(null);
    }
  };

  const reindexar = (equipo) => accion(equipo,
    () => apiService.reindexarCarpetaEquipo(equipo.id, token),
    r => `Equipo ${equipo.tag || equipo.codigo} reindexado: ${r.total_items} elementos.`);

  const crearCarpeta = (equipo) => accion(equipo,
    () => apiService.crearCarpetaEquipo(equipo.id, token),
    r => r.accion === 'creada'
      ? `Se creó "${r.nombre_carpeta}" en Drive y se vinculó al equipo ${equipo.tag || equipo.codigo}.`
      : `Ya existía "${r.validacion?.nombre}" en la ubicación: se vinculó al equipo ${equipo.tag || equipo.codigo}.`);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', width: '100%' }}>
      <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: '0.88rem', lineHeight: 1.5, maxWidth: '75ch' }}>
        Cada equipo lee sus fotos y planos desde una carpeta de Drive. Acá podés corregir esa carpeta,
        crearla si falta y volver a indexar su contenido. Las carpetas se toman de la caché de Drive;
        si no encontrás una recién creada, corré la sincronización desde la sección Google Drive.
      </p>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        {FILTROS.map(f => {
          const activo = filtro === f.clave;
          const color = ESTADOS[f.estados?.[0]]?.color;
          return (
            <button key={f.clave} type="button" onClick={() => setFiltro(f.clave)} style={{
              borderRadius: '999px', padding: '6px 12px', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer',
              background: activo ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.02)',
              border: `1px solid ${activo ? (f.estados?.length === 1 ? color : 'rgba(255,255,255,0.35)') : 'rgba(255,255,255,0.08)'}`,
              color: activo ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}>
              {f.etiqueta} <span style={{ color: f.estados?.length === 1 ? color : 'inherit', marginLeft: 4 }}>{conteo(f)}</span>
            </button>
          );
        })}
        <input value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar tag, equipo o ubicación"
          style={{ ...estiloInput, marginLeft: 'auto', width: '240px' }} />
        <button type="button" style={estiloBoton(false, cargando)} disabled={cargando} onClick={cargar}>Actualizar</button>
      </div>

      {aviso && <div style={{ color: '#a7f3d0', fontSize: '0.85rem', background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.25)', borderRadius: '8px', padding: '0.6rem 1rem' }}>{aviso}</div>}
      {error && <div style={{ color: '#fca5a5', fontSize: '0.85rem', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: '8px', padding: '0.6rem 1rem' }}>{error}</div>}

      {cargando && equipos.length === 0 ? (
        <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>Cargando equipos…</span>
      ) : visibles.length === 0 ? (
        <span style={{ color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
          {filtro === 'problemas' && !texto ? 'Todos los equipos tienen su carpeta bien vinculada.' : 'Ningún equipo coincide con el filtro.'}
        </span>
      ) : (
        grupos.map(([ubicacion, lista]) => (
          <section key={ubicacion} style={{ display: 'flex', flexDirection: 'column' }}>
            <h4 style={{ margin: '0.5rem 0', fontSize: '0.9rem', color: 'var(--text-primary)' }}>
              {ubicacion} <span style={{ color: 'var(--text-secondary)', fontWeight: 400 }}>({lista.length})</span>
            </h4>
            {lista.map(e => (
              <div key={e.id} style={{ borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '56px minmax(160px, 1.2fr) minmax(160px, 1.5fr) auto auto', gap: '0.75rem', alignItems: 'center', padding: '0.6rem 0.25rem' }}>
                  <span style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--text-primary)', textAlign: 'center' }} title="Tag">
                    {e.tag || '—'}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{e.nombre}</div>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Equipo {e.codigo} · id {e.id}</div>
                  </div>
                  <div style={{ minWidth: 0, fontSize: '0.8rem' }}>
                    {e.drive_folder_id ? (
                      <a href={`https://drive.google.com/drive/folders/${e.drive_folder_id}`} target="_blank" rel="noreferrer"
                        style={{ color: 'var(--text-primary)', textDecoration: 'none', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                        title={e.ruta || e.drive_folder_id}>
                        📁 {e.carpeta_nombre || e.drive_folder_id}
                      </a>
                    ) : (
                      <span style={{ color: 'var(--text-secondary)' }}>Sin carpeta{e.valor_guardado ? ` (guardado: ${e.valor_guardado})` : ''}</span>
                    )}
                    {e.motivo && <div style={{ fontSize: '0.72rem', color: ESTADOS[e.estado]?.color, opacity: 0.9 }}>{e.motivo}</div>}
                    {e.estado === 'OK' && <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>{e.total_items} elementos indexados</div>}
                  </div>
                  <ChipEstado estado={e.estado} />
                  <div style={{ display: 'flex', gap: '0.4rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    {e.estado === 'SIN_CARPETA' && (
                      <button type="button" style={estiloBoton(false, ocupado === e.id || !e.carpeta_ubicacion)} disabled={ocupado === e.id || !e.carpeta_ubicacion}
                        title={e.carpeta_ubicacion ? 'Busca en la carpeta de la ubicación una con el prefijo del tag; si no hay, crea "NN- Nombre"' : 'La ubicación no tiene carpeta de Drive'}
                        onClick={() => crearCarpeta(e)}>
                        Crear carpeta
                      </button>
                    )}
                    {e.drive_folder_id && (
                      <button type="button" style={estiloBoton(false, ocupado === e.id)} disabled={ocupado === e.id} onClick={() => reindexar(e)}>
                        {ocupado === e.id ? 'Procesando…' : 'Reindexar'}
                      </button>
                    )}
                    <button type="button" style={estiloBoton(abierto !== e.id)} onClick={() => setAbierto(abierto === e.id ? null : e.id)}>
                      {abierto === e.id ? 'Cerrar' : 'Elegir carpeta'}
                    </button>
                  </div>
                </div>
                {abierto === e.id && (
                  <EditorVinculo
                    equipo={e}
                    token={token}
                    onCerrar={() => setAbierto(null)}
                    onGuardado={async (mensaje) => {
                      setAbierto(null);
                      setAviso(mensaje);
                      await cargar();
                    }}
                  />
                )}
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
