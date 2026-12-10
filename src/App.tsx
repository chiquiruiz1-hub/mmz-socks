import React, { useState, useEffect, useRef, lazy, Suspense } from 'react';
import { HeaderBanner } from './components/HeaderBanner';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { ArtisansSection } from './components/ArtisansSection';
import { VideoSection } from './components/VideoSection';
import { Reveal } from './components/Reveal';
const FactoryFlight = lazy(() =>
  import('./components/FactoryFlight').then((m) => ({ default: m.FactoryFlight }))
);
const ConfiguratorSection = lazy(() =>
  import('./components/SockConfigurator/ConfiguratorSection').then((m) => ({
    default: m.ConfiguratorSection,
  }))
);
const QuoteSuccessModal = lazy(() =>
  import('./components/QuoteSuccessModal').then((m) => ({ default: m.QuoteSuccessModal }))
);
import { FactorySection } from './components/FactorySection';
import { QualityDetailsSection } from './components/QualityDetailsSection';
import { ClientsSection } from './components/ClientsSection';
import { ProcessStepsSection } from './components/ProcessStepsSection';
import { FAQSection } from './components/FAQSection';
import { FacilitiesGallery } from './components/FacilitiesGallery';
import { ContactSection } from './components/ContactSection';
import { Footer } from './components/Footer';
import { SockConfig } from './types/sock';

