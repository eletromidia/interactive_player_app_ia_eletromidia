import {
  type ScreenEnvironment,
  type SecondaryWindowContextPayload,
  getInjectedSecondaryContext,
  getSecondaryWindowBridge,
} from "../screenEnvironment";

/**
 * Contexto de localização e dimensões de tela do totem, obtido via
 * contexto injetado pela SecondaryWindowHost (`location`, `place`, `layout`)
 * ou fallback de `cache/dados_predio.xml`.
 */
export interface LocationContext {
  nome?: string;
  ambiente?: string;
  endereco?: string;
  numero?: string;
  bairro?: string;
  regiao?: string;
  cidade?: string;
  uf?: string;
  estado?: string;
  cep?: string;
  latitude?: string;
  longitude?: string;
  channelWidth?: number;
  channelHeight?: number;
  rotation?: number;
}

export interface PlayerScreenDimensions {
  width: number;
  height: number;
  rotate: number;
}

export type PlayerRuntimeContextSource =
  | "player"
  | "dados_predio"
  | "merged"
  | "none";

export interface PlayerRuntimeContext {
  source?: PlayerRuntimeContextSource;
  location: LocationContext;
  dimensions: PlayerScreenDimensions | null;
  locationInstructions: string;
}

/** Nunca atrasa o inicio da conversa por causa da localizacao. */
const LOCATION_FETCH_TIMEOUT_MS = 2000;
const BRIDGE_CONTEXT_TIMEOUT_MS = 1200;

function toOptionalString(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text.length > 0 ? text : undefined;
}

function toOptionalPositiveNumber(value: unknown): number | undefined {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : undefined;
}

function toOptionalAngle(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function readTag(xml: Document, tag: string): string | undefined {
  const value = xml.getElementsByTagName(tag)[0]?.textContent?.trim();
  return value ? value : undefined;
}

export function parseLocationContext(xmlText: string): LocationContext {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    return {};
  }

  const bairro = readTag(doc, "bairro");
  const regiao = readTag(doc, "regiao") ?? bairro;
  const uf = readTag(doc, "uf");
  const estado = readTag(doc, "estado") ?? uf;

  return {
    nome: readTag(doc, "nome"),
    ambiente: readTag(doc, "ambiente"),
    endereco: readTag(doc, "endereco"),
    numero: readTag(doc, "numero"),
    bairro: bairro ?? regiao,
    regiao,
    cidade: readTag(doc, "cidade"),
    uf: uf ?? estado,
    estado,
    cep: readTag(doc, "cep"),
    latitude: readTag(doc, "latitude"),
    longitude: readTag(doc, "longitude"),
    channelWidth: toOptionalPositiveNumber(readTag(doc, "channel_w")),
    channelHeight: toOptionalPositiveNumber(readTag(doc, "channel_h")),
    rotation: toOptionalAngle(readTag(doc, "rotacao")),
  };
}

export function extractDimensionsFromLocation(
  context: LocationContext,
): PlayerScreenDimensions | null {
  if (context.channelWidth && context.channelHeight) {
    return {
      width: context.channelWidth,
      height: context.channelHeight,
      rotate: context.rotation ?? 0,
    };
  }
  return null;
}

