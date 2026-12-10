import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const configPath = path.join(rootDir, 'site.config.json');
const publicDir = path.join(rootDir, 'public');

const rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const siteUrl = String(rawConfig.siteUrl || '').trim().replace(/\/+$/, '');

if (!siteUrl || !/^https?:\/\//i.test(siteUrl)) {
  throw new Error(`siteUrl inválido en site.config.json: "${rawConfig.siteUrl}"`);
}

const LAST_MOD = '2026-12-10';

const robotsTxt = `User-agent: Googlebot
Allow: /

User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: *
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;

fs.writeFileSync(path.join(publicDir, 'robots.txt'), robotsTxt, 'utf8');

const sitemapUrls = [
  { loc: `${siteUrl}/`, changefreq: 'weekly', priority: '1.0' },
  { loc: `${siteUrl}/sobre-nosotros.html`, changefreq: 'monthly', priority: '0.8' },
  { loc: `${siteUrl}/aviso-legal.html`, changefreq: 'yearly', priority: '0.3' },
  { loc: `${siteUrl}/privacidad.html`, changefreq: 'yearly', priority: '0.3' },
  { loc: `${siteUrl}/cookies.html`, changefreq: 'yearly', priority: '0.3' },
];

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls
  .map(
    (entry) => `  <url>
    <loc>${entry.loc}</loc>
    <lastmod>${LAST_MOD}</lastmod>
    <changefreq>${entry.changefreq}</changefreq>
    <priority>${entry.priority}</priority>
  </url>`
  )
  .join('\n')}
</urlset>
`;