export const App: React.FC = () => {
  const [selectedConfig, setSelectedConfig] = useState<SockConfig | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | undefined>(undefined);
  const [submittedData, setSubmittedData] = useState<any | null>(null);
  const [isMobileStickyBarVisible, setIsMobileStickyBarVisible] = useState(false);

  // Carga diferida real del 3D: ni la escena del hilo ni el configurador 3D cargan Three.js o el GLB en portada
  // Inicializados en false para garantizar hidratación idéntica al HTML prerrenderizado
  const [loadFlight, setLoadFlight] = useState(false);
  const [loadConfigurator, setLoadConfigurator] = useState(false);
  const flightTriggerRef = useRef<HTMLElement>(null);
  const configuratorTriggerRef = useRef<HTMLElement>(null);

  // Scroll suave (Lenis) solo en escritorio con ratón/trackpad, cargado tras el primer pintado
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!window.matchMedia('(pointer: fine)').matches) return;

    let cancelled = false;
    let cleanupLenis: (() => void) | null = null;

    const initLenis = async () => {
      const { default: Lenis } = await import('lenis');
      if (cancelled) return;
      const lenis = new Lenis({ lerp: 0.12 });
      let raf = 0;
      let running = document.visibilityState !== 'hidden';
      const tick = (t: number) => {
        if (!running) {
          raf = 0;
          return;
        }
        lenis.raf(t);
        raf = requestAnimationFrame(tick);
      };
      const onVisibility = () => {
        running = document.visibilityState !== 'hidden';
        if (running && !raf) raf = requestAnimationFrame(tick);
        else if (!running && raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      if (running) raf = requestAnimationFrame(tick);

      cleanupLenis = () => {
        running = false;
        if (raf) cancelAnimationFrame(raf);
        document.removeEventListener('visibilitychange', onVisibility);
        lenis.destroy();
      };
    };

    const timer = window.setTimeout(() => {
      void initLenis();
    }, 500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cleanupLenis?.();
    };
  }, []);

  // Activar la escena 3D del hilo solo cuando el usuario empieza a bajar hacia ella o navega a #fabrica-3d
  useEffect(() => {
    if (loadFlight) return;
    if (window.location.hash === '#fabrica-3d') {
      setLoadFlight(true);
      return;
    }
    const el = flightTriggerRef.current;
    if (!el) return;

    let near = false;
    const check = () => {
      if (near && window.scrollY > 24) {
        setLoadFlight(true);
      }
    };

    const io = new IntersectionObserver(
      ([entry]) => {
        near = entry.isIntersecting;
        check();
      },
      { rootMargin: '300px 0px' }
    );
    io.observe(el);

    const onScroll = () => check();
    const onHash = () => {
      if (window.location.hash === '#fabrica-3d') setLoadFlight(true);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('hashchange', onHash);

    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('hashchange', onHash);
    };
  }, [loadFlight]);

  // Activar el configurador 3D solo al acercarse a la sección o al pulsar cualquier enlace hacia #configurador
  useEffect(() => {
    if (loadConfigurator) return;
    if (window.location.hash === '#configurador') {
      setLoadConfigurator(true);
      return;
    }
    const el = configuratorTriggerRef.current;

    const io =
      el && typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            ([entry]) => {
              if (entry.isIntersecting) {
                setLoadConfigurator(true);
              }
            },
            { rootMargin: '500px 0px' }
          )
        : null;
    if (el && io) io.observe(el);

    const onHash = () => {
      if (window.location.hash === '#configurador') setLoadConfigurator(true);
    };
    const onDocumentClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest?.('a[href="#configurador"]');
      if (anchor) setLoadConfigurator(true);
    };

    window.addEventListener('hashchange', onHash);
    document.addEventListener('click', onDocumentClick, { passive: true });

    return () => {
      io?.disconnect();
      window.removeEventListener('hashchange', onHash);
      document.removeEventListener('click', onDocumentClick);
    };
  }, [loadConfigurator]);

  const handleSelectConfigForQuote = (config: SockConfig, snapshot?: string) => {
    setSelectedConfig(config);
    if (snapshot) setSnapshotUrl(snapshot);
  };

  const handleFormSubmitSuccess = (formData: any) => {
    setSubmittedData(formData);
  };

  const flightPlaceholder = (
    <section
      ref={flightTriggerRef}
      id="fabrica-3d"
      aria-label="Recorrido por la fábrica: del hilo al calcetín"
      style={{ height: '480vh' }}
      className="relative bg-[#0A1A23]"
    >
      <div className="sticky top-0 h-screen overflow-hidden flex items-start justify-center">
        <div className="absolute inset-0 pointer-events-none bg-[radial-gradient(ellipse_at_center,rgba(26,70,92,.35)_0%,rgba(10,26,35,.92)_72%)]" />
        <div className="relative z-10 px-6 text-center text-white pt-[18vh]">
          <p className="text-xs tracking-[.35em] uppercase text-yarn-mustard">01 · El hilo</p>
          <h2 className="font-display font-bold text-4xl sm:text-6xl mt-3">Todo empieza con un hilo</h2>
          <p className="mt-3 text-white/70 max-w-md mx-auto">
            Entra con nosotros en la fábrica de Pradoluengo.
          </p>
        </div>
      </div>
    </section>
  );

  const configuratorPlaceholder = (
    <section
      ref={configuratorTriggerRef}
      id="configurador"
      className="py-20 sm:py-28 bg-white min-h-[70vh] flex flex-col items-center justify-center text-center px-4"
      onClick={() => setLoadConfigurator(true)}
    >
      <p className="text-xs font-bold uppercase tracking-wider text-turquoise mb-3">
        Diseñador en vivo
      </p>
      <h2 className="text-3xl sm:text-4xl font-extrabold text-petrol-dark tracking-tight">
        Diseña tu calcetín y ve el precio al momento
      </h2>
      <p className="mt-4 text-sm font-semibold text-petrol animate-pulse">
        Cargando el diseñador 3D…
      </p>
    </section>
  );

  return (
    <div className="min-h-screen bg-white text-slate-800 flex flex-col font-sans overflow-x-clip selection:bg-turquoise selection:text-white relative">
      {/* Enlace accesible para saltar al contenido principal */}
      <a
        href="#contenido-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2.5 focus:rounded-xl focus:bg-petrol-dark focus:text-white focus:font-bold focus:text-sm focus:shadow-float focus:outline-none focus:ring-2 focus:ring-yarn-mustard"
      >
        Saltar al contenido
      </a>

      {/* Top Proposal Banner */}
      <HeaderBanner />

      {/* Floating Rounded Navbar */}
      <Navbar />

      {/* Main Single-Page Content in Exact Required Order */}
      <main id="contenido-principal" tabIndex={-1} className="flex-1 focus:outline-none">
        {/* 1. Portada (Hero) */}
        <Hero />

        {loadFlight ? (
          <Suspense fallback={flightPlaceholder}>
            <FactoryFlight />
          </Suspense>
        ) : (
          flightPlaceholder
        )}

        {/* 2. Artesanos del calcetín */}
        <Reveal><ArtisansSection /></Reveal>

        {/* Anuncio en vídeo */}
        <VideoSection />

        {/* 3. EL DISEÑADOR (Configurador 3D interactivo con precio en vivo) */}
        {loadConfigurator ? (
          <Suspense fallback={configuratorPlaceholder}>
            <ConfiguratorSection
              onSelectConfigForQuote={handleSelectConfigForQuote}
              onStickyBarVisibilityChange={setIsMobileStickyBarVisible}
            />
          </Suspense>
        ) : (
          configuratorPlaceholder
        )}

        {/* 4. Nuestra fábrica en Pradoluengo, Burgos */}
        <Reveal><FactorySection /></Reveal>

        {/* 5. La calidad en cada detalle (8 puntos alrededor de foto inclinada) */}
        <Reveal><QualityDetailsSection /></Reveal>

        {/* 6. Clientes (Empresas, Carreras, Clubes, Barefoot) */}
        <Reveal><ClientsSection /></Reveal>

        {/* 7. Diseño y fabricación (3 pasos) */}
        <Reveal><ProcessStepsSection /></Reveal>

        {/* 8. Preguntas frecuentes en acordeón (6 preguntas) */}
        <Reveal><FAQSection /></Reveal>

        {/* 9. Nuestras instalaciones (Galería de fotos) */}
        <Reveal><FacilitiesGallery /></Reveal>

        {/* 10. Contacto (Formulario y datos de fábrica) */}
        <ContactSection
          selectedConfig={selectedConfig}
          snapshotUrl={snapshotUrl}
          onFormSubmitSuccess={handleFormSubmitSuccess}
          hideWhatsAppOnMobile={isMobileStickyBarVisible}
        />
      </main>

      {/* 11. Dark Footer */}
      <Footer />

      {/* Demonstration Quote Success Modal */}
      {submittedData && (
        <Suspense fallback={null}>
          <QuoteSuccessModal
            data={submittedData}
            onClose={() => setSubmittedData(null)}
          />
        </Suspense>
      )}
    </div>
  );
};
