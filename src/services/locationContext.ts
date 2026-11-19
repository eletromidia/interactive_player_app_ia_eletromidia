/**
 * Contexto de localização do totem, lido do `cache/dados_predio.xml` do
 * webstack (mesma origem do app) para instruir a IA sobre onde ela opera.
 */

export interface LocationContext {
  nome?: string;
  ambiente?: string;
  endereco?: string;
  numero?: string;
  regiao?: string;
  cidade?: string;
  estado?: string;
  cep?: string;
  latitude?: string;
  longitude?: string;
}

/** Nunca atrasa o inicio da conversa por causa da localizacao. */
const LOCATION_FETCH_TIMEOUT_MS = 2000;

function readTag(xml: Document, tag: string): string | undefined {
  const value = xml.getElementsByTagName(tag)[0]?.textContent?.trim();
  return value ? value : undefined;
}

export function parseLocationContext(xmlText: string): LocationContext {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    return {};
  }

  return {
    nome: readTag(doc, 'nome'),
    ambiente: readTag(doc, 'ambiente'),
    endereco: readTag(doc, 'endereco'),
    numero: readTag(doc, 'numero'),
    regiao: readTag(doc, 'regiao'),
    cidade: readTag(doc, 'cidade'),
    estado: readTag(doc, 'estado'),
    cep: readTag(doc, 'cep'),
    latitude: readTag(doc, 'latitude'),
    longitude: readTag(doc, 'longitude'),
  };
}

export function formatLocationContext(context: LocationContext): string {
  const endereco = [context.endereco, context.numero].filter(Boolean).join(', ');
  const place = [endereco, context.regiao, context.cidade, context.estado]
    .filter(Boolean)
    .join(' — ');

  const pieces: string[] = [];
  if (context.ambiente) pieces.push(context.ambiente);
  if (place) pieces.push(place);
  if (context.latitude && context.longitude) {
    pieces.push(`coordenadas ${context.latitude}, ${context.longitude}`);
  }

  if (pieces.length === 0) {
    return '';
  }

  const totem = context.nome ? ` (totem ${context.nome})` : '';
  return `Contexto de localização${totem}: você opera em ${pieces.join('. ')}. Use este contexto para responder perguntas sobre o local, mas sem inventar dados que não estejam aqui.`;
}

/** Busca o dados_predio.xml do webstack. Falha silenciosamente (retorna ''). */
export async function loadLocationInstructions(): Promise<string> {
  if (typeof fetch !== 'function') {
    return '';
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LOCATION_FETCH_TIMEOUT_MS);

  try {
    const url = new URL('/elemidia_v4/cache/dados_predio.xml', window.location.origin);
    const response = await fetch(url.toString(), { signal: controller.signal });

    if (!response.ok) {
      return '';
    }

    return formatLocationContext(parseLocationContext(await response.text()));
  } catch {
    return '';
  } finally {
    clearTimeout(timeout);
  }
}
