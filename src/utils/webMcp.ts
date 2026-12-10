import { MATERIALS, calculatePricing, ExtendedSockConfig } from './pricing';
import { MaterialType } from '../types/sock';

interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
}

interface ModelContextContainer {
  registerTool?: (tool: WebMcpToolDefinition) => void;
}

let toolsRegistered = false;

/**
 * Registra herramientas WebMCP en navegadores compatibles (document.modelContext / navigator.modelContext).
 * Si el navegador no soporta WebMCP, no produce ningún error.
 */
export function registerWebMcpTools(): void {
  if (toolsRegistered || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  const docContext = (document as Document & { modelContext?: ModelContextContainer }).modelContext;
  const navContext = (navigator as Navigator & { modelContext?: ModelContextContainer }).modelContext;
  const targets: ModelContextContainer[] = [];

  if (docContext && typeof docContext.registerTool === 'function') {
    targets.push(docContext);
  }
  if (navContext && navContext !== docContext && typeof navContext.registerTool === 'function') {
    targets.push(navContext);
  }

  if (targets.length === 0) return;

  const tools: WebMcpToolDefinition[] = [
    {
      name: 'calcular_presupuesto_calcetines',
      description:
        'Calcula un presupuesto orientativo de calcetines personalizados en MMZ Socks según cantidad (mínimo 10 pares), número de colores de hilo (1 a 6), material y si lleva logotipo.',
      inputSchema: {
        type: 'object',
        properties: {
          cantidad: {
            type: 'integer',
            minimum: 10,
            description: 'Número de pares a fabricar (mínimo 10).'
          },
          colores: {
            type: 'integer',
            minimum: 1,
            maximum: 6,
            description: 'Cantidad de colores de hilo en el diseño (entre 1 y 6).'
          },
          material: {
            type: 'string',
            enum: ['cotton', 'organic', 'bamboo', 'merino'],
            description: 'Material base: cotton (algodón peinado), organic (orgánico), bamboo (bambú) o merino (lana merino).'
          },
          conLogo: {
            type: 'boolean',
            description: 'Si el calcetín incluye logotipo personalizado.'
          },
          carasLogo: {
            type: 'string',
            enum: ['front', 'both'],
            description: 'Logotipo en una cara (front) o ambas caras (both).'
          }
        },
        required: ['cantidad', 'colores']
      },
      execute: (input) => {
        const rawQty = Number(input?.cantidad);
        const cantidad = Number.isFinite(rawQty) ? Math.max(10, Math.round(rawQty)) : 10;

        const rawColors = Number(input?.colores);
        const colores = Number.isFinite(rawColors)
          ? Math.min(6, Math.max(1, Math.round(rawColors)))
          : 2;

        const validMaterials: MaterialType[] = ['cotton', 'organic', 'bamboo', 'merino'];
        const material: MaterialType = validMaterials.includes(input?.material as MaterialType)
          ? (input.material as MaterialType)
          : 'cotton';

        const conLogo = Boolean(input?.conLogo);
        const carasLogo = input?.carasLogo === 'both' ? 'both' : 'front';

        const config: ExtendedSockConfig = {
          material,
          quantity: cantidad,
          cuffColor: '#1F4D63',
          legColor: '#FFFFFF',
          footColor: '#FFFFFF',
          heelToeColor: '#2B3140',
          logoPosition: carasLogo,
          logo: {
            url: conLogo ? 'logo-simulado' : null,
            scale: 1,
            yPos: 0.5,
            rotation: 0,
            repeatBack: carasLogo === 'both'
          }
        };

        const breakdown = calculatePricing(config, colores);
        const matInfo = MATERIALS.find((m) => m.id === material) || MATERIALS[0];

        return {
          cantidad: breakdown.quantity,
          colores,
          material: matInfo.name,
          conLogo,
          carasLogo: conLogo ? carasLogo : 'ninguna',
          precioPorParSinIva: breakdown.pricePerPair,
          subtotalSinIva: breakdown.subtotal,
          iva21: breakdown.vat,
          totalConIva: breakdown.total,
          moneda: 'EUR',
          nota: 'Presupuesto orientativo de demostración. El importe definitivo lo confirma la fábrica en Pradoluengo tras revisar el diseño.'
        };
      }
    },
    {
      name: 'obtener_info_fabrica_mmz',
      description:
        'Devuelve la información verificada de contacto, ubicación, pedido mínimo y materiales de MMZ Socks en Pradoluengo (Burgos).',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      execute: () => ({
        marca: 'MMZ Socks',
        direccion: 'Calle Sagrada Familia 2, 09260 Pradoluengo, Burgos, España',
        correo: 'info@mmzsocks.com',
        telefonoWhatsApp: '+34 627 588 488',
        pedidoMinimoPares: 10,
        maximoColoresHilo: 6,
        confeccion: 'Tejeduría circular con puntera sin costuras',
        materialesDisponibles: MATERIALS.map((m) => ({
          id: m.id,
          nombre: m.name,
          descripcion: m.description
        }))
      })
    }
  ];

  for (const target of targets) {
    for (const tool of tools) {
      try {
        target.registerTool?.(tool);
      } catch {
        // Ignorar navegadores o implementaciones parciales sin lanzar errores en consola
      }
    }
  }

  toolsRegistered = true;
}