fs.writeFileSync(path.join(publicDir, 'sitemap.xml'), sitemapXml, 'utf8');

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderSubpage({ slug, title, description, breadcrumbName, bodyHtml, aboutNames = [] }) {
  const pageUrl = `${siteUrl}/${slug}`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        url: pageUrl,
        name: title,
        description,
        isPartOf: { '@id': `${siteUrl}/#website` },
        breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
        inLanguage: 'es-ES',
        ...(aboutNames.length > 0
          ? {
              about: aboutNames.map((name) => ({
                '@type': 'Thing',
                name,
              })),
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        '@id': `${pageUrl}#breadcrumb`,
        itemListElement: [
          {
            '@type': 'ListItem',
            position: 1,
            name: 'Inicio',
            item: `${siteUrl}/`,
          },
          {
            '@type': 'ListItem',
            position: 2,
            name: breadcrumbName,
            item: pageUrl,
          },
        ],
      },
    ],
  };

  return `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(title)}</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <link rel="canonical" href="${pageUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${pageUrl}" />
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:image" content="${siteUrl}/images/hero-fabrica.webp" />
    <meta property="og:locale" content="es_ES" />
    <meta property="og:site_name" content="MMZ Socks" />
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><rect width='100' height='100' rx='20' fill='%231F4D63'/><path d='M35 25 L55 25 C60 25 65 29 65 34 L65 52 C65 62 58 72 45 74 L32 74 C26 74 22 70 22 64 L22 56 C22 46 30 38 40 38 L45 38' stroke='%232A9DB8' stroke-width='8' fill='none' stroke-linecap='round'/></svg>" />
    <style>
      :root {
        --petrol-dark: #173A4B;
        --petrol: #1F4D63;
        --turquoise: #1B7A93;
        --ice: #F2F8FA;
        --text: #1E293B;
        --muted: #475569;
        --border: #CBD5E1;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
        color: var(--text);
        background: #ffffff;
        line-height: 1.65;
        display: flex;
        flex-direction: column;
        min-height: 100vh;
      }
      a { color: var(--turquoise); }
      a:focus-visible {
        outline: 2px solid var(--turquoise);
        outline-offset: 3px;
        border-radius: 4px;
      }
      .skip-link {
        position: absolute;
        left: -9999px;
        top: 0;
        background: var(--petrol-dark);
        color: #ffffff;
        padding: 0.65rem 1rem;
        border-radius: 0.75rem;
        font-weight: 700;
        text-decoration: none;
        z-index: 100;
      }
      .skip-link:focus {
        left: 1rem;
        top: 1rem;
      }
      header {
        background: #ffffff;
        border-bottom: 1px solid #e2e8f0;
        padding: 1rem 1.25rem;
      }
      .header-inner {
        max-width: 1080px;
        margin: 0 auto;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 0.65rem;
        text-decoration: none;
        color: var(--petrol);
        font-weight: 800;
        font-size: 1.15rem;
      }
      .brand-mark {
        width: 2.2rem;
        height: 2.2rem;
        border-radius: 0.65rem;
        background: var(--petrol);
        color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      nav ul {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem 1.1rem;
      }
      nav a {
        text-decoration: none;
        color: var(--petrol);
        font-weight: 600;
        font-size: 0.95rem;
        padding: 0.35rem 0.6rem;
        border-radius: 999px;
      }
      nav a:hover, nav a[aria-current="page"] {
        background: var(--ice);
        color: var(--turquoise);
      }
      main {
        flex: 1;
        width: 100%;
        max-width: 840px;
        margin: 0 auto;
        padding: 2.25rem 1.25rem 3.5rem;
      }
      .breadcrumb {
        font-size: 0.875rem;
        color: var(--muted);
        margin-bottom: 1.25rem;
      }
      .breadcrumb ol {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.4rem;
      }
      .breadcrumb li { margin: 0; }
      .breadcrumb a {
        text-decoration: none;
        font-weight: 600;
      }
      h1 {
        color: var(--petrol-dark);
        font-size: clamp(1.75rem, 3vw, 2.35rem);
        line-height: 1.2;
        margin: 0 0 1rem;
      }
      h2 {
        color: var(--petrol);
        font-size: 1.3rem;
        margin: 2rem 0 0.65rem;
      }
      p { margin: 0 0 1rem; color: var(--text); }
      ul { margin: 0 0 1rem; padding-left: 1.35rem; }
      li { margin-bottom: 0.45rem; }
      .card {
        background: var(--ice);
        border: 1px solid #dbeafe;
        border-radius: 1.25rem;
        padding: 1.25rem 1.5rem;
        margin: 1.5rem 0;
      }
      .cta-row {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        margin-top: 1.75rem;
      }
      .btn-primary {
        display: inline-block;
        background: var(--petrol);
        color: #ffffff;
        text-decoration: none;
        font-weight: 700;
        padding: 0.75rem 1.3rem;
        border-radius: 0.85rem;
      }
      .btn-primary:hover { background: var(--turquoise); }
      .btn-secondary {
        display: inline-block;
        background: #ffffff;
        color: var(--petrol);
        border: 1px solid var(--border);
        text-decoration: none;
        font-weight: 700;
        padding: 0.75rem 1.3rem;
        border-radius: 0.85rem;
      }
      footer {
        background: var(--petrol-dark);
        color: #cbd5e1;
        padding: 2rem 1.25rem;
        font-size: 0.875rem;
      }
      .footer-inner {
        max-width: 1080px;
        margin: 0 auto;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 1.25rem;
        align-items: center;
      }
      .footer-links {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem 1.25rem;
      }
      footer a { color: #e2e8f0; text-decoration: none; }
      footer a:hover { text-decoration: underline; }
      address { font-style: normal; }
    </style>
    <script type="application/ld+json">
${JSON.stringify(jsonLd, null, 6)}
    </script>
  </head>
  <body>
    <a href="#contenido-principal" class="skip-link">Saltar al contenido</a>
    <header>
      <div class="header-inner">
        <a href="/" class="brand">
          <span class="brand-mark" aria-hidden="true">M</span>
          <span>MMZ Socks</span>
        </a>
        <nav aria-label="Navegación principal">
          <ul>
            <li><a href="/">Inicio</a></li>
            <li><a href="/#configurador">Diseñador 3D</a></li>
            <li><a href="/sobre-nosotros.html"${slug === 'sobre-nosotros.html' ? ' aria-current="page"' : ''}>Sobre nosotros</a></li>
            <li><a href="/#contacto">Contacto</a></li>
          </ul>
        </nav>
      </div>
    </header>

    <main id="contenido-principal" tabindex="-1">
      <nav class="breadcrumb" aria-label="Migas de pan">
        <ol>
          <li><a href="/">Inicio</a></li>
          <li aria-hidden="true">&gt;</li>
          <li aria-current="page">${escapeHtml(breadcrumbName)}</li>
        </ol>
      </nav>
      ${bodyHtml}
    </main>

    <footer>
      <div class="footer-inner">
        <div>
          <strong>MMZ Socks</strong>
          <address>Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos · <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a> · <a href="tel:+34627588488">+34 627 588 488</a></address>
        </div>
        <div class="footer-links">
          <a href="/sobre-nosotros.html">Sobre nosotros</a>
          <a href="/#contacto">Contacto</a>
          <a href="/aviso-legal.html">Aviso legal</a>
          <a href="/privacidad.html">Privacidad</a>
          <a href="/cookies.html">Cookies</a>
        </div>
      </div>
    </footer>
  </body>
</html>
`;
}

