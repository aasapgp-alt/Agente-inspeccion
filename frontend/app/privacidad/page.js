// Política de privacidad pública (requerida por la pantalla de consentimiento OAuth de Google).
export const metadata = {
  title: 'Política de privacidad - Inspector PGP'
};

export default function PrivacidadPage() {
  return (
    <main className="max-w-2xl mx-auto px-6 py-12 space-y-6">
      <h1 className="text-2xl font-extrabold text-sky-400">Política de privacidad</h1>
      <p className="text-sm text-slate-400">Inspector PGP · Última actualización: diciembre de 2026</p>

      <section className="space-y-2 text-sm text-slate-300 leading-relaxed">
        <p>
          Inspector PGP es una herramienta interna para registrar inspecciones de equipos industriales
          durante las Paradas Generales de Planta. Solo la usan usuarios autorizados.
        </p>
        <h2 className="text-base font-bold text-slate-100 pt-2">Datos que usa</h2>
        <p>
          La aplicación accede a Google Drive de la cuenta propietaria únicamente para leer fotos y
          documentos de los equipos inspeccionados y para guardar los informes PDF generados. No accede
          a datos de otras personas ni los comparte con terceros.
        </p>
        <h2 className="text-base font-bold text-slate-100 pt-2">Almacenamiento</h2>
        <p>
          Las inspecciones, usuarios y registros de auditoría se guardan en el servidor propio de la
          aplicación. Las imágenes pueden enviarse a Google Gemini para generar el diagnóstico técnico.
        </p>
        <h2 className="text-base font-bold text-slate-100 pt-2">Contacto</h2>
        <p>Para consultas o pedidos de eliminación de datos, escribí al administrador de la aplicación.</p>
      </section>
    </main>
  );
}
