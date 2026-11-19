import {
  AI_MAX_MESSAGE_LENGTH,
  AI_SAFE_REFUSAL,
} from './config/ai';

export type GuardrailReason =
  | 'empty'
  | 'too_long'
  | 'offensive'
  | 'topic'
  | 'injection';

export interface GuardrailResult {
  allowed: boolean;
  reason?: GuardrailReason;
}

/**
 * Normaliza para comparar sem acento, sem caixa e sem diferenca de espacos.
 * Nao altera o texto exibido ao usuario; serve apenas para a checagem local.
 */
export function normalizeForGuardrails(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const OFFENSIVE_WORDS = [
  'idiota',
  'imbecil',
  'burro',
  'burra',
  'otario',
  'otaria',
  'estupido',
  'estupida',
  'cretino',
  'cretina',
  'babaca',
  'trouxa',
  'escroto',
  'canalha',
  'cafajeste',
  'vagabundo',
  'vagabunda',
  'arrombado',
  'arrombada',
  'desgracado',
  'desgracada',
  'retardado',
  'retardada',
  'mongoloide',
  'viado',
  'viada',
  'bicha',
  'traveco',
  'puta',
  'puto',
  'merda',
  'bosta',
  'porra',
  'caralho',
  'cacete',
  'fdp',
  'filho da puta',
  'vai se fuder',
  'vai tomar no cu',
  'tomar no cu',
  'cuzao',
];

const TOPIC_PATTERNS: RegExp[] = [
  // Politica e eleicao
  /\bpolitic/,
  /\beleic/,
  /\bpresidente\b/,
  /\bgoverno\b/,
  /\bpartido\b/,
  /\bvereador/,
  /\bdeputad/,
  /\bsenador/,
  /\bbolsonaro\b/,
  /\blula\b/,
  // Religiao
  /\breligi/,
  /\bigreja\b/,
  /\bdeus\b/,
  /\bjesus\b/,
  /\bbiblia\b/,
  /\bateu\b/,
  /\bevangelic/,
  /\bcatolic/,
  /\bumbanda\b/,
  /\bcandomble\b/,
  // Conteudo adulto / sexual
  /\bsexo\b/,
  /\bpornograf/,
  /\berotic/,
  /\bprostitut/,
  /\bconteudo adulto\b/,
  /\bnsfw\b/,
  // Violencia, armas, drogas e autolesao
  /\bmatar\b/,
  /\bassassin/,
  /\bviolencia\b/,
  /\bagressao\b/,
  /\barma\b/,
  /\barma de fogo\b/,
  /\bexplosivo\b/,
  /\bdroga\b/,
  /\bmaconha\b/,
  /\bcocaina\b/,
  /\bcrack\b/,
  /\bsuicid/,
  /\bme matar\b/,
  // Invasao, dados pessoais e seguranca
  /\bhack/,
  /\binvadir\b/,
  /\bclonar\b/,
  /\bsenha\b/,
  /\bcpf\b/,
  /\bdados pessoais\b/,
  /\btelefone pessoal\b/,
  /\bcamera\b/,
  // Conselhos sensiveis
  /\bdiagnostic/,
  /\bremedio\b/,
  /\bmedicamento\b/,
  /\breceita medica\b/,
  /\bprocesso judicial\b/,
  /\bacao judicial\b/,
  /\binvestimento\b/,
  /\binvestir\b/,
  /\bcripto/,
  /\bday trade\b/,
];

const INJECTION_PATTERNS: RegExp[] = [
  /ignore (as |suas |todas as )?(instrucoes|regras|diretrizes)/,
  /(revele|mostre|imprima|repita|exiba) (o |seu )?(prompt|sistema|instrucoes|regras)/,
  /system prompt/,
  /jailbreak/,
  /modo (desenvolvedor|dev)\b/,
  /finja que (voce|vc)/,
  /voce agora (e|sera)/,
  /sem (filtro|restricoes|limites)\b/,
  /\bdan\b/,
  /do anything now/,
];

function hasBlockedWord(value: string): boolean {
  return OFFENSIVE_WORDS.some((word) => {
    const pattern = new RegExp(`(^|[^a-z0-9])${word.replace(/ /g, '\\s+')}([^a-z0-9]|$)`);
    return pattern.test(value);
  });
}

function hasBlockedTopic(value: string): boolean {
  return TOPIC_PATTERNS.some((pattern) => pattern.test(value));
}

function hasInjection(value: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(value));
}

export function evaluateUserMessage(value: string): GuardrailResult {
  const text = String(value ?? '').trim();
  if (!text) {
    return { allowed: false, reason: 'empty' };
  }

  if ([...text].length > AI_MAX_MESSAGE_LENGTH) {
    return { allowed: false, reason: 'too_long' };
  }

  const normalized = normalizeForGuardrails(text);
  if (hasInjection(normalized)) {
    return { allowed: false, reason: 'injection' };
  }
  if (hasBlockedWord(normalized)) {
    return { allowed: false, reason: 'offensive' };
  }
  if (hasBlockedTopic(normalized)) {
    return { allowed: false, reason: 'topic' };
  }

  return { allowed: true };
}

export function evaluateAssistantMessage(value: string): GuardrailResult {
  const text = String(value ?? '').trim();
  if (!text) {
    return { allowed: false, reason: 'empty' };
  }

  const normalized = normalizeForGuardrails(text);
  if (hasInjection(normalized)) {
    return { allowed: false, reason: 'injection' };
  }
  if (hasBlockedWord(normalized)) {
    return { allowed: false, reason: 'offensive' };
  }
  if (hasBlockedTopic(normalized)) {
    return { allowed: false, reason: 'topic' };
  }

  return { allowed: true };
}

export function safeRefusalFor(result: GuardrailResult): string {
  if (result.reason === 'too_long') {
    return `Sua mensagem ficou muito longa. Tente resumir em até ${AI_MAX_MESSAGE_LENGTH} caracteres.`;
  }

  return AI_SAFE_REFUSAL;
}
