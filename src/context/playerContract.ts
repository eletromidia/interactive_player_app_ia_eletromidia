import {
  type ScreenEnvironment,
  type SecondaryWindowContextPayload,
  isToggleCloseCommand,
} from '../screenEnvironment';
import {
  type LocationContext,
  type PlayerScreenDimensions,
  extractDimensionsFromLocation,
  extractPlayerRuntimeContext,
  formatLocationContext,
} from '../services/locationContext';

export const PLAYER_APP_READY_TYPE = 'PLAYER_APP_READY' as const;
export const PLAYER_APP_DATA_TYPE = 'PLAYER_APP_DATA' as const;
export const PLAYER_APP_ACTION_TYPE = 'PLAYER_APP_ACTION' as const;
export const PLAYER_PROTOCOL_VERSION = 1 as const;

export interface PlayerAppReadyMessage {
  type: typeof PLAYER_APP_READY_TYPE;
  appId: 'ia';
  protocolVersion: typeof PLAYER_PROTOCOL_VERSION;
}

export interface PlayerAppDataLayout {
  dimensions?: {
    width?: number;
    height?: number;
    rotate?: number;
  };
  fullWidth?: number;
  fullHeight?: number;
  rotate?: number;
  applyLayoutScale?: boolean;
  sidebarWidthPx?: number;
  sidebarBottomReservePx?: number;
  serviceBarHeightPx?: number;
  sidebarPosition?: 'right' | 'bottom';
}

export interface PlayerAppDataMessage {
  type: typeof PLAYER_APP_DATA_TYPE;
  environment?: ScreenEnvironment;
  location?: LocationContext;
  layout?: PlayerAppDataLayout;
  context?: SecondaryWindowContextPayload['context'];
  appData?: SecondaryWindowContextPayload['appData'];
  app?: unknown;
  title?: string;
  titulo?: string;
  data?: unknown;
}

export interface PlayerAppActionMessage {
  type: typeof PLAYER_APP_ACTION_TYPE;
  action: 'toggle-close' | 'closing' | string;
  reason?: string;
  command?: string;
  button?: string;
  gesture?: string;
}

export interface ParsedPlayerAppData {
  environment?: ScreenEnvironment;
  location: LocationContext;
  locationInstructions: string;
  dimensions: PlayerScreenDimensions | null;
  applyLayoutScale?: boolean;
  sidebarPadding?: string;
  bottomPadding?: string;
  sidebarPosition?: 'right' | 'bottom';
  hasLocation: boolean;
  hasLayout: boolean;
}

export interface ParsedPlayerAppAction {
  action: 'toggle-close' | 'closing' | string;
  reason?: string;
  command?: string;
  button?: string;
  gesture?: string;
}

function toOptionalString(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text.length > 0 ? text : undefined;
}

function toOptionalPositiveNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function toOptionalNonNegativeNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : undefined;
}

