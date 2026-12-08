export type MaterialType = 'cotton' | 'organic' | 'bamboo' | 'merino';

export interface MaterialOption {
  id: MaterialType;
  name: string;
  description: string;
  extraPerPair: number;
  composition: string;
}

export type NeedleCount = 168 | 200;
export type SockSize = '36-40' | '41-45';
export type FullDesignMode = 'none' | 'full' | 'repeat';
export type RepeatDensity = 'small' | 'medium' | 'large';

export interface FullSockDesignConfig {
  mode: FullDesignMode;
  url: string | null;
  fileName?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  repeatDensity?: RepeatDensity;
  staggered?: boolean;
}

export interface SockConfig {
  cuffColor: string;
  legColor: string;
  footColor: string;
  heelToeColor: string; // Color selectable from yarn palette; geometry/shape/position are fixed
  needleCount?: NeedleCount; // 168 by default; 200 provisional
  sockSize?: SockSize; // '36-40' (389 rows) or '41-45' (454 rows)
  maxColors?: number; // 2..10 max total inks allowed in the design grid (max 6 per row)
  cleanEdges?: boolean; // Despeckle & fringe cleanup on logo pixels
  logoColorOverrides?: Record<string, string>; // Map original TecnoYarn code -> user-selected hex
  fullDesign?: FullSockDesignConfig;
  logo: {
    url: string | null;
    scale: number; // 0.4 to 1.5
    yPos: number; // 0.05 to 0.95
    rotation: number; // -90 to 90 degrees
    repeatBack: boolean;
    allOver?: boolean; // legado: repetido por todo el calcetín
  };
  material: MaterialType;
  quantity: number;
}

export interface PriceBreakdown {
  quantity: number;
  basePricePerPair: number;
  materialExtra: number;
  logoExtra: number;
  extraColorsExtra: number;
  pricePerPair: number;
  subtotalPairs: number;
  setupFee: number;
  subtotal: number;
  vat: number;
  total: number;
  totalColorsCount: number;
}

export interface ColorPreset {
  name: string;
  hex: string;
  category: 'core' | 'accent';
}