const subpages = [
  {
    slug: 'sobre-nosotros.html',
    title: 'Sobre nosotros: fábrica en Pradoluengo, Burgos | MMZ Socks',
    description:
      'Conoce la fábrica de calcetines personalizados MMZ Socks en Pradoluengo (Burgos). Tejido sin costuras desde 10 pares con maquinaria circular Lonati.',
    breadcrumbName: 'Sobre nosotros',
    aboutNames: ['MMZ Socks', 'Fábrica de calcetines en Pradoluengo', 'Calcetines personalizados'],
    bodyHtml: `<h1>Sobre MMZ Socks en Pradoluengo, Burgos</h1>
      <p>Somos una fábrica de calcetines personalizados ubicada en Pradoluengo (Burgos), villa con tradición textil.</p>
      <p>Trabajamos con trato directo desde el taller. Atendemos a empresas, clubes deportivos, peñas, carreras y eventos.</p>

      <div class="card">
        <h2>Datos de la fábrica</h2>
        <ul>
          <li><strong>Marca:</strong> MMZ Socks</li>
          <li><strong>Dirección:</strong> Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos</li>
          <li><strong>Correo:</strong> <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a></li>
          <li><strong>Teléfono y WhatsApp:</strong> <a href="tel:+34627588488">+34 627 588 488</a></li>
        </ul>
      </div>

      <h2>Cómo trabajamos cada pedido</h2>
      <ul>
        <li><strong>Tiradas flexibles:</strong> fabricamos desde 10 pares por diseño. Los encargos habituales van de 50 a 400 pares.</li>
        <li><strong>Maquinaria circular Lonati:</strong> tejemos con puntera sin costuras para ofrecer comodidad y buen ajuste.</li>
        <li><strong>Hasta 6 colores por diseño:</strong> adaptamos tu logotipo al punto real del calcetín antes de producir.</li>
        <li><strong>Gama variada:</strong> modelos de vestir, fantasía, deporte, running, fútbol, laboral y caña alta o tobillera.</li>
      </ul>

      <h2>Del boceto al calcetín terminado</h2>
      <p>Puedes preparar una primera idea en nuestro diseñador 3D en línea. Después, el equipo de Pradoluengo revisa los detalles del hilo y confirma la viabilidad.</p>

      <div class="cta-row">
        <a href="/#configurador" class="btn-primary">Abrir diseñador 3D</a>
        <a href="/#contacto" class="btn-secondary">Pedir presupuesto</a>
      </div>`,
  },
  {
    slug: 'aviso-legal.html',
    title: 'Aviso legal | MMZ Socks Pradoluengo',
    description:
      'Información legal y condiciones de uso de la web demostrativa de MMZ Socks, fábrica de calcetines personalizados en Pradoluengo, Burgos.',
    breadcrumbName: 'Aviso legal',
    aboutNames: ['Aviso legal', 'MMZ Socks'],
    bodyHtml: `<h1>Aviso legal</h1>
      <p>En cumplimiento de la Ley 34/2002 (LSSI-CE), se muestran los datos identificativos de este sitio web.</p>

      <div class="card">
        <h2>Titular del sitio</h2>
        <ul>
          <li><strong>Nombre comercial:</strong> MMZ Socks</li>
          <li><strong>Razón social y CIF:</strong> Pendientes de confirmación por el titular antes del lanzamiento definitivo.</li>
          <li><strong>Domicilio:</strong> Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos, España</li>
          <li><strong>Correo de contacto:</strong> <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a></li>
          <li><strong>Teléfono:</strong> <a href="tel:+34627588488">+34 627 588 488</a></li>
        </ul>
      </div>

      <h2>Objeto y carácter demostrativo</h2>
      <p>Esta página es una demostración técnica para la fábrica MMZ Socks. Los precios y simulaciones del configurador 3D son orientativos y requieren confirmación directa de taller.</p>

      <h2>Propiedad intelectual</h2>
      <p>Los textos, fotografías, código fuente y modelos 3D pertenecen a sus respectivos titulares. Queda prohibida su reproducción no autorizada.</p>

      <h2 id="accesibilidad">Declaración de accesibilidad</h2>
      <p>Trabajamos para cumplir las pautas WCAG 2.1 nivel AA. La web incluye enlace para saltar al contenido, foco visible por teclado y soporte para movimiento reducido.</p>
      <p>Si detectas alguna barrera de acceso, escríbenos a <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a>.</p>`,
  },
  {
    slug: 'privacidad.html',
    title: 'Política de privacidad | MMZ Socks Pradoluengo',
    description:
      'Política de privacidad y protección de datos personales de MMZ Socks en Pradoluengo, Burgos (RGPD y LOPD-GDD).',
    breadcrumbName: 'Política de privacidad',
    aboutNames: ['Política de privacidad', 'MMZ Socks'],
    bodyHtml: `<h1>Política de privacidad</h1>
      <p>Tratamos los datos personales conforme al Reglamento General de Protección de Datos (RGPD) y la LOPD-GDD española.</p>

      <div class="card">
        <h2>Responsable del tratamiento</h2>
        <ul>
          <li><strong>Nombre comercial:</strong> MMZ Socks</li>
          <li><strong>Razón social y CIF:</strong> Pendientes de confirmación por el titular.</li>
          <li><strong>Dirección:</strong> Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos, España</li>
          <li><strong>Correo para ejercer derechos:</strong> <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a></li>
        </ul>
      </div>

      <h2>Finalidad y base jurídica</h2>
      <p>Los datos del formulario de contacto se usan para preparar y responder solicitudes de presupuesto de calcetines personalizados. La base legal es tu consentimiento y la aplicación de medidas precontractuales.</p>
      <p>En esta versión demostrativa, el envío del formulario muestra una simulación en pantalla y no transmite datos a servidores de terceros.</p>

      <h2>Conservación y destinatarios</h2>
      <p>Los datos se conservan solo durante el tiempo necesario para gestionar la consulta. No se ceden a terceros, salvo obligación legal.</p>

      <h2>Tus derechos</h2>
      <p>Puedes solicitar el acceso, rectificación, supresión, oposición, limitación o portabilidad escribiendo a <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a>. También puedes reclamar ante la Agencia Española de Protección de Datos (AEPD).</p>`,
  },
  {
    slug: 'cookies.html',
    title: 'Política de cookies | MMZ Socks Pradoluengo',
    description:
      'Información sobre el uso de cookies técnicas y almacenamiento local en la web de MMZ Socks.',
    breadcrumbName: 'Política de cookies',
    aboutNames: ['Política de cookies', 'MMZ Socks'],
    bodyHtml: `<h1>Política de cookies</h1>
      <p>Este sitio web no utiliza cookies publicitarias, de analítica invasiva ni de seguimiento entre sitios web.</p>

      <h2>Almacenamiento técnico local</h2>
      <p>Para el funcionamiento del diseñador 3D y del simulador de presupuestos en PDF, el navegador puede usar almacenamiento local técnico (<code>localStorage</code>) de forma temporal en tu dispositivo.</p>
      <p>Este almacenamiento técnico es necesario para generar la numeración orientativa de presupuestos descargados y no recoge perfiles personales.</p>

      <h2>Cómo gestionar o borrar el almacenamiento</h2>
      <p>Puedes revisar, bloquear o eliminar los datos locales en cualquier momento desde la configuración de privacidad de tu navegador.</p>
      <p>Si tienes dudas, contáctanos en <a href="mailto:info@mmzsocks.com">info@mmzsocks.com</a>.</p>`,
  },
];

for (const page of subpages) {
  const html = renderSubpage(page);
  fs.writeFileSync(path.join(publicDir, page.slug), html, 'utf8');
}

console.log(`Sincronizado dominio ${siteUrl} en robots.txt, sitemap.xml y ${subpages.length} páginas estáticas.`);