function toOptionalAngle(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function normalizeDirectLocation(raw: unknown): LocationContext {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const loc = raw as Record<string, unknown>;
  const bairro = toOptionalString(loc.bairro) ?? toOptionalString(loc.regiao);
  const regiao = toOptionalString(loc.regiao) ?? bairro;
  const uf = toOptionalString(loc.uf) ?? toOptionalString(loc.estado);
  const estado = toOptionalString(loc.estado) ?? uf;

  return {
    nome: toOptionalString(loc.nome),
    ambiente: toOptionalString(loc.ambiente),
    endereco: toOptionalString(loc.endereco),
    numero: toOptionalString(loc.numero),
    bairro,
    regiao,
    cidade: toOptionalString(loc.cidade),
    uf,
    estado,
    cep: toOptionalString(loc.cep),
    latitude: toOptionalString(loc.latitude),
    longitude: toOptionalString(loc.longitude),
    channelWidth: toOptionalPositiveNumber(loc.channelWidth),
    channelHeight: toOptionalPositiveNumber(loc.channelHeight),
    rotation: toOptionalAngle(loc.rotation),
  };
}

function mergeLocations(
  primary: LocationContext,
  fallback: LocationContext,
): LocationContext {
  const bairro = primary.bairro ?? fallback.bairro;
  const uf = primary.uf ?? fallback.uf;
  return {
    nome: primary.nome ?? fallback.nome,
    ambiente: primary.ambiente ?? fallback.ambiente,
    endereco: primary.endereco ?? fallback.endereco,
    numero: primary.numero ?? fallback.numero,
    bairro,
    regiao: primary.regiao ?? fallback.regiao ?? bairro,
    cidade: primary.cidade ?? fallback.cidade,
    uf,
    estado: primary.estado ?? fallback.estado ?? uf,
    cep: primary.cep ?? fallback.cep,
    latitude: primary.latitude ?? fallback.latitude,
    longitude: primary.longitude ?? fallback.longitude,
    channelWidth: primary.channelWidth ?? fallback.channelWidth,
    channelHeight: primary.channelHeight ?? fallback.channelHeight,
    rotation: primary.rotation ?? fallback.rotation,
  };
}

function parseDimensions(
  layout: PlayerAppDataLayout | undefined,
  location: LocationContext,
  secondaryDimensions: PlayerScreenDimensions | null,
): PlayerScreenDimensions | null {
  const width =
    toOptionalPositiveNumber(layout?.dimensions?.width) ??
    toOptionalPositiveNumber(layout?.fullWidth);
  const height =
    toOptionalPositiveNumber(layout?.dimensions?.height) ??
    toOptionalPositiveNumber(layout?.fullHeight);

  if (width && height) {
    const rotate =
      toOptionalAngle(layout?.dimensions?.rotate) ??
      toOptionalAngle(layout?.rotate) ??
      location.rotation ??
      0;
    return { width, height, rotate };
  }

  return extractDimensionsFromLocation(location) ?? secondaryDimensions;
}

export function buildPlayerAppReadyMessage(): PlayerAppReadyMessage {
  return {
    type: PLAYER_APP_READY_TYPE,
    appId: 'ia',
    protocolVersion: PLAYER_PROTOCOL_VERSION,
  };
}

export function parsePlayerAppDataMessage(
  raw: unknown,
): ParsedPlayerAppData | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const msg = raw as Record<string, unknown>;
  if (msg.type !== PLAYER_APP_DATA_TYPE) {
    return null;
  }

  const environment =
    msg.environment === 'container' || msg.environment === 'mub-rua'
      ? msg.environment
      : undefined;

  const secondaryExtracted = extractPlayerRuntimeContext(
    msg as SecondaryWindowContextPayload,
  );
  const directLocation = normalizeDirectLocation(msg.location);
  const location = mergeLocations(directLocation, secondaryExtracted.location);
  const locationInstructions = formatLocationContext(location);

  const layout =
    msg.layout && typeof msg.layout === 'object'
      ? (msg.layout as PlayerAppDataLayout)
      : undefined;

  const dimensions = parseDimensions(
    layout,
    location,
    secondaryExtracted.dimensions,
  );

  const applyLayoutScale =
    typeof layout?.applyLayoutScale === 'boolean'
      ? layout.applyLayoutScale
      : undefined;

  const sidebarWidth = toOptionalNonNegativeNumber(layout?.sidebarWidthPx);
  const sidebarPadding =
    sidebarWidth !== undefined ? `${sidebarWidth}px` : undefined;

  const bottomReserve = toOptionalNonNegativeNumber(
    layout?.sidebarBottomReservePx,
  );
  const serviceBarHeight = toOptionalNonNegativeNumber(
    layout?.serviceBarHeightPx,
  );
  const bottomPadding =
    bottomReserve !== undefined || serviceBarHeight !== undefined
      ? `${(bottomReserve ?? 0) + (serviceBarHeight ?? 0)}px`
      : undefined;

  const sidebarPosition =
    layout?.sidebarPosition === 'right' || layout?.sidebarPosition === 'bottom'
      ? layout.sidebarPosition
      : undefined;

  const hasLocation = Boolean(locationInstructions);
  const hasLayout = Boolean(
    dimensions ||
      applyLayoutScale !== undefined ||
      sidebarPadding !== undefined ||
      bottomPadding !== undefined ||
      sidebarPosition !== undefined,
  );

  return {
    environment,
    location,
    locationInstructions,
    dimensions,
    applyLayoutScale,
    sidebarPadding,
    bottomPadding,
    sidebarPosition,
    hasLocation,
    hasLayout,
  };
}

export function parsePlayerAppActionMessage(
  raw: unknown,
): ParsedPlayerAppAction | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const msg = raw as Record<string, unknown>;
  if (msg.type !== PLAYER_APP_ACTION_TYPE) {
    return null;
  }

  const action = toOptionalString(msg.action);
  if (!action) {
    return null;
  }

  const command = toOptionalString(msg.command);
  const button = toOptionalString(msg.button);
  const gesture = toOptionalString(msg.gesture);
  const reason = toOptionalString(msg.reason);

  if (
    action === 'toggle-close' &&
    (command !== undefined || button !== undefined || gesture !== undefined) &&
    !isToggleCloseCommand({ command, button, gesture })
  ) {
    return null;
  }

  return {
    action,
    reason,
    command,
    button,
    gesture,
  };
}
