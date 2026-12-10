import React from 'react';
import { MapPin, Mail, Phone } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="bg-petrol-dark text-slate-300 pt-16 pb-12 border-t border-petrol/60 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">

        {/* Top Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 pb-12 border-b border-slate-700/60">

          {/* Brand Info */}
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-turquoise flex items-center justify-center text-white font-extrabold text-lg">
                M
              </div>
              <span className="font-extrabold text-2xl tracking-tight text-white">
                MMZ <span className="font-medium text-turquoise-light">SOCKS</span>
              </span>
            </div>

            <p className="text-sm text-slate-400 max-w-sm leading-relaxed">
              Fábrica de calcetines personalizados en Pradoluengo (Burgos).
              Tejemos diseños sin costuras para marcas, peñas, empresas y clubes.
            </p>

            <address className="not-italic flex items-center gap-2 text-xs text-slate-300">
              <MapPin className="w-4 h-4 text-turquoise flex-shrink-0" aria-hidden="true" />
              <a
                href="https://www.google.com/maps/search/?api=1&query=Calle+Sagrada+Familia+2%2C+09260+Pradoluengo%2C+Burgos%2C+Espa%C3%B1a"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-white underline underline-offset-2 transition-colors"
                aria-label="Abrir la dirección de la fábrica en Google Maps"
              >
                Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos
              </a>
            </address>
          </div>

          {/* Quick Links */}
          <div className="lg:col-span-3 space-y-3">
            <h4 className="text-white font-bold text-sm uppercase tracking-wider">
              Navegación
            </h4>
            <ul className="space-y-2 text-sm">
              <li>
                <a href="/sobre-nosotros.html" className="hover:text-turquoise-light transition-colors">
                  Sobre nosotros
                </a>
              </li>
              <li>
                <a href="#configurador" className="text-turquoise-light font-semibold hover:underline">
                  Diseñador 3D en vivo
                </a>
              </li>
              <li>
                <a href="#fabrica" className="hover:text-turquoise-light transition-colors">
                  Nuestra fábrica
                </a>
              </li>
              <li>
                <a href="#calidad" className="hover:text-turquoise-light transition-colors">
                  Detalles de calidad
                </a>
              </li>
              <li>
                <a href="#clientes" className="hover:text-turquoise-light transition-colors">
                  Empresas, clubes y barefoot
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-turquoise-light transition-colors">
                  Preguntas frecuentes
                </a>
              </li>
              <li>
                <a href="#contacto" className="hover:text-turquoise-light transition-colors">
                  Contacto y presupuesto
                </a>
              </li>
            </ul>
          </div>

          {/* Direct Contacts & Factory Notice */}
          <div className="lg:col-span-4 space-y-3">
            <h4 className="text-white font-bold text-sm uppercase tracking-wider">
              Contacto de Fábrica
            </h4>
            <div className="space-y-2 text-sm text-slate-300">
              <p className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-turquoise flex-shrink-0" aria-hidden="true" />
                <a href="mailto:info@mmzsocks.com" className="hover:text-white transition-colors">
                  info@mmzsocks.com
                </a>
              </p>
              <p className="flex items-center gap-2">
                <Phone className="w-4 h-4 text-turquoise flex-shrink-0" aria-hidden="true" />
                <a href="tel:+34627588488" className="hover:text-white font-medium">
                  +34 627 588 488
                </a>
              </p>
              <p className="text-xs text-slate-400 pt-2 leading-relaxed">
                Atención directa desde Pradoluengo (Burgos). Horario a confirmar por la fábrica.
              </p>
            </div>
          </div>

        </div>

        {/* Legal Disclaimer Box */}
        <div className="my-8 p-4 rounded-2xl bg-petrol/40 border border-slate-700/70 text-xs text-slate-400 text-center leading-relaxed">
          <p>
            <strong className="text-white">Aviso de demostración técnica:</strong> Esta web es una propuesta conceptual para MMZ Socks. Los precios y cotizaciones mostrados son simulaciones orientativas.
          </p>
        </div>

        {/* Bottom Legal Links & Copyright */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400 pt-4">
          <p>
            © {new Date().getFullYear()} MMZ Socks. Fabricado en Pradoluengo (Burgos).
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
            <a href="/sobre-nosotros.html" className="hover:text-white transition-colors">
              Sobre nosotros
            </a>
            <a href="#contacto" className="hover:text-white transition-colors">
              Contacto
            </a>
            <a href="/aviso-legal.html" className="hover:text-white transition-colors">
              Aviso legal
            </a>
            <a href="/privacidad.html" className="hover:text-white transition-colors">
              Política de privacidad
            </a>
            <a href="/cookies.html" className="hover:text-white transition-colors">
              Política de cookies
            </a>
            <a href="/aviso-legal.html#accesibilidad" className="hover:text-white transition-colors">
              Accesibilidad
            </a>
          </div>
        </div>

      </div>
    </footer>
  );
};
