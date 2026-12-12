/**
 * Reintento automático para <img> que cargan fotos de Drive a través del backend.
 *
 * Si la descarga falla (el backend responde 503 sin caché), en vez de dejar la
 * miniatura rota se reintenta con espera creciente (1,5 s y 3 s). Si se pasa una
 * URL de respaldo (por ejemplo, la miniatura del backend cuando falla un
 * thumbnail externo), primero se prueba esa.
 *
 * Uso: onError={(e) => manejarErrorImagen(e, urlMiniatura)}
 */
const MAX_REINTENTOS = 2;

function conReintento(url, intento) {
  const base = url.replace(/([?&])reintento=\d+(&|$)/, '$1').replace(/[?&]$/, '');
  const separador = base.includes('?') ? '&' : '?';
  return `${base}${separador}reintento=${intento}`;
}

export function manejarErrorImagen(evento, urlRespaldo = null, maxReintentos = MAX_REINTENTOS) {
  const img = evento?.currentTarget;
  if (!img) return;

  // 1) Probar la URL de respaldo una sola vez
  if (urlRespaldo && !img.dataset.respaldoUsado && img.src !== urlRespaldo) {
    img.dataset.respaldoUsado = '1';
    img.src = urlRespaldo;
    return;
  }

  // 2) Reintentar la misma URL con espera creciente
  const intentos = Number(img.dataset.reintentos || 0);
  if (intentos < maxReintentos) {
    img.dataset.reintentos = String(intentos + 1);
    const urlActual = img.src;
    setTimeout(() => {
      // El componente pudo desmontarse o cambiar de foto mientras esperábamos
      if (img.isConnected && img.src === urlActual) {
        img.src = conReintento(urlActual, intentos + 1);
      }
    }, 1500 * 2 ** intentos);
    return;
  }

  // 3) Sin más intentos: dejarla atenuada para que se note que no cargó
  img.style.opacity = '0.4';
  img.title = 'No se pudo cargar la foto. Volvé a abrir la sección para reintentar.';
}