export function extractPlayerRuntimeContext(
  payload: SecondaryWindowContextPayload | null | undefined,
): PlayerRuntimeContext {
  if (!payload || typeof payload !== "object") {
    return {
      source: "none",
      location: {},
      dimensions: null,
      locationInstructions: "",
    };
  }

  const loc = payload.context?.location;
  const place = payload.context?.place;
  const placeLoc = place?.location;
  const appPlace = payload.appData?.place;
  const ctxLayout = payload.context?.layout ?? payload.layout;

  const bairro =
    toOptionalString(loc?.bairro) ??
    toOptionalString(placeLoc?.bairro) ??
    toOptionalString(appPlace?.neighborhood);
  const uf =
    toOptionalString(loc?.uf) ??
    toOptionalString(placeLoc?.uf) ??
    toOptionalString(appPlace?.uf);

  const channelWidth =
    toOptionalPositiveNumber(appPlace?.channelWidth) ??
    toOptionalPositiveNumber(ctxLayout?.fullWidth);
  const channelHeight =
    toOptionalPositiveNumber(appPlace?.channelHeight) ??
    toOptionalPositiveNumber(ctxLayout?.fullHeight);
  const rotation =
    toOptionalAngle(appPlace?.rotation) ??
    toOptionalAngle(ctxLayout?.rotate) ??
    0;

  const location: LocationContext = {
    nome:
      toOptionalString(place?.nome) ??
      toOptionalString(appPlace?.name) ??
      toOptionalString(place?.nomeTemplate),
    ambiente: toOptionalString(appPlace?.displayName),
    endereco:
      toOptionalString(loc?.endereco) ??
      toOptionalString(placeLoc?.endereco) ??
      toOptionalString(appPlace?.address),
    numero:
      toOptionalString(loc?.numero) ??
      toOptionalString(placeLoc?.numero) ??
      toOptionalString(appPlace?.number),
    bairro,
    regiao: bairro,
    cidade:
      toOptionalString(loc?.cidade) ??
      toOptionalString(placeLoc?.cidade) ??
      toOptionalString(appPlace?.city),
    uf,
    estado: uf,
    cep: toOptionalString(loc?.cep) ?? toOptionalString(placeLoc?.cep),
    latitude:
      toOptionalString(loc?.latitude) ?? toOptionalString(placeLoc?.latitude),
    longitude:
      toOptionalString(loc?.longitude) ?? toOptionalString(placeLoc?.longitude),
    channelWidth,
    channelHeight,
    rotation,
  };

  const dimensions = extractDimensionsFromLocation(location);
  const locationInstructions = formatLocationContext(location);

  return {
    source: locationInstructions || dimensions ? "player" : "none",
    location,
    dimensions,
    locationInstructions,
  };
}

export function formatLocationContext(context: LocationContext): string {
  const endereco = [context.endereco, context.numero]
    .filter(Boolean)
    .join(", ");
  const bairro = context.bairro ?? context.regiao;
  const estado = context.uf ?? context.estado;
  const place = [endereco, bairro, context.cidade, estado, context.cep]
    .filter(Boolean)
    .join(" — ");

  const pieces: string[] = [];
  if (context.ambiente) pieces.push(context.ambiente);
  if (place) pieces.push(place);
  if (context.latitude && context.longitude) {
    pieces.push(`coordenadas ${context.latitude}, ${context.longitude}`);
  }

  if (pieces.length === 0) {
    return "";
  }

  const totem = context.nome ? ` (totem ${context.nome})` : "";
  return (
    `Contexto de localização${totem}: você opera em ${pieces.join(". ")}. ` +
    "Assuma esta localização como o local atual do usuário, a menos que ele peça explicitamente outro lugar. " +
    "Sempre que o usuário pedir informações que dependam de local ou tempo real — como trânsito, clima/previsão do tempo, transporte público (ônibus, metrô, linhas, rotas e horários), estabelecimentos próximos ou serviços da região — utilize a busca na internet (web_search) usando esta localização e coordenadas antes de responder, sem inventar dados que não estejam verificados."
  );
}

const LATIN1_ENCODING_RE = /^(iso-?8859-1|latin-?1|windows-1252|cp1252)$/i;

