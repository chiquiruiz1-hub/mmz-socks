import React, { useState } from 'react';
import { ChevronDown, HelpCircle } from 'lucide-react';

export const FAQSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  const faqs = [
    {
      q: '¿El precio mostrado en el configurador 3D es orientativo o definitivo?',
      a: 'Es un precio orientativo según la cantidad y el material elegidos. Al pedir presupuesto, la fábrica en Pradoluengo revisa tu logo y los hilos para confirmar el importe final.'
    },
    {
      q: '¿Puedo cambiar el color del talón y la puntera?',
      a: 'Sí, puedes elegir su color en el diseñador. Su forma, tamaño y posición no cambian, porque van ajustados a la máquina para asegurar resistencia.'
    },
    {
      q: '¿En qué formato debo enviar el logotipo de mi empresa o club?',
      a: 'Aceptamos archivos vectoriales (.SVG, .AI, .PDF) e imágenes en buena calidad (.PNG, .JPG o .WebP). Nuestro taller adapta el diseño al punto para que quede nítido al tejer.'
    },
    {
      q: '¿Cuántos colores de hilo puede tener un calcetín personalizado?',
      a: 'Nuestros telares permiten tejer hasta 6 colores de hilo por diseño. El simulador incluye una base de color y calcula el suplemento técnico a partir del tercer color.'
    },
    {
      q: '¿Cuáles son los plazos habituales de fabricación y entrega?',
      a: 'Los plazos se acuerdan con la fábrica al validar el diseño definitivo. Dependen del volumen del pedido y de la carga del taller.'
    },
    {
      q: '¿Cuál es el pedido mínimo para fabricar calcetines personalizados?',
      a: 'El pedido mínimo en MMZ Socks es de 10 pares por diseño. Así facilitamos el acceso a tiradas cortas para marcas, clubes, peñas y empresas.'
    }
  ];

  return (
    <section id="faq" className="py-20 sm:py-28 bg-ice relative">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Section Header */}
        <div className="text-center mb-14 sm:mb-16">
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white text-turquoise text-xs font-bold uppercase tracking-wider mb-3 shadow-xs">
            <HelpCircle className="w-3.5 h-3.5" /> Respuestas Claras
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-petrol-dark tracking-tight">
            Preguntas frecuentes sobre la fabricación
          </h2>
          <p className="mt-3 text-base sm:text-lg text-slate-600">
            Información sobre el proceso de confección y pedidos en Pradoluengo (Burgos).
          </p>
        </div>

        {/* Accordion List */}
        <div className="space-y-3.5">
          {faqs.map((faq, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={faq.q}
                className="bg-white rounded-2xl border border-slate-200/90 shadow-soft overflow-hidden transition-all duration-200"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="w-full p-5 sm:p-6 text-left flex items-center justify-between gap-4 focus:ring-2 focus:ring-turquoise focus:outline-none"
                  aria-expanded={isOpen}
                  aria-controls={`faq-answer-${idx}`}
                >
                  <span className="font-bold text-petrol-dark text-base sm:text-lg">
                    {faq.q}
                  </span>
                  <div
                    className={`w-8 h-8 rounded-full bg-ice flex items-center justify-center text-petrol flex-shrink-0 transition-transform duration-300 ${
                      isOpen ? 'rotate-180 bg-turquoise text-white' : ''
                    }`}
                  >
                    <ChevronDown className="w-4 h-4" />
                  </div>
                </button>

                <div
                  id={`faq-answer-${idx}`}
                  hidden={!isOpen}
                  className="px-5 pb-5 sm:px-6 sm:pb-6 text-sm sm:text-base text-slate-600 leading-relaxed border-t border-slate-100 pt-3 animate-fadeIn"
                >
                  {faq.a}
                </div>
              </div>
            );
          })}
        </div>

        {/* Still have questions hint */}
        <div className="mt-10 text-center p-6 bg-white rounded-3xl border border-slate-200/80 shadow-soft flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-left">
            <h3 className="font-bold text-petrol-dark text-base">¿Tienes una consulta técnica sobre tu diseño?</h3>
            <p className="text-xs sm:text-sm text-slate-500">Contacta directamente con la fábrica por teléfono o WhatsApp.</p>
          </div>
          <a
            href="https://wa.me/34627588488"
            target="_blank"
            rel="noopener noreferrer"
            className="px-5 py-2.5 bg-petrol hover:bg-turquoise text-white text-xs sm:text-sm font-bold rounded-xl transition-colors shadow-xs flex-shrink-0"
          >
            Consultar a la fábrica
          </a>
        </div>

      </div>
    </section>
  );
};
