import React from 'react';
import { MapPin, Award, Leaf, HeartHandshake, Check } from 'lucide-react';

export const FactorySection: React.FC = () => {
  const pillars = [
    {
      icon: MapPin,
      title: 'Ubicación tradicional',
      subtitle: 'Pradoluengo, Burgos',
      desc: 'Trabajamos en Pradoluengo, villa textil referente en Burgos. Unimos saber artesanal y telares modernos.',
      color: 'text-turquoise',
      bgColor: 'bg-turquoise/10',
      tag: 'Tradición local'
    },
    {
      icon: Award,
      title: 'Materiales certificados',
      subtitle: 'Calidad y confort',
      desc: 'Usamos algodón peinado, algodón orgánico, bambú y lana merino certificados. Ofrecen un tacto suave y duradero.',
      color: 'text-yarn-mustard',
      bgColor: 'bg-yarn-mustard/15',
      tag: 'Materiales certificados'
    },
    {
      icon: Leaf,
      title: 'Producción sostenible',
      subtitle: 'Compromiso y proximidad',
      desc: 'Producimos bajo pedido en Pradoluengo para aprovechar mejor el hilo. Así reducimos traslados y apoyamos el taller local.',
      color: 'text-yarn-green',
      bgColor: 'bg-yarn-green/15',
      tag: 'Sostenibilidad'
    },
    {
      icon: HeartHandshake,
      title: 'Pasión por lo artesanal',
      subtitle: 'Cuidado del detalle',
      desc: 'Cuidamos cada modelo de principio a fin. El resultado es un acabado sin costuras que se adapta al pie.',
      color: 'text-yarn-coral',
      bgColor: 'bg-yarn-coral/15',
      tag: 'Ajuste perfecto'
    }
  ];

  return (
    <section id="fabrica" className="py-20 sm:py-28 bg-ice relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-16 sm:mb-20">
          <p className="font-serif-italic text-turquoise text-lg sm:text-xl font-medium mb-2">
            Nuestra fábrica en Pradoluengo, Burgos
          </p>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-petrol-dark tracking-tight">
            Tradición textil y producción personalizada
          </h2>
          <p className="mt-4 text-base sm:text-lg text-slate-600 leading-relaxed">
            Fabricamos calcetines a medida en Pradoluengo (Burgos). Unimos calidad, innovación y trato cercano en cada pedido.
          </p>
        </div>

        {/* 4 Pillars Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8">
          {pillars.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className="bg-white rounded-3xl p-6 sm:p-7 shadow-soft border border-slate-200/90 hover:shadow-float hover:-translate-y-1.5 transition-all duration-300 flex flex-col justify-between group"
              >
                <div>
                  <div className="flex items-center justify-between mb-5">
                    <div className={`w-12 h-12 rounded-2xl ${item.bgColor} flex items-center justify-center ${item.color} group-hover:scale-110 transition-transform`}>
                      <Icon className="w-6 h-6" />
                    </div>
                    <span className="text-[11px] font-bold tracking-wide uppercase px-2.5 py-1 rounded-full bg-slate-100 text-slate-600">
                      {item.tag}
                    </span>
                  </div>

                  <h3 className="text-lg font-bold text-petrol-dark mb-1">
                    {item.title}
                  </h3>
                  <p className="text-xs font-semibold text-turquoise mb-3">
                    {item.subtitle}
                  </p>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {item.desc}
                  </p>
                </div>

                <div className="pt-5 mt-5 border-t border-slate-100 flex items-center gap-2 text-xs font-semibold text-petrol">
                  <Check className="w-4 h-4 text-turquoise" />
                  <span>Hechos en Pradoluengo</span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Storytelling Banner */}
        <div className="mt-14 rounded-3xl bg-white overflow-hidden shadow-soft border border-slate-200/80 grid md:grid-cols-12 items-center">
          <div className="md:col-span-5 aspect-[4/3] md:aspect-auto h-full">
            <img
              src="/images/conos-hilo.webp"
              alt="Bobinas de hilatura en la fábrica de MMZ Socks en Pradoluengo"
              width="600"
              height="450"
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          </div>
          <div className="md:col-span-7 p-6 sm:p-10 space-y-4">
            <span className="text-xs font-bold uppercase tracking-wider text-turquoise bg-turquoise/10 px-3 py-1 rounded-full">
              Tradición de Pradoluengo
            </span>
            <h3 className="text-2xl sm:text-3xl font-extrabold text-petrol-dark">
              Compromiso con el trabajo textil local
            </h3>
            <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
              Pradoluengo cuenta con un gran arraigo en la elaboración de calcetines. En MMZ Socks preparamos cada encargo con materiales certificados, puntera sin costuras y trato directo.
            </p>
            <div>
              <a
                href="/sobre-nosotros.html"
                className="inline-flex items-center gap-1.5 text-sm font-bold text-petrol hover:text-turquoise transition-colors"
              >
                Conoce más sobre nosotros →
              </a>
            </div>
          </div>
        </div>

      </div>
    </section>
  );
};
