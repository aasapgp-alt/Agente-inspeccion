// Registro local de fotos cuyas marcas o comentario no llegaron al servidor.
// La copia de trabajo vive en localStorage (`annotations_<id>` / `comment_<id>`);
// mientras una foto figure como pendiente, esa copia local manda sobre la del
// servidor y se reintenta subirla. Los IDs de Drive son únicos entre equipos.

const CLAVE = 'anotaciones_pendientes';

const disponible = () => typeof window !== 'undefined' && !!window.localStorage;

export function leerPendientes() {
  if (!disponible()) return [];
  try {
    const lista = JSON.parse(localStorage.getItem(CLAVE) || '[]');
    return Array.isArray(lista) ? lista.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const escribir = (lista) => {
  if (!disponible()) return;
  if (lista.length > 0) {
    localStorage.setItem(CLAVE, JSON.stringify(lista));
  } else {
    localStorage.removeItem(CLAVE);
  }
};

export function marcarPendiente(imageId) {
  const lista = leerPendientes();
  if (!lista.includes(imageId)) escribir([...lista, imageId]);
}

export function quitarPendiente(imageId) {
  const lista = leerPendientes();
  if (lista.includes(imageId)) escribir(lista.filter((id) => id !== imageId));
}

export function estaPendiente(imageId) {
  return leerPendientes().includes(imageId);
}

// Copia local de trabajo de una foto (marcas + comentario)
export function leerCopiaLocal(imageId) {
  if (!disponible()) return { annotations: [], comentario: '' };
  let annotations = [];
  try {
    const guardadas = JSON.parse(localStorage.getItem(`annotations_${imageId}`) || '[]');
    if (Array.isArray(guardadas)) annotations = guardadas;
  } catch {
    annotations = [];
  }
  const comentario = localStorage.getItem(`comment_${imageId}`) || '';
  return { annotations, comentario };
}

export function escribirCopiaLocal(imageId, annotations, comentario) {
  if (!disponible()) return;
  if (Array.isArray(annotations) && annotations.length > 0) {
    localStorage.setItem(`annotations_${imageId}`, JSON.stringify(annotations));
  } else {
    localStorage.removeItem(`annotations_${imageId}`);
  }
  if (comentario) {
    localStorage.setItem(`comment_${imageId}`, comentario);
  } else {
    localStorage.removeItem(`comment_${imageId}`);
  }
}