async function decodeXmlResponse(response: Response): Promise<string> {
  if (typeof response.arrayBuffer !== "function") {
    return response.text();
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  const headAscii = Array.from(bytes.slice(0, 160), (b) =>
    b >= 32 && b < 127 ? String.fromCharCode(b) : " ",
  ).join("");
  const xmlEncoding = headAscii
    .match(/encoding\s*=\s*["']([^"']+)["']/i)?.[1]
    ?.trim();
  const contentTypeCharset = response.headers
    ?.get?.("content-type")
    ?.match(/charset\s*=\s*([^\s;]+)/i)?.[1]
    ?.trim();
  const declaredEncoding = xmlEncoding || contentTypeCharset;

  if (declaredEncoding && LATIN1_ENCODING_RE.test(declaredEncoding)) {
    return new TextDecoder("iso-8859-1").decode(bytes);
  }

  const utf8Text = new TextDecoder("utf-8").decode(bytes);
  if (utf8Text.includes("\uFFFD")) {
    return new TextDecoder("iso-8859-1").decode(bytes);
  }
  return utf8Text;
}

async function fetchDadosPredioContext(): Promise<PlayerRuntimeContext> {
  if (typeof fetch !== "function") {
    return {
      source: "none",
      location: {},
      dimensions: null,
      locationInstructions: "",
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    LOCATION_FETCH_TIMEOUT_MS,
  );

  try {
    const url = new URL(
      "/elemidia_v4/cache/dados_predio.xml",
      window.location.origin,
    );
    const response = await fetch(url.toString(), { signal: controller.signal });

    if (!response.ok) {
      return {
        source: "none",
        location: {},
        dimensions: null,
        locationInstructions: "",
      };
    }

    const location = parseLocationContext(await decodeXmlResponse(response));
    const dimensions = extractDimensionsFromLocation(location);
    const locationInstructions = formatLocationContext(location);
    return {
      source: locationInstructions || dimensions ? "dados_predio" : "none",
      location,
      dimensions,
      locationInstructions,
    };
  } catch {
    return {
      source: "none",
      location: {},
      dimensions: null,
      locationInstructions: "",
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchBridgeSecondaryContext(
  win: Window,
): Promise<SecondaryWindowContextPayload | null> {
  const bridge = getSecondaryWindowBridge(win);
  if (typeof bridge?.getSecondaryContext !== "function") {
    return null;
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const payload = await Promise.race([
      bridge.getSecondaryContext(),
      new Promise<null>((resolve) => {
        timeoutId = setTimeout(() => resolve(null), BRIDGE_CONTEXT_TIMEOUT_MS);
      }),
    ]);
    return payload && typeof payload === "object" ? payload : null;
  } catch {
    return null;
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}

function mergeRuntimeContexts(
  primary: PlayerRuntimeContext,
  fallback: PlayerRuntimeContext,
): PlayerRuntimeContext {
  const mergedLocation: LocationContext = {
    nome: primary.location.nome ?? fallback.location.nome,
    ambiente: primary.location.ambiente ?? fallback.location.ambiente,
    endereco: primary.location.endereco ?? fallback.location.endereco,
    numero: primary.location.numero ?? fallback.location.numero,
    bairro: primary.location.bairro ?? fallback.location.bairro,
    regiao: primary.location.regiao ?? fallback.location.regiao,
    cidade: primary.location.cidade ?? fallback.location.cidade,
    uf: primary.location.uf ?? fallback.location.uf,
    estado: primary.location.estado ?? fallback.location.estado,
    cep: primary.location.cep ?? fallback.location.cep,
    latitude: primary.location.latitude ?? fallback.location.latitude,
    longitude: primary.location.longitude ?? fallback.location.longitude,
    channelWidth:
      primary.location.channelWidth ?? fallback.location.channelWidth,
    channelHeight:
      primary.location.channelHeight ?? fallback.location.channelHeight,
    rotation: primary.location.rotation ?? fallback.location.rotation,
  };

  const dimensions =
    primary.dimensions ??
    fallback.dimensions ??
    extractDimensionsFromLocation(mergedLocation);
  const locationInstructions = formatLocationContext(mergedLocation);
  const hasPrimary = Boolean(
    primary.locationInstructions || primary.dimensions,
  );
  const hasFallback = Boolean(
    fallback.locationInstructions || fallback.dimensions,
  );
  const source: PlayerRuntimeContextSource =
    hasPrimary && hasFallback
      ? "merged"
      : hasPrimary
        ? "player"
        : hasFallback
          ? "dados_predio"
          : "none";

  return {
    source,
    location: mergedLocation,
    dimensions,
    locationInstructions,
  };
}

export async function loadPlayerRuntimeContext(
  environment: ScreenEnvironment = "container",
  win: Window = window,
): Promise<PlayerRuntimeContext> {
  if (environment === "mub-rua") {
    const injected = getInjectedSecondaryContext(win);
    const secondaryPayload =
      injected ?? (await fetchBridgeSecondaryContext(win));

    if (secondaryPayload) {
      const fromPlayer = extractPlayerRuntimeContext(secondaryPayload);
      if (fromPlayer.locationInstructions && fromPlayer.dimensions) {
        return fromPlayer;
      }
      const xmlFallback = await fetchDadosPredioContext();
      return mergeRuntimeContexts(fromPlayer, xmlFallback);
    }
  }

  return fetchDadosPredioContext();
}

/** Busca instruções de localização conforme o ambiente ativo. Falha silenciosamente (''). */
export async function loadLocationInstructions(
  environment: ScreenEnvironment = "container",
  win: Window = window,
): Promise<string> {
  const runtime = await loadPlayerRuntimeContext(environment, win);
  return runtime.locationInstructions;
}
