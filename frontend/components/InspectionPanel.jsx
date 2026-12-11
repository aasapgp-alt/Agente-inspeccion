import { useState, useEffect, useRef, useMemo } from 'react';
import { Sparkles } from 'lucide-react';
import imageCompression from 'browser-image-compression';
import { useAuth } from './AuthProvider';
import { apiService, API_BASE_URL, getCachedEvidencia, setCachedEvidencia } from '../services/api';
import VersionHistoryModal from './VersionHistoryModal';
import AnnotationModal from './AnnotationModal';
import ImageViewerModal from './ImageViewerModal';
import VoiceDictationButton from './VoiceDictationButton';
import EquipoCopilotDrawer from './EquipoCopilotDrawer';
import { guardarInspeccionOffline } from '../utils/offlineStore';

const DRIVE_FALLBACK_FOLDER_ID = '19OdKrn1SLDLSuMj8e73q-8tovcw-CJA_';

const renderVal = (val) => {
  if (!val) return '';
  if (typeof val === 'object') {
    if (Array.isArray(val)) {
      return val.map(item => typeof item === 'object' ? JSON.stringify(item) : String(item)).join('\n');
    }
    return Object.entries(val)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');
  }
  return String(val);
};

export default function InspectionPanel({ equipoId, onChangeTab }) {
  const { token } = useAuth();
  const activeToken = token || (typeof window !== 'undefined' ? localStorage.getItem('auth_token') : '');
  const [equipo, setEquipo] = useState(null);
  const [loading, setLoading] = useState(true);
  
  const authFetch = (url, options = {}) => {
    return fetch(url, {
      ...options,
      headers: {
        ...options.headers,
        'Authorization': `Bearer ${activeToken || token}`
      }
    });
  };

  // Drive Browser state
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [folderHistory, setFolderHistory] = useState([]);
  const [items, setItems] = useState({ folders: {}, images: [] });
  const [selectedImages, setSelectedImages] = useState([]);
  const [rootFolderId, setRootFolderId] = useState(null);
  const cameraInputRef = useRef(null);

  // Evidencia Clasificada Directa por UT (Cero Navegación de Carpetas)
  const [evidenciaData, setEvidenciaData] = useState(null);
  const [activeEvidenceChip, setActiveEvidenceChip] = useState('CAMPANIA'); // 'CAMPANIA', 'PLANOS', 'HISTORICO', 'EXPLORADOR'
  const [selectedSubSeccion, setSelectedSubSeccion] = useState('todas');
  const [isRefreshingEvidence, setIsRefreshingEvidence] = useState(false);

  const fotosCampaniaFiltradas = useMemo(() => {
    if (!evidenciaData?.fotos_campania) return items.images || [];
    if (!selectedSubSeccion || selectedSubSeccion === 'todas') {
      return evidenciaData.fotos_campania;
    }
    const filtradas = evidenciaData.fotos_campania.filter(f => f.sub_ubicacion === selectedSubSeccion);
    if (filtradas.length === 0 && evidenciaData.fotos_campania.length > 0) {
      return evidenciaData.fotos_campania;
    }
    return filtradas;
  }, [evidenciaData, selectedSubSeccion, items.images]);

  // IA State
  const [analisis, setAnalisis] = useState(null);
  const [historial2024, setHistorial2024] = useState(null);
  const [inspeccion2026, setInspeccion2026] = useState(null);
  const [mostrarNuevaRevision, setMostrarNuevaRevision] = useState(false);
  const [campaniaActiva, setCampaniaActiva] = useState('PGP 2026');
  const inspeccionCampaniaPendiente = Boolean(inspeccion2026 && ['PENDIENTE', 'NO INSPECCIONADO', 'SIN DATOS', ''].includes(String(inspeccion2026.estado || '').trim().toUpperCase()));
  const [sessionId, setSessionId] = useState(null);
  const [chatMessage, setChatMessage] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);


  // States for IA proposed values editable by user
  const [editedEstado, setEditedEstado] = useState("");
  const [editedDiagnostico, setEditedDiagnostico] = useState("");
  const [editedAcciones, setEditedAcciones] = useState("");
  const [editedRecomendaciones, setEditedRecomendaciones] = useState("");

  // Report States
  const [inspeccionId, setInspeccionId] = useState(null);
  const [reportState, setReportState] = useState(null);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showCopilot, setShowCopilot] = useState(false);
  const [annotatingImage, setAnnotatingImage] = useState(null);
  const [previewImage, setPreviewImage] = useState(null);
  const [annotationsRefreshKey, setAnnotationsRefreshKey] = useState(0);
  const [maximizedPanel, setMaximizedPanel] = useState(null); // 'drive', 'ia', or null

  const handleCameraCapture = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let fileToUpload = file;
    try {
      const options = {
        maxSizeMB: 0.8,
        maxWidthOrHeight: 1600,
        useWebWorker: true,
        initialQuality: 0.75,
        fileType: 'image/jpeg'
      };
      fileToUpload = await imageCompression(file, options);
    } catch (compErr) {
      console.warn('Compresión en cliente omitida o fallida, subiendo original:', compErr);
    }

    const formData = new FormData();
    formData.append('file', fileToUpload, file.name || 'foto_inspeccion.jpg');
    if (currentFolderId && currentFolderId !== 'root') {
      formData.append('carpeta_id', currentFolderId);
    }
    if (equipoId) {
      formData.append('equipo_id', equipoId);
    }

    try {
      const res = await fetch(`${API_BASE_URL}/drive/subir`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();
      if (res.ok && data.id) {
        setItems(prev => ({
          ...prev,
          images: [{ id: data.id, name: data.title || file.name, size: fileToUpload.size || file.size }, ...prev.images]
        }));
        setSelectedImages(prev => [...prev, data.id]);
        alert('📸 Foto optimizada y subida exitosamente a Google Drive.');
      } else {
        alert('⚠️ Error al subir la foto a Google Drive: ' + (data.detail || 'Error desconocido'));
      }
    } catch (err) {
      console.error('Error subiendo foto:', err);
      alert('Error de red al subir la foto a Google Drive.');
    } finally {
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  useEffect(() => {
    if (analisis) {
      setEditedEstado(analisis.estado || "");
      setEditedDiagnostico(renderVal(analisis.diagnostico));
      setEditedAcciones(renderVal(analisis.acciones));
      setEditedRecomendaciones(renderVal(analisis.recomendaciones));
    } else {
      setEditedEstado("");
      setEditedDiagnostico("");
      setEditedAcciones("");
      setEditedRecomendaciones("");
    }
  }, [analisis]);

  // Folder Suggestion States
  const [sugerencias, setSugerencias] = useState([]);
  const [autoDetected, setAutoDetected] = useState(null);
  const [indicacionesPrevias, setIndicacionesPrevias] = useState("");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);

  const indicacionesRef = useRef(null);
  const diagnosticoRef = useRef(null);
  const accionesRef = useRef(null);
  const recomendacionesRef = useRef(null);

  const adjustTextarea = (el, minH = 70) => {
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${Math.max(el.scrollHeight + 6, minH)}px`;
    }
  };

  useEffect(() => {
    adjustTextarea(indicacionesRef.current, 80);
  }, [indicacionesPrevias]);

  useEffect(() => {
    adjustTextarea(diagnosticoRef.current, 90);
  }, [editedDiagnostico]);

  useEffect(() => {
    adjustTextarea(accionesRef.current, 80);
  }, [editedAcciones]);

  useEffect(() => {
    adjustTextarea(recomendacionesRef.current, 100);
  }, [editedRecomendaciones]);

  // Polling for report generation status
  useEffect(() => {
    let interval;
    if (reportState?.estado_generacion === 'generando' && inspeccionId) {
      interval = setInterval(async () => {
        const data = await apiService.getEstadoReporte(inspeccionId, token);
        if (data) {
          setReportState(data);
          if (data.estado_generacion !== 'generando') {
            clearInterval(interval);
          }
        }
      }, 3000);
    }
    return () => clearInterval(interval);
  }, [reportState?.estado_generacion, inspeccionId, token]);

  const fetchContents = (folderId) => {
    // Get Folders
    authFetch(`${API_BASE_URL}/drive/carpetas?parent_id=${folderId}`)
      .then(r => r.json())
      .then(data => {
        setItems(prev => ({ ...prev, folders: data.carpetas || {} }));
      })
      .catch(err => console.error("Error fetching folders:", err));
    // Get Images
    authFetch(`${API_BASE_URL}/drive/imagenes?folder_id=${folderId}`)
      .then(r => r.json())
      .then(data => {
        setItems(prev => ({ ...prev, images: data.imagenes || [] }));
      })
      .catch(err => console.error("Error fetching images:", err));
  };

  const fetchEvidencia = async (eqId = equipoId, showRefreshNotice = false, campaign = campaniaActiva) => {
    if (!eqId) return null;

    // 1. Usar memoria caché inmediata (0ms) si no es actualización manual forzada
    if (!showRefreshNotice) {
      const cached = getCachedEvidencia(eqId, campaign);
      if (cached) {
        setEvidenciaData(cached);
        if (cached.seccion_recomendada) {
          setSelectedSubSeccion(cached.seccion_recomendada);
        }
        if (cached.fotos_campania && cached.fotos_campania.length > 0) {
          setItems(prev => ({ ...prev, images: cached.fotos_campania }));
        } else if (cached.fotos_historico) {
          const todasHist = Object.values(cached.fotos_historico).flat();
          if (todasHist.length > 0) {
            setItems(prev => ({
              ...prev,
              images: (prev.images && prev.images.length > 0) ? prev.images : todasHist
            }));
          }
        }
        return cached;
      }
    }

    if (showRefreshNotice) setIsRefreshingEvidence(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/drive/equipo/${eqId}/evidencia?campania=${encodeURIComponent(campaign)}`);
      if (res.ok) {
        const data = await res.json();
        setEvidenciaData(data);
        setCachedEvidencia(eqId, data, campaign);
        if (data.seccion_recomendada) {
          setSelectedSubSeccion(data.seccion_recomendada);
        }
        if (data.fotos_campania && data.fotos_campania.length > 0) {
          setItems(prev => ({
            ...prev,
            images: data.fotos_campania
          }));
        } else if (data.fotos_historico) {
          const todasHist = Object.values(data.fotos_historico).flat();
          if (todasHist.length > 0) {
            setItems(prev => ({
              ...prev,
              images: (prev.images && prev.images.length > 0) ? prev.images : todasHist
            }));
          }
        }
        return data;
      }
    } catch (err) {
      console.error("Error al obtener evidencia del equipo:", err);
    } finally {
      if (showRefreshNotice) setIsRefreshingEvidence(false);
    }
    return null;
  };

  useEffect(() => {
    if (!equipoId) return;

    let isMounted = true;
    const initializeFolder = async () => {
      setLoading(true);
      try {
        let campaign = 'PGP 2026';
        try {
          const settings = await apiService.getSettings(activeToken || token);
          campaign = (Array.isArray(settings) ? settings : []).find(item => item.clave === 'reporte_campania')?.valor || campaign;
        } catch (settingsErr) {
          console.error('Error leyendo la campaña activa:', settingsErr);
        }
        const campaignYear = Number(campaign.match(/20\d{2}/)?.[0]) || 2026;
        if (isMounted) {
          setCampaniaActiva(campaign);
        }

        // 1. Fetch equipo directamente por ID
        let eq = null;
        try {
          const eqRes = await authFetch(`${API_BASE_URL}/equipos/${equipoId}`);
          if (eqRes.ok) {
            eq = await eqRes.json();
          }
        } catch (e) {
          console.error("Error fetching single equipo:", e);
        }

        // Fallback a listado general si no se obtuvo por ID
        if (!eq) {
          try {
            const allRes = await authFetch(`${API_BASE_URL}/equipos`);
            if (allRes.ok) {
              const allData = await allRes.json();
              eq = allData?.equipos?.find(e => e.id.toString() === equipoId.toString()) || null;
            }
          } catch (e) {
            console.error("Error fetching all equipos fallback:", e);
          }
        }

        if (isMounted && eq) {
          setEquipo(eq);
        }

        // 2. Fetch root ID if not loaded
        let currentRootId = rootFolderId;
        if (!currentRootId) {
          try {
            const rootRes = await authFetch(`${API_BASE_URL}/drive/root`);
            if (rootRes.ok) {
              const rootData = await rootRes.json();
              currentRootId = rootData?.root_id;
              if (isMounted) setRootFolderId(currentRootId);
            }
          } catch (e) {
            console.error("Error fetching root folder:", e);
          }
        }

        // 3. Fetch suggestions
        let sugData = null;
        try {
          const sugRes = await authFetch(`${API_BASE_URL}/drive/sugerir_carpetas?equipo_id=${equipoId}`);
          if (sugRes.ok) {
            sugData = await sugRes.json();
          }
        } catch (e) {
          console.error("Error fetching folder suggestions:", e);
        }

        if (isMounted) {
          setSelectedImages([]);
          setAnalisis(null);
          setHistorial2024(null);
          setInspeccion2026(null);
          setMostrarNuevaRevision(false);
          setIndicacionesPrevias("");
        }

        // Detectar una inspección guardada de la campaña actual.
        try {
          const actualRes = await authFetch(`${API_BASE_URL}/equipos/${equipoId}/inspeccion/${campaignYear}`);
          if (actualRes.ok && isMounted) {
            const actualData = await actualRes.json();
            setInspeccion2026(actualData);
          }
        } catch (actualErr) {
          console.error(`Error fetching ${campaign} inspection:`, actualErr);
        }

        // Fetch PGP 2024 history for display in the panel
        try {
          const histRes = await authFetch(`${API_BASE_URL}/equipos/${equipoId}/inspeccion/2024`);
          if (histRes.ok && isMounted) {
            const histData = await histRes.json();
            setHistorial2024(histData);
          }
        } catch (histErr) {
          console.error("Error fetching PGP 2024 history:", histErr);
        }

        // Cargar evidencia jerárquica clasificada y auto-posicionar en la subcarpeta del equipo con fotos
        let evData = null;
        try {
          evData = await fetchEvidencia(equipoId, false, campaign);
          if (evData && isMounted) {
            if (evData.fotos_campania?.length > 0) {
              setItems(prev => ({ ...prev, images: evData.fotos_campania }));
            }
            if (evData.seccion_recomendada_id) {
              const targetFolderId = evData.seccion_recomendada_id;
              setCurrentFolderId(targetFolderId);
              setFolderHistory([
                { id: currentRootId || 'root', name: 'Root' },
                { id: eq?.drive_folder_id || 'parent', name: eq?.nombre || 'Equipo' },
                { id: targetFolderId, name: evData.seccion_recomendada || 'Campaña' }
              ]);
              fetchContents(targetFolderId);
              return;
            }
          }
        } catch (evErr) {
          console.error("Error loading hierarchical evidence in initializeFolder:", evErr);
        }

        if (sugData?.sugerencias && sugData.sugerencias.length > 0) {
          if (isMounted) setSugerencias(sugData.sugerencias);
          const best = sugData.sugerencias[0];
          if (best.score >= 100) {
            if (isMounted) {
              setCurrentFolderId(best.id);
              setFolderHistory([{ id: currentRootId || 'root', name: 'Root' }, { id: best.id, name: best.name }]);
              fetchContents(best.id);
              setAutoDetected(best);
            }
            return;
          }
        }

        if (isMounted) {
          setSugerencias(sugData?.sugerencias || []);
          setAutoDetected(null);
          
          // Fallback to the PGP directory folder if no highly relevant suggestion is found
          const fallbackId = DRIVE_FALLBACK_FOLDER_ID;
          setCurrentFolderId(fallbackId);
          setFolderHistory([{ id: fallbackId, name: 'Inicio PGP' }]);
          fetchContents(fallbackId);
        }
      } catch (err) {
        console.error("Error initializing folder for equipo:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initializeFolder();
    return () => { isMounted = false; };
  }, [equipoId]);

  const navigateToFolder = (id, name) => {
    setCurrentFolderId(id);
    setFolderHistory(prev => [...prev, { id, name }]);
    fetchContents(id);
  };

  const goBack = () => {
    if (folderHistory.length > 1) {
      const newHistory = [...folderHistory];
      newHistory.pop();
      const parent = newHistory[newHistory.length - 1];
      setCurrentFolderId(parent.id);
      setFolderHistory(newHistory);
      fetchContents(parent.id);
    }
  };

  const toggleImage = (id) => {
    setSelectedImages(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const handleAnalizar = async () => {
    if (inspeccion2026 && !inspeccionCampaniaPendiente && !mostrarNuevaRevision) return;
    if (selectedImages.length === 0) return alert("Selecciona imágenes primero");
    setIsAnalyzing(true);

    // Obtener anotaciones locales de las imágenes seleccionadas para enviar a la IA
    const annotationsMap = {};
    selectedImages.forEach(imgId => {
      const saved = localStorage.getItem(`annotations_${imgId}`);
      if (saved) {
        try {
          annotationsMap[imgId] = JSON.parse(saved);
        } catch (e) {
          console.error("Error al parsear anotaciones para", imgId, e);
        }
      }
    });

    try {
      const res = await authFetch(`${API_BASE_URL}/ia/analizar`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ 
          equipo_id: equipoId, 
          image_drive_ids: selectedImages,
          indicaciones_previas: indicacionesPrevias,
          anotaciones: annotationsMap
        })
      });
      let data = {};
      try {
        data = await res.json();
      } catch (jsonErr) {
        const rawText = await res.text().catch(() => '');
        data = { detail: rawText || `Error HTTP ${res.status}: ${res.statusText}` };
      }
      if (!res.ok) {
        if (res.status === 401) {
          alert("Tu sesión ha expirado o se ha reiniciado el servidor. Por favor, vuelve a iniciar sesión.");
          localStorage.removeItem('auth_token');
          localStorage.removeItem('user_info');
          window.location.reload();
          return;
        }
        alert("Error del servidor: " + (data.detail || JSON.stringify(data)));
        setIsAnalyzing(false);
        return;
      }
      setSessionId(data.session_id);
      setAnalisis(data.analisis);
      setHistorial2024(data.historial_2024);
    } catch (e) {
      console.error(e);
      alert("Error al analizar: " + (e.message || 'Error de conexión'));
    }
    setIsAnalyzing(false);
  };

  const handleChat = async () => {
    if (!chatMessage.trim()) return;
    setIsAnalyzing(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/ia/chat`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ session_id: sessionId, mensaje: chatMessage })
      });
      const data = await res.json();
      setAnalisis(data.analisis);
      setChatMessage("");
    } catch (e) {
      console.error(e);
    }
    setIsAnalyzing(false);
  };

  const handleCrearCarpetaEquipo = async () => {
    if (!equipo) return;
    const parentFolder = folderHistory[folderHistory.length - 1];
    const parentId = parentFolder ? parentFolder.id : 'root';
    const folderName = equipo.nombre || equipo.equipo;
    
    setIsCreatingFolder(true);
    try {
      const res = await authFetch(`${API_BASE_URL}/drive/crear_carpeta`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          nombre: folderName,
          parent_id: parentId
        })
      });
      
      if (res.ok) {
        const data = await res.json();
        alert(`Carpeta '${folderName}' creada exitosamente.`);
        
        // Auto-select and navigate to the newly created folder
        const newFolderObj = { id: data.id, name: data.title };
        setCurrentFolderId(data.id);
        setFolderHistory([...folderHistory, newFolderObj]);
        fetchContents(data.id);
        setAutoDetected(newFolderObj);
        
        // Update suggestions list
        setSugerencias([{ id: data.id, name: data.title, score: 100 }]);
      } else {
        const errData = await res.json();
        alert('Error al crear carpeta: ' + (errData.detail || 'Desconocido'));
      }
    } catch (err) {
      console.error('Error creating folder:', err);
      alert('Error de red al crear carpeta');
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const handleGuardar = async (generarPdf = true) => {
    if (!analisis) return;
    if (inspeccion2026 && !window.confirm(`Ya existe una inspección ${campaniaActiva} para este equipo. ¿Deseas actualizarla con estos datos?`)) return;
    setIsSaving(true);

    // Obtener anotaciones locales de las imágenes seleccionadas para guardar en backend
    const annotationsMap = {};
    selectedImages.forEach(imgId => {
      const saved = localStorage.getItem(`annotations_${imgId}`);
      if (saved) {
        try {
          annotationsMap[imgId] = JSON.parse(saved);
        } catch (e) {
          console.error("Error al parsear anotaciones para", imgId, e);
        }
      }
    });
    
    // Compare original with edited values to see if there are any changes
    const changes = [];
    const origEstado = analisis.estado || "";
    const origDiagnostico = renderVal(analisis.diagnostico);
    const origAcciones = renderVal(analisis.acciones);
    const origRecomendaciones = renderVal(analisis.recomendaciones);

    if (origEstado !== editedEstado) {
      changes.push(`Estado: ${origEstado} -> ${editedEstado}`);
    }
    if (origDiagnostico !== editedDiagnostico) {
      changes.push(`Diagnóstico modificado`);
    }
    if (origAcciones !== editedAcciones) {
      changes.push(`Acciones modificadas`);
    }
    if (origRecomendaciones !== editedRecomendaciones) {
      changes.push(`Recomendaciones modificadas`);
    }

    let leccionAprendida = "";
    if (changes.length > 0) {
      leccionAprendida = `Equipo ${equipo?.nombre || 'equipo'}: ` + changes.join(', ');
    }

    const payload = {
      equipo_id: equipoId,
      session_id: sessionId,
      estado: editedEstado,
      acciones: editedAcciones,
      diagnostico: editedDiagnostico,
      recomendaciones: editedRecomendaciones,
      leccion_aprendida: leccionAprendida || null,
      image_drive_ids: selectedImages,
      generar_pdf: generarPdf,
      anotaciones: annotationsMap
    };

    if (typeof window !== 'undefined' && !navigator.onLine) {
      try {
        await guardarInspeccionOffline({ equipoId, payload });
        alert('⚡ Modo Offline: Inspección guardada localmente en tu teléfono. Se sincronizará automáticamente cuando recuperes la conexión.');
      } catch (err) {
        alert('Error guardando inspección offline: ' + err.message);
      }
      setIsSaving(false);
      return;
    }

    try {
      const res = await authFetch(`${API_BASE_URL}/ia/guardar`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        alert("Error del servidor al guardar: " + (data.detail || JSON.stringify(data)));
        setIsSaving(false);
        return;
      }

      if (data.inspeccion_id) {
        setInspeccionId(data.inspeccion_id);
      }
      setInspeccion2026({ estado: editedEstado, diagnostico: editedDiagnostico, acciones: editedAcciones, recomendaciones: editedRecomendaciones });

      if (generarPdf) {
        alert(`Guardado y PDF generado: ${data.pdf_status}`);
        if (data.inspeccion_id) {
           apiService.getEstadoReporte(data.inspeccion_id, token).then(setReportState);
        }
      } else {
        let msg = "Guardado exitoso en base de datos.";
        if (leccionAprendida) {
          msg += "\n\nSe ha registrado el aprendizaje en Drive.";
        }
        alert(msg);
        if (data.inspeccion_id) {
           apiService.getEstadoReporte(data.inspeccion_id, token).then(setReportState);
        }
      }
    } catch (e) {
      console.error(e);
      // Fallback offline si falla la conexión de red
      try {
        await guardarInspeccionOffline({ equipoId, payload });
        alert('⚡ Red inestable: La inspección se ha guardado localmente en tu celular. Podrás sincronizarla cuando vuelva la señal.');
      } catch (offlineErr) {
        alert("Error de red y no se pudo guardar localmente");
      }
    }
    setIsSaving(false);
  };

  const handleGenerarManual = async () => {
    if (!inspeccionId) return;
    try {
      await apiService.generarReporteManual(inspeccionId, token);
      setReportState({ ...reportState, estado_generacion: 'generando' });
      // Trigger actual generation via save
      handleGuardar(true); 
    } catch (err) {
      console.error(err);
      alert("Error al iniciar la generación: " + err.message);
    }
  };

  if (!equipoId) return <div className="glass-panel" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }}><h3>Selecciona un equipo</h3></div>;
  if (loading) return <div className="glass-panel">Cargando datos del equipo...</div>;

  return (
    <div className="glass-panel" style={{ height: '100%', display: 'flex', flexDirection: 'column', gap: '1rem', overflowY: 'auto' }}>
      <div style={{ borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>{equipo?.nombre || equipo?.equipo}</h2>
          <p style={{ margin: 0, color: 'var(--text-muted)' }}>
            {equipo?.area} - Número: {equipo?.numero} {equipo?.material ? `| Material: ${equipo.material}` : ''}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
          {onChangeTab && (
            <button
              type="button"
              onClick={() => onChangeTab('MANUAL')}
              className="btn btn-secondary"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '0.45rem 0.9rem',
                fontSize: '0.85rem',
                fontWeight: 600,
                borderRadius: '8px',
                cursor: 'pointer'
              }}
              title="Cambiar a modo de carga manual"
            >
              <span>✏️ Carga Manual</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCopilot(true)}
            className="btn"
            style={{
              background: 'linear-gradient(135deg, rgba(59, 130, 246, 0.2) 0%, rgba(139, 92, 246, 0.2) 100%)',
              border: '1px solid rgba(59, 130, 246, 0.5)',
              color: '#93c5fd',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.45rem 0.9rem',
              fontSize: '0.85rem',
              fontWeight: 600,
              borderRadius: '8px',
              cursor: 'pointer',
              boxShadow: '0 2px 8px rgba(59, 130, 246, 0.2)',
              transition: 'all 0.2s ease'
            }}
            title="Abrir Copiloto Técnico Gemini para este equipo"
          >
            <Sparkles size={16} color="#60a5fa" />
            <span>Copiloto IA</span>
          </button>
        </div>
      </div>

      <div className={`responsive-two-column-grid ${maximizedPanel ? 'maximized' : ''}`}>
        
        {/* Drive Browser */}
        {maximizedPanel !== 'ia' && (
          <div style={{
            backgroundColor: 'var(--bg-color)',
            padding: '1rem',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
            maxHeight: maximizedPanel === 'drive' ? '850px' : '600px',
            height: maximizedPanel === 'drive' ? '800px' : 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexShrink: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <h4 style={{ margin: 0 }}>Explorador de Drive</h4>
              {/* Contador de imágenes anotadas en el panel */}
              {(() => {
                let annotatedCount = 0;
                if (items.images) {
                  items.images.forEach(img => {
                    const saved = typeof window !== 'undefined' ? localStorage.getItem(`annotations_${img.id}`) : null;
                    if (saved) {
                      try {
                        const count = JSON.parse(saved).length;
                        if (count > 0) annotatedCount++;
                      } catch (e) {}
                    }
                  });
                }
                if (annotatedCount > 0) {
                  return (
                    <span style={{ fontSize: '0.75rem', color: 'var(--accent-primary)', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '3px' }}>
                      📝 {annotatedCount} {annotatedCount === 1 ? 'imagen anotada' : 'imágenes anotadas'}
                    </span>
                  );
                }
                return null;
              })()}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input type="file" ref={cameraInputRef} accept="image/*" capture="environment" style={{ display: 'none' }} onChange={handleCameraCapture} />
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="btn btn-secondary"
                  style={{ padding: '0.2rem 0.6rem', fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: '4px' }}
                  title="Tomar foto con la cámara del celular"
                >
                  📷 Cámara
                </button>
                {folderHistory.length > 1 && <button onClick={goBack} className="btn" style={{ padding: '0.2rem 0.5rem' }}>⬅ Atrás</button>}
                <button
                  type="button"
                  onClick={() => setMaximizedPanel(maximizedPanel === 'drive' ? null : 'drive')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    fontSize: '1.1rem',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '4px',
                    borderRadius: '4px',
                    transition: 'color 0.2s, background 0.2s',
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.color = 'var(--accent-primary)';
                    e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.color = 'var(--text-secondary)';
                    e.currentTarget.style.backgroundColor = 'transparent';
                  }}
                  title={maximizedPanel === 'drive' ? 'Minimizar' : 'Maximizar'}
                >
                  {maximizedPanel === 'drive' ? '🗗' : '🗖'}
                </button>
              </div>
            </div>

            {/* Scrollable content container */}
            <div style={{ overflowY: 'auto', flex: 1, paddingRight: '4px' }}>

              {/* RUTA JERÁRQUICA CONCATENADA (BREADCRUMB MULTI-NIVEL) */}
              {evidenciaData?.path_completo && (
                <div style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 10px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(2, 132, 199, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  fontSize: '0.73rem',
                  color: '#94a3b8',
                  marginBottom: '0.65rem',
                  overflowX: 'auto',
                  whiteSpace: 'nowrap'
                }}>
                  <span style={{ color: '#38bdf8', fontWeight: 600 }}>📍 Ubicación:</span>
                  <span style={{ color: '#f1f5f9', fontFamily: 'monospace' }}>
                    {evidenciaData.path_completo}
                  </span>
                </div>
              )}

              {/* BARRA DE CHIPS DE ACCESO DIRECTO POR UT */}
              <div style={{ 
                display: 'flex', 
                alignItems: 'center', 
                gap: '6px', 
                flexWrap: 'wrap', 
                marginBottom: '0.85rem',
                padding: '6px 8px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)'
              }}>
                {/* 1. Fotos Campaña Activa */}
                <button
                  type="button"
                  onClick={() => {
                    setActiveEvidenceChip('CAMPANIA');
                    if (evidenciaData?.fotos_campania && evidenciaData.fotos_campania.length > 0) {
                      setItems(prev => ({ ...prev, images: evidenciaData.fotos_campania }));
                    }
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: '700',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    backgroundColor: activeEvidenceChip === 'CAMPANIA' ? '#0284c7' : 'rgba(255,255,255,0.04)',
                    color: activeEvidenceChip === 'CAMPANIA' ? '#ffffff' : 'var(--text-secondary)',
                    border: activeEvidenceChip === 'CAMPANIA' ? '1px solid #38bdf8' : '1px solid rgba(255,255,255,0.08)',
                    transition: 'all 0.2s'
                  }}
                >
                  <span>📸 Fotos {campaniaActiva}</span>
                  <span style={{ 
                    fontSize: '0.7rem', 
                    padding: '1px 6px', 
                    borderRadius: '10px', 
                    backgroundColor: activeEvidenceChip === 'CAMPANIA' ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.1)',
                    color: activeEvidenceChip === 'CAMPANIA' ? '#e0f2fe' : 'inherit'
                  }}>
                    {evidenciaData?.resumen?.total_fotos_campania ?? (items.images?.length || 0)}
                  </span>
                </button>

                {/* 2. Planos y Documentación Técnica */}
                <button
                  type="button"
                  onClick={() => setActiveEvidenceChip('PLANOS')}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: '700',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    backgroundColor: activeEvidenceChip === 'PLANOS' ? '#0891b2' : 'rgba(255,255,255,0.04)',
                    color: activeEvidenceChip === 'PLANOS' ? '#ffffff' : 'var(--text-secondary)',
                    border: activeEvidenceChip === 'PLANOS' ? '1px solid #22d3ee' : '1px solid rgba(255,255,255,0.08)',
                    transition: 'all 0.2s'
                  }}
                >
                  <span>📐 Planos & Doc. Técnica</span>
                  <span style={{ 
                    fontSize: '0.7rem', 
                    padding: '1px 6px', 
                    borderRadius: '10px', 
                    backgroundColor: activeEvidenceChip === 'PLANOS' ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.1)',
                    color: activeEvidenceChip === 'PLANOS' ? '#cffafe' : 'inherit'
                  }}>
                    {evidenciaData?.resumen?.total_documentacion ?? 0}
                  </span>
                </button>

                {/* 3. Histórico de Campañas Anteriores */}
                <button
                  type="button"
                  onClick={() => setActiveEvidenceChip('HISTORICO')}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    fontSize: '0.78rem',
                    fontWeight: '700',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    backgroundColor: activeEvidenceChip === 'HISTORICO' ? '#7e22ce' : 'rgba(255,255,255,0.04)',
                    color: activeEvidenceChip === 'HISTORICO' ? '#ffffff' : 'var(--text-secondary)',
                    border: activeEvidenceChip === 'HISTORICO' ? '1px solid #c084fc' : '1px solid rgba(255,255,255,0.08)',
                    transition: 'all 0.2s'
                  }}
                >
                  <span>⏪ Histórico Referencia</span>
                  <span style={{ 
                    fontSize: '0.7rem', 
                    padding: '1px 6px', 
                    borderRadius: '10px', 
                    backgroundColor: activeEvidenceChip === 'HISTORICO' ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.1)',
                    color: activeEvidenceChip === 'HISTORICO' ? '#f3e8ff' : 'inherit'
                  }}>
                    {evidenciaData?.resumen?.total_historicos ?? 0}
                  </span>
                </button>

                {/* 4. Explorador Libre (Opcional) */}
                <button
                  type="button"
                  onClick={() => setActiveEvidenceChip('EXPLORADOR')}
                  style={{
                    padding: '5px 9px',
                    borderRadius: '6px',
                    fontSize: '0.75rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    backgroundColor: activeEvidenceChip === 'EXPLORADOR' ? 'rgba(255,255,255,0.15)' : 'transparent',
                    color: activeEvidenceChip === 'EXPLORADOR' ? '#ffffff' : 'var(--text-secondary)',
                    border: '1px solid rgba(255,255,255,0.08)'
                  }}
                  title="Ver árbol tradicional de carpetas"
                >
                  <span>📁 Explorador</span>
                </button>

                {/* 5. Refresco en tiempo real (Sellado del Algoritmo) */}
                <button
                  type="button"
                  onClick={() => fetchEvidencia(equipoId, true)}
                  disabled={isRefreshingEvidence}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    fontSize: '0.75rem',
                    fontWeight: '600',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    backgroundColor: 'rgba(255,255,255,0.04)',
                    color: isRefreshingEvidence ? 'var(--accent-primary)' : 'var(--text-secondary)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    marginLeft: 'auto'
                  }}
                  title="Detecta fotos o archivos recién subidos a Google Drive"
                >
                  <span>{isRefreshingEvidence ? '⏳' : '🔄'}</span>
                  <span>{isRefreshingEvidence ? 'Actualizando...' : 'Actualizar'}</span>
                </button>
              </div>

              {/* VISTA 1: PLANOS Y DOCUMENTACIÓN TÉCNICA */}
              {activeEvidenceChip === 'PLANOS' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {evidenciaData?.documentacion_tecnica?.length > 0 ? (
                    evidenciaData.documentacion_tecnica.map((doc) => (
                      <div 
                        key={doc.id} 
                        style={{
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor: 'rgba(255,255,255,0.03)',
                          border: '1px solid rgba(255,255,255,0.08)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          transition: 'background 0.2s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(56, 189, 248, 0.08)'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.03)'}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <span style={{ fontSize: '1.5rem' }}>{doc.es_plano ? '📐' : '📄'}</span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'white', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {doc.name}
                            </div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                              {doc.es_plano ? 'Plano / Diagrama Isométrico' : 'Especificación Técnica'} · {(doc.size / 1024).toFixed(1)} KB
                            </div>
                          </div>
                        </div>
                        <a
                          href={`https://drive.google.com/file/d/${doc.id}/view`}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            padding: '4px 10px',
                            borderRadius: '5px',
                            fontSize: '0.75rem',
                            fontWeight: 600,
                            backgroundColor: 'rgba(56, 189, 248, 0.15)',
                            color: '#38bdf8',
                            border: '1px solid rgba(56, 189, 248, 0.3)',
                            textDecoration: 'none',
                            whiteSpace: 'nowrap'
                          }}
                        >
                          Abrir Plano ↗
                        </a>
                      </div>
                    ))
                  ) : (
                    <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                      <span style={{ fontSize: '2rem', display: 'block', marginBottom: '8px' }}>📐</span>
                      No se registran planos cargados en la carpeta técnica de esta UT.
                    </div>
                  )}
                </div>
              )}

              {/* VISTA 2: HISTÓRICO DE REFERENCIA */}
              {activeEvidenceChip === 'HISTORICO' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {evidenciaData?.fotos_historico && Object.keys(evidenciaData.fotos_historico).length > 0 ? (
                    Object.entries(evidenciaData.fotos_historico).map(([campaniaNombre, fotos]) => (
                      <div key={campaniaNombre} style={{ borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '12px' }}>
                        <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#c084fc', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>📅 {campaniaNombre}</span>
                          <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>({fotos.length} fotos)</span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '8px' }}>
                          {fotos.map(f => (
                            <div
                              key={f.id}
                              onClick={() => setPreviewImage(f)}
                              style={{
                                height: '95px',
                                borderRadius: '6px',
                                overflow: 'hidden',
                                border: '1px solid rgba(255,255,255,0.1)',
                                position: 'relative',
                                cursor: 'pointer',
                                backgroundColor: 'rgba(0,0,0,0.3)'
                              }}
                              title={f.name}
                            >
                              <img
                                src={f.thumbnail || `${API_BASE_URL}/drive/imagen/${f.id}?token=${activeToken}&thumb=true`}
                                alt={f.name}
                                loading="lazy"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                      <span style={{ fontSize: '2rem', display: 'block', marginBottom: '8px' }}>⏪</span>
                      No se registran fotos históricas de años anteriores para esta UT.
                    </div>
                  )}
                </div>
              )}

              {/* VISTA 3: EXPLORADOR TRADICIONAL DE CARPETAS */}
              {activeEvidenceChip === 'EXPLORADOR' && (
                <>
                  <div style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '0.75rem',
                    color: 'var(--text-secondary)',
                    marginBottom: '0.75rem',
                    backgroundColor: 'rgba(255,255,255,0.02)',
                    padding: '4px 8px',
                    borderRadius: '4px'
                  }}>
                    {folderHistory.map((folder, idx) => (
                      <span key={`${folder.id || 'folder'}-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {idx > 0 && <span>&gt;</span>}
                        <span style={{
                          color: idx === folderHistory.length - 1 ? 'var(--accent-primary)' : 'var(--text-secondary)',
                          fontWeight: idx === folderHistory.length - 1 ? '600' : 'normal'
                        }}>
                          {folder.name}
                        </span>
                      </span>
                    ))}
                  </div>

                  {sugerencias.length > 0 && (
                    <div style={{ marginBottom: '1rem', padding: '0.8rem', backgroundColor: 'rgba(14, 165, 233, 0.1)', border: '1px solid rgba(14, 165, 233, 0.3)', borderRadius: '6px' }}>
                      <h5 style={{ margin: '0 0 0.4rem 0', color: 'var(--accent-primary)', fontSize: '0.85rem' }}>
                        🔍 Carpetas sugeridas para este equipo:
                      </h5>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                        {sugerencias.map((sug, sIdx) => (
                          <div 
                            key={`${sug.id || 'sug'}-${sIdx}`} 
                            onClick={() => {
                              setCurrentFolderId(sug.id);
                              setFolderHistory([{ id: 'root', name: 'Root' }, { id: sug.id, name: sug.name }]);
                              fetchContents(sug.id);
                              setAutoDetected(sug);
                            }}
                            style={{ 
                              fontSize: '0.8rem', 
                              cursor: 'pointer', 
                              padding: '0.3rem 0.5rem', 
                              borderRadius: '4px',
                              backgroundColor: autoDetected?.id === sug.id ? 'rgba(14, 165, 233, 0.2)' : 'rgba(255,255,255,0.03)',
                              border: autoDetected?.id === sug.id ? '1px solid var(--accent-primary)' : '1px solid transparent',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              color: 'white'
                            }}
                          >
                            <span>📁 {sug.name}</span>
                            <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                              {autoDetected?.id === sug.id ? 'Seleccionada' : 'Relevancia: Alta'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <ul style={{ listStyle: 'none', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.3rem', marginBottom: '1rem' }}>
                    {items.folders && Object.entries(items.folders).map(([name, id], fIdx) => (
                      <li 
                        key={`${id}-${name}-${fIdx}`} 
                        onClick={() => navigateToFolder(id, name)} 
                        style={{ 
                          padding: '0.6rem 0.8rem', 
                          cursor: 'pointer', 
                          borderBottom: '1px solid rgba(255,255,255,0.05)', 
                          display: 'flex', 
                          alignItems: 'center', 
                          gap: '0.8rem',
                          borderRadius: '6px'
                        }}
                      >
                        <span style={{ fontSize: '1.2rem' }}>📁</span>
                        <span style={{ fontWeight: 500, fontSize: '0.85rem' }}>{name}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {/* VISTA 4: FOTOS DE CAMPAÑA (POR DEFECTO) */}
              {(activeEvidenceChip === 'CAMPANIA' || activeEvidenceChip === 'EXPLORADOR') && (
                <>
                  {/* SUB-SECCIONES DETECTADAS EN CAMPAÑA (Ej: Succión 431-433 / Impulsión 431-433) */}
                  {activeEvidenceChip === 'CAMPANIA' && evidenciaData?.secciones_campania?.length > 1 && (
                    <div style={{
                      display: 'flex',
                      gap: '5px',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      padding: '6px 8px',
                      backgroundColor: 'rgba(15, 23, 42, 0.6)',
                      borderRadius: '6px',
                      border: '1px solid rgba(255, 255, 255, 0.06)',
                      marginBottom: '1rem'
                    }}>
                      <span style={{ fontSize: '0.7rem', color: '#94a3b8', fontWeight: 600 }}>Sub-sección:</span>
                      <button
                        type="button"
                        onClick={() => setSelectedSubSeccion('todas')}
                        style={{
                          padding: '3px 8px',
                          borderRadius: '4px',
                          fontSize: '0.7rem',
                          fontWeight: selectedSubSeccion === 'todas' ? 700 : 500,
                          cursor: 'pointer',
                          backgroundColor: selectedSubSeccion === 'todas' ? '#334155' : 'transparent',
                          color: selectedSubSeccion === 'todas' ? '#ffffff' : '#94a3b8',
                          border: selectedSubSeccion === 'todas' ? '1px solid #64748b' : '1px solid transparent'
                        }}
                      >
                        Ver Todas ({evidenciaData.fotos_campania?.length || 0})
                      </button>
                      {evidenciaData.secciones_campania.map(sec => {
                        const isRec = sec.nombre === evidenciaData.seccion_recomendada;
                        const isActive = selectedSubSeccion === sec.nombre;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            onClick={() => setSelectedSubSeccion(sec.nombre)}
                            style={{
                              padding: '3px 8px',
                              borderRadius: '4px',
                              fontSize: '0.7rem',
                              fontWeight: isActive ? 700 : 500,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              backgroundColor: isActive 
                                ? '#059669' 
                                : isRec 
                                ? 'rgba(5, 150, 105, 0.15)' 
                                : 'transparent',
                              color: isActive 
                                ? '#ffffff' 
                                : isRec 
                                ? '#6ee7b7' 
                                : '#94a3b8',
                              border: isActive 
                                ? '1px solid #34d399' 
                                : isRec 
                                ? '1px solid rgba(16, 185, 129, 0.4)' 
                                : '1px solid transparent'
                            }}
                          >
                            <span>{sec.nombre}</span>
                            <span style={{ 
                              fontSize: '0.65rem', 
                              padding: '1px 4px', 
                              borderRadius: '3px', 
                              backgroundColor: 'rgba(0,0,0,0.3)',
                              color: isActive ? '#d1fae5' : '#cbd5e1'
                            }}>
                              {sec.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {activeEvidenceChip === 'CAMPANIA' && fotosCampaniaFiltradas.length === 0 && (
                    <div style={{
                      padding: '1.5rem',
                      borderRadius: '8px',
                      backgroundColor: 'rgba(14, 165, 233, 0.05)',
                      border: '1px dashed rgba(14, 165, 233, 0.25)',
                      textAlign: 'center',
                      color: 'var(--text-secondary)',
                      fontSize: '0.82rem',
                      marginBottom: '1rem'
                    }}>
                      <span style={{ fontSize: '1.8rem', display: 'block', marginBottom: '6px' }}>📷</span>
                      <span>Aún no hay fotos registradas en <strong>{campaniaActiva}</strong> para esta UT.</span>
                      <div style={{ marginTop: '8px' }}>
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          style={{
                            padding: '4px 10px',
                            fontSize: '0.78rem',
                            fontWeight: 600,
                            borderRadius: '6px',
                            backgroundColor: 'var(--accent-primary)',
                            color: '#000',
                            border: 'none',
                            cursor: 'pointer'
                          }}
                        >
                          Tomar o subir foto ahora
                        </button>
                      </div>
                    </div>
                  )}

                  <ul style={{ listStyle: 'none', padding: 0, display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                    {(activeEvidenceChip === 'CAMPANIA' ? fotosCampaniaFiltradas : (items.images || [])).map((img, imgIdx) => (

              <li 
                key={`${img.id}-${imgIdx}`} 
                style={{ 
                  padding: '0.8rem', 
                  borderBottom: '1px solid rgba(255,255,255,0.05)', 
                  display: 'flex', 
                  alignItems: 'center', 
                  gap: '1rem',
                  transition: 'background 0.2s',
                  borderRadius: '6px',
                  cursor: 'pointer'
                }}
                onClick={() => toggleImage(img.id)}
                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.03)'}
                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <input 
                  type="checkbox" 
                  checked={selectedImages.includes(img.id)} 
                  onChange={(e) => {
                    e.stopPropagation();
                    toggleImage(img.id);
                  }} 
                  style={{ width: 'auto', cursor: 'pointer' }}
                />
                <div 
                  style={{ 
                    position: 'relative', 
                    width: '120px', 
                    height: '120px', 
                    borderRadius: '8px', 
                    overflow: 'hidden', 
                    border: '1px solid rgba(255,255,255,0.15)', 
                    backgroundColor: 'rgba(0,0,0,0.2)', 
                    flexShrink: 0,
                    cursor: 'zoom-in'
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setPreviewImage(img);
                  }}
                  title="Doble clic para ver en tamaño grande / Pantalla completa"
                >
                  {activeToken ? (
                    <img 
                      key={`${img.id}-${activeToken}`}
                      src={img.thumbnail || `${API_BASE_URL}/drive/imagen/${img.id}?token=${activeToken}&thumb=true`} 
                      alt={img.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      style={{ width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.2s' }}
                      onError={(e) => {
                        const fallbackUrl = `${API_BASE_URL}/drive/imagen/${img.id}?token=${activeToken}`;
                        if (e.currentTarget.src !== fallbackUrl) {
                          e.currentTarget.src = fallbackUrl;
                        } else {
                          e.currentTarget.style.opacity = '0.5';
                        }
                      }}
                      onLoad={(e) => {
                        e.currentTarget.style.opacity = '1';
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.06)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
                    />
                  ) : null}
                  <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2rem', zIndex: -1 }}>
                    🖼️
                  </div>
                  {/* Badge flotante de zoom en la esquina */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreviewImage(img);
                    }}
                    style={{
                      position: 'absolute',
                      right: '4px',
                      bottom: '4px',
                      backgroundColor: 'rgba(15, 23, 42, 0.75)',
                      border: '1px solid rgba(255,255,255,0.2)',
                      borderRadius: '4px',
                      padding: '2px 5px',
                      fontSize: '0.7rem',
                      color: 'white',
                      cursor: 'pointer',
                      backdropFilter: 'blur(4px)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '2px'
                    }}
                    title="Maximizar foto"
                  >
                    🔍 Zoom
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem', flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <span 
                      style={{ fontWeight: 500, fontSize: '0.9rem', color: selectedImages.includes(img.id) ? 'var(--accent-primary)' : 'var(--text-primary)', cursor: 'pointer' }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setPreviewImage(img);
                      }}
                      title="Doble clic para ver en tamaño grande"
                    >
                      {img.name}
                    </span>
                    {/* Badge de anotaciones */}
                    {(() => {
                      const saved = typeof window !== 'undefined' ? localStorage.getItem(`annotations_${img.id}`) : null;
                      if (saved) {
                        try {
                          const count = JSON.parse(saved).length;
                          if (count > 0) {
                            return (
                              <span style={{
                                fontSize: '0.7rem',
                                color: 'var(--accent-primary)',
                                backgroundColor: 'rgba(0, 200, 215, 0.1)',
                                border: '1px solid var(--accent-primary)',
                                padding: '1px 5px',
                                borderRadius: '4px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '2px'
                              }} title={`${count} anotación(es)`}>
                                📝 {count}
                              </span>
                            );
                          }
                        } catch (e) {}
                      }
                      return null;
                    })()}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginTop: '0.2rem' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                      {(img.size / 1024).toFixed(1)} KB
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewImage(img);
                        }}
                        className="btn btn-secondary"
                        style={{
                          padding: '0.25rem 0.6rem',
                          fontSize: '0.75rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}
                        title="Ver foto en tamaño grande / Pantalla completa"
                      >
                        🔍 Ver
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setAnnotatingImage(img);
                        }}
                        className="btn"
                        style={{
                          padding: '0.25rem 0.6rem',
                          fontSize: '0.75rem',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '3px',
                          border: '1px solid rgba(255, 255, 255, 0.15)',
                          backgroundColor: 'rgba(255, 255, 255, 0.03)',
                          borderRadius: '4px',
                          cursor: 'pointer'
                        }}
                        onMouseEnter={(btn) => {
                          btn.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
                          btn.currentTarget.style.borderColor = 'var(--accent-primary)';
                        }}
                        onMouseLeave={(btn) => {
                          btn.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.03)';
                          btn.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.15)';
                        }}
                      >
                        ✏️ Anotar
                      </button>
                    </div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
                </>
              )}
            </div>
          </div>
        )}

        {/* IA Panel */}
        {maximizedPanel !== 'drive' && (
          <div style={{
            backgroundColor: 'var(--bg-color)',
            padding: '1rem',
            borderRadius: '8px',
            display: 'flex',
            flexDirection: 'column',
            maxHeight: maximizedPanel === 'ia' ? '850px' : '600px',
            height: maximizedPanel === 'ia' ? '800px' : 'auto'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexShrink: 0 }}>
              <h4 style={{ margin: 0 }}>Análisis con Gemini</h4>
              <button
                type="button"
                onClick={() => setMaximizedPanel(maximizedPanel === 'ia' ? null : 'ia')}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  fontSize: '1.1rem',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '4px',
                  borderRadius: '4px',
                  transition: 'color 0.2s, background 0.2s',
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.color = 'var(--accent-primary)';
                  e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.05)';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.color = 'var(--text-secondary)';
                  e.currentTarget.style.backgroundColor = 'transparent';
                }}
                title={maximizedPanel === 'ia' ? 'Minimizar' : 'Maximizar'}
              >
                {maximizedPanel === 'ia' ? '🗗' : '🗖'}
              </button>
            </div>

            {/* Scrollable content container */}
            <div style={{ overflowY: 'auto', flex: 1, paddingRight: '4px' }}>
              
              {!analisis ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', flex: 1, justifyContent: 'flex-start' }}>

              {inspeccion2026 && !mostrarNuevaRevision && (
                <div style={{ padding: '1rem', backgroundColor: 'rgba(245, 158, 11, 0.08)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  <strong style={{ color: '#fbbf24' }}>{inspeccionCampaniaPendiente ? `${campaniaActiva}: inspección pendiente` : `Ya existe una revisión ${campaniaActiva}`}</strong>
                  {inspeccionCampaniaPendiente ? (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>Este registro aún no tiene una evaluación técnica validada. El texto que contiene no se mostrará ni cargará como diagnóstico actual mientras siga pendiente.</div>
                  ) : (
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                      <div><strong>Estado:</strong> {renderVal(inspeccion2026.estado) || 'Sin estado'}</div>
                      <div><strong>Diagnóstico:</strong> {renderVal(inspeccion2026.diagnostico) || 'Sin diagnóstico'}</div>
                      <div><strong>Recomendaciones:</strong> {renderVal(inspeccion2026.recomendaciones) || 'Sin recomendaciones'}</div>
                    </div>
                  )}
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>{inspeccionCampaniaPendiente ? 'Inicia la inspección con evidencia actual para completar este equipo.' : 'Puedes cargar esta revisión para continuarla o iniciar un nuevo análisis con las fotos y datos actuales. Guardar una propuesta nueva actualizará este registro.'}</div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    {!inspeccionCampaniaPendiente && <button type="button" className="btn btn-secondary" onClick={() => { setAnalisis(inspeccion2026); setInspeccionId(inspeccion2026.id || null); setSelectedImages(inspeccion2026.image_drive_ids || []); }}>Cargar revisión guardada</button>}
                    <button type="button" className="btn btn-primary" onClick={async () => {
                      setMostrarNuevaRevision(true);
                      const evidenciaActual = await fetchEvidencia(equipoId, true, campaniaActiva);
                      setSelectedImages((evidenciaActual?.fotos_campania || []).map(foto => foto.id));
                    }}>Nueva revisión con datos actuales</button>
                  </div>
                </div>
              )}
              
              {/* Box de Historial PGP 2024 previo al análisis */}
              {historial2024 ? (
                <div style={{
                  padding: '1rem',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  borderRadius: '8px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.65rem',
                  textAlign: 'left',
                  boxShadow: '0 4px 20px rgba(0, 0, 0, 0.2)',
                  backdropFilter: 'blur(10px)',
                  marginBottom: '0.5rem'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255, 255, 255, 0.08)', paddingBottom: '0.4rem', marginBottom: '0.1rem' }}>
                    <span style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--accent-primary)', textTransform: 'uppercase', letterSpacing: '0.5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      📋 Historial PGP 2024
                    </span>
                    <span style={{
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      backgroundColor: historial2024.estado === 'CRITICO' ? 'rgba(239, 68, 68, 0.15)' : historial2024.estado === 'REGULAR' ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                      color: historial2024.estado === 'CRITICO' ? '#fca5a5' : historial2024.estado === 'REGULAR' ? '#fcd34d' : '#a7f3d0',
                      border: `1px solid ${historial2024.estado === 'CRITICO' ? 'rgba(239, 68, 68, 0.3)' : historial2024.estado === 'REGULAR' ? 'rgba(245, 158, 11, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
                      padding: '2px 8px',
                      borderRadius: '4px'
                    }}>
                      {historial2024.estado}
                    </span>
                  </div>
                  <div>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>Diagnóstico Anterior:</span>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-primary)', lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>
                      {renderVal(historial2024.diagnostico) || 'Sin diagnóstico previo registrado.'}
                    </p>
                  </div>
                  <div>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', display: 'block', fontWeight: 600 }}>Recomendaciones Anteriores:</span>
                    <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-primary)', lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>
                      {renderVal(historial2024.recomendaciones) || 'Sin recomendaciones previas registradas.'}
                    </p>
                  </div>
                </div>
              ) : (
                <div style={{
                  padding: '0.85rem',
                  backgroundColor: 'rgba(255, 255, 255, 0.01)',
                  border: '1px dashed rgba(255, 255, 255, 0.08)',
                  borderRadius: '8px',
                  textAlign: 'center',
                  color: 'var(--text-muted)',
                  fontSize: '0.8rem',
                  marginBottom: '0.5rem'
                }}>
                  ℹ️ Sin datos históricos registrados del PGP 2024.
                </div>
              )}

              <p style={{ color: 'var(--text-muted)', margin: '0.5rem 0 0 0', textAlign: 'center', fontSize: '0.85rem' }}>
                {inspeccionCampaniaPendiente ? `La inspección ${campaniaActiva} está pendiente. Selecciona las fotos actuales y analiza con IA.` : 'Selecciona imágenes del Drive y presiona el botón.'}
              </p>
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem', textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                    Indicaciones previas para la IA (Opcional):
                  </label>
                  <VoiceDictationButton
                    onTranscript={(txt) => setIndicacionesPrevias(txt)}
                    initialValue={indicacionesPrevias}
                    placeholder="Dictar voz"
                  />
                </div>
                <textarea
                  ref={indicacionesRef}
                  value={indicacionesPrevias}
                  onChange={(e) => {
                    setIndicacionesPrevias(e.target.value);
                    adjustTextarea(indicacionesRef.current, 80);
                  }}
                  placeholder="Ej: Prestar atención a fisuras en el soporte o desgaste en pernos..."
                  style={{
                    width: '100%',
                    padding: '0.6rem',
                    borderRadius: '6px',
                    border: '1px solid rgba(255,255,255,0.15)',
                    backgroundColor: 'rgba(0,0,0,0.2)',
                    color: 'white',
                    fontSize: '0.85rem',
                    outline: 'none',
                    transition: 'border-color 0.2s',
                    overflowY: 'hidden',
                    resize: 'none',
                    minHeight: '80px'
                  }}
                  onFocus={(e) => e.target.style.borderColor = 'var(--accent-primary)'}
                  onBlur={(e) => e.target.style.borderColor = 'rgba(255,255,255,0.15)'}
                />
              </div>

              {isAnalyzing ? (
                <div className="loading-container">
                  <div className="spinner"></div>
                  <div style={{ textAlign: 'center' }}>
                    <p style={{ color: 'white', fontWeight: 500, margin: '0 0 0.5rem 0', fontSize: '0.95rem' }}>
                      Generando análisis con IA...
                    </p>
                    <p style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', margin: 0 }}>
                      Evaluando imágenes y consolidando recomendaciones para {campaniaActiva}
                    </p>
                  </div>
                  <div className="loading-bar-wrapper">
                    <div className="loading-bar-progress"></div>
                  </div>
                </div>
              ) : (
                <button 
                  onClick={handleAnalizar} 
                  disabled={Boolean(inspeccion2026 && !inspeccionCampaniaPendiente && !mostrarNuevaRevision)}
                  className="btn btn-primary" 
                  style={{ width: '100%', marginTop: '0.5rem' }}
                >
                  {inspeccion2026 && !inspeccionCampaniaPendiente && !mostrarNuevaRevision ? `Elige cómo continuar con ${campaniaActiva}` : 'Iniciar Análisis IA'}
                </button>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {historial2024 && (
                <div style={{ padding: '0.8rem', backgroundColor: 'rgba(255,255,255,0.05)', borderRadius: '6px' }}>
                  <h5 style={{ margin: '0 0 0.5rem 0', color: 'var(--text-muted)' }}>Historial 2024</h5>
                  <p style={{ margin: 0, fontSize: '0.85rem' }}><strong>Estado:</strong> {renderVal(historial2024.estado)}</p>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.85rem' }}><strong>Diagnóstico:</strong> {renderVal(historial2024.diagnostico)}</p>
                </div>
              )}

              <div style={{ padding: '0.8rem', backgroundColor: 'rgba(0, 200, 215, 0.05)', border: '1px solid var(--accent-primary)', borderRadius: '6px', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                <h5 style={{ margin: 0, color: 'var(--accent-primary)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Propuesta Gemini ({campaniaActiva})</span>
                  <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 'normal' }}>Editable antes de guardar</span>
                </h5>
                
                <div>
                  <label style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-secondary)' }}>Estado Recomendado:</label>
                  <select
                    value={editedEstado}
                    onChange={(e) => setEditedEstado(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.5rem',
                      borderRadius: '6px',
                      border: '1px solid rgba(255,255,255,0.15)',
                      backgroundColor: 'rgba(15, 23, 42, 0.95)',
                      color: 'white',
                      fontSize: '0.85rem',
                      outline: 'none',
                      marginTop: '0.2rem',
                      fontFamily: 'inherit',
                      cursor: 'pointer'
                    }}
                  >
                    <option value="BUENO">BUENO</option>
                    <option value="REGULAR">REGULAR</option>
                    <option value="CRITICO">CRITICO</option>
                    <option value="FUERA DE RUTA">FUERA DE RUTA</option>
                  </select>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-secondary)' }}>Diagnóstico:</label>
                    <VoiceDictationButton
                      onTranscript={(txt) => setEditedDiagnostico(txt)}
                      initialValue={editedDiagnostico}
                      placeholder="Dictar"
                    />
                  </div>
                  <textarea
                    ref={diagnosticoRef}
                    value={editedDiagnostico}
                    onChange={(e) => {
                      setEditedDiagnostico(e.target.value);
                      adjustTextarea(diagnosticoRef.current, 90);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.5rem',
                      borderRadius: '6px',
                      border: '1px solid rgba(255,255,255,0.15)',
                      backgroundColor: 'rgba(0,0,0,0.2)',
                      color: 'white',
                      fontSize: '0.85rem',
                      outline: 'none',
                      marginTop: '0.2rem',
                      fontFamily: 'inherit',
                      overflowY: 'hidden',
                      resize: 'none',
                      minHeight: '90px'
                    }}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-secondary)' }}>Acciones:</label>
                    <VoiceDictationButton
                      onTranscript={(txt) => setEditedAcciones(txt)}
                      initialValue={editedAcciones}
                      placeholder="Dictar"
                    />
                  </div>
                  <textarea
                    ref={accionesRef}
                    value={editedAcciones}
                    onChange={(e) => {
                      setEditedAcciones(e.target.value);
                      adjustTextarea(accionesRef.current, 80);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.5rem',
                      borderRadius: '6px',
                      border: '1px solid rgba(255,255,255,0.15)',
                      backgroundColor: 'rgba(0,0,0,0.2)',
                      color: 'white',
                      fontSize: '0.85rem',
                      outline: 'none',
                      marginTop: '0.2rem',
                      fontFamily: 'inherit',
                      overflowY: 'hidden',
                      resize: 'none',
                      minHeight: '80px'
                    }}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <label style={{ fontSize: '0.8rem', fontWeight: 'bold', color: 'var(--text-secondary)' }}>Recomendaciones ({campaniaActiva}):</label>
                    <VoiceDictationButton
                      onTranscript={(txt) => setEditedRecomendaciones(txt)}
                      initialValue={editedRecomendaciones}
                      placeholder="Dictar"
                    />
                  </div>
                  <textarea
                    ref={recomendacionesRef}
                    value={editedRecomendaciones}
                    onChange={(e) => {
                      setEditedRecomendaciones(e.target.value);
                      adjustTextarea(recomendacionesRef.current, 100);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.5rem',
                      borderRadius: '6px',
                      border: '1px solid rgba(255,255,255,0.15)',
                      backgroundColor: 'rgba(0,0,0,0.2)',
                      color: 'white',
                      fontSize: '0.85rem',
                      outline: 'none',
                      marginTop: '0.2rem',
                      fontFamily: 'inherit',
                      overflowY: 'hidden',
                      resize: 'none',
                      minHeight: '100px'
                    }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <input 
                  type="text" 
                  value={chatMessage} 
                  onChange={e => setChatMessage(e.target.value)} 
                  placeholder="Corrige a la IA (ej. 'El estado es REGULAR')" 
                  style={{ flex: 1, padding: '0.5rem', borderRadius: '4px', border: '1px solid rgba(255,255,255,0.2)', backgroundColor: 'transparent', color: 'white' }}
                />
                <button onClick={handleChat} disabled={isAnalyzing} className="btn btn-secondary">
                  {isAnalyzing ? 'Enviando...' : 'Enviar'}
                </button>
              </div>

              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem' }}>
                <button onClick={() => handleGuardar(false)} disabled={isSaving} className="btn btn-secondary" style={{ flex: 1 }}>
                  {isSaving ? 'Guardando en BD...' : 'Guardar en BD'}
                </button>
                <button onClick={() => handleGuardar(true)} disabled={isSaving} className="btn btn-primary" style={{ flex: 1 }}>
                  {isSaving ? 'Generando PDF...' : 'Guardar PDF'}
                </button>
              </div>

              {/* Seccion Acciones de Reporte */}
              {inspeccionId && reportState && (
                <div style={{ marginTop: '1.5rem', padding: '1rem', backgroundColor: 'rgba(0,0,0,0.2)', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.1)' }}>
                  <h5 style={{ margin: '0 0 1rem 0', color: 'var(--text-primary)', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '0.5rem' }}>
                    Acciones de Reporte
                  </h5>
                  
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>Estado:</span>
                        {reportState.estado_generacion === 'pendiente' && <span style={{ color: '#facc15', fontSize: '0.9rem' }}>⏳ Pendiente</span>}
                        {reportState.estado_generacion === 'generando' && <span style={{ color: '#38bdf8', fontSize: '0.9rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}><div className="spinner" style={{width: '14px', height: '14px', borderTopColor: '#38bdf8'}}></div> Generando...</span>}
                        {reportState.estado_generacion === 'completado' && <span style={{ color: '#10b981', fontSize: '0.9rem' }}>✅ Completado</span>}
                        {reportState.estado_generacion === 'error' && <span style={{ color: '#ef4444', fontSize: '0.9rem' }}>❌ Error</span>}
                      </div>

                      {reportState.estado_generacion === 'pendiente' && (
                        <button onClick={handleGenerarManual} className="btn btn-primary" style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem' }}>
                          Generar Reporte
                        </button>
                      )}
                      
                      {reportState.estado_generacion === 'error' && (
                        <button onClick={handleGenerarManual} className="btn btn-primary" style={{ padding: '0.3rem 0.8rem', fontSize: '0.8rem', backgroundColor: '#ef4444', borderColor: '#ef4444' }}>
                          Reintentar
                        </button>
                      )}
                    </div>

                    {reportState.estado_generacion === 'error' && reportState.error_generacion && (
                      <div style={{ padding: '0.5rem', backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', borderRadius: '4px', fontSize: '0.8rem', color: '#fca5a5' }}>
                        <strong>Detalle del error:</strong> {reportState.error_generacion}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      {reportState.estado_generacion === 'completado' && (
                        <>
                          <button onClick={() => alert('Para descargar, abre el archivo en Drive usando el botón contiguo y utiliza la opción de descarga de Google Drive.')} className="btn btn-secondary" style={{ flex: 1, padding: '0.4rem', fontSize: '0.85rem' }}>
                            Descargar PDF
                          </button>
                          {reportState.drive_file_id && (
                            <a href={`https://drive.google.com/file/d/${reportState.drive_file_id}/view`} target="_blank" rel="noopener noreferrer" className="btn btn-primary" style={{ flex: 1, padding: '0.4rem', fontSize: '0.85rem', textAlign: 'center', textDecoration: 'none' }}>
                              Ver en Drive
                            </a>
                          )}
                        </>
                      )}
                      <button onClick={() => setShowHistoryModal(true)} className="btn btn-secondary" style={{ flex: 1, padding: '0.4rem', fontSize: '0.85rem' }}>
                        Ver versiones
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
            </div>
          </div>
        )}
      </div>
      
      {showHistoryModal && inspeccionId && (
        <VersionHistoryModal 
          inspeccionId={inspeccionId} 
          onClose={() => setShowHistoryModal(false)} 
        />
      )}

      {annotatingImage && (
        <AnnotationModal
          image={annotatingImage}
          token={token}
          equipoId={equipoId}
          onClose={() => setAnnotatingImage(null)}
          onSave={() => setAnnotationsRefreshKey(prev => prev + 1)}
        />
      )}

      {previewImage && (
        <ImageViewerModal
          image={previewImage}
          images={activeEvidenceChip === 'CAMPANIA' && fotosCampaniaFiltradas.length > 0 ? fotosCampaniaFiltradas : (items.images || [])}
          token={token}
          onClose={() => setPreviewImage(null)}
          isSelected={selectedImages.includes(previewImage.id)}
          onSelectImage={(id) => toggleImage(id)}
          onOpenAnnotator={(img) => setAnnotatingImage(img)}
        />
      )}

      {equipo && (
        <EquipoCopilotDrawer
          isOpen={showCopilot}
          onClose={() => setShowCopilot(false)}
          equipo={equipo}
          onApplyDiagnostico={(texto) => setEditedDiagnostico(texto)}
          onApplyRecomendaciones={(texto) => setEditedRecomendaciones(texto)}
        />
      )}
    </div>
  );
}
