import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AI_APP_NAME,
  AI_ERROR_REPLY,
  AI_MIC_UNAVAILABLE,
  AI_PROXY_UNAVAILABLE,
  buildSessionInstructions,
  hasAssistantCloseTag,
  isAiMockMode,
  stripAssistantCloseTag,
} from './config/ai';
import { useAnalytics } from './context/AnalyticsContext';
import {
  computePlayerLayoutStyle,
  readPlayerBottomPadding,
  readPlayerSidebarPadding,
} from './playerLayout';
import { startLiveSession, type LiveSession } from './services/liveService';
import {
  type PlayerRuntimeContext,
  type PlayerScreenDimensions,
  extractPlayerRuntimeContext,
  loadPlayerRuntimeContext,
} from './services/locationContext';
import {
  type SecondaryWindowCommandEvent,
  type SecondaryWindowContextPayload,
  closeSecondaryApp,
  detectScreenEnvironment,
  getSecondaryWindowBridge,
  hasPlayerAppliedLayoutScale,
  isToggleCloseCommand,
  setSecondaryIdlePaused,
} from './screenEnvironment';

const INACTIVITY_TIMEOUT_MS = 20000;
// MUB de rua (janela secundaria, sem touch): 30s sem interacao fecha o app,
// contados apenas apos o LLM concluir reasoning/resposta final e o audio terminar.
const STREET_INACTIVITY_TIMEOUT_MS = 30000;
const PLAYER_IDLE_RESET_CHANNEL = 'secondary-window:reset-idle';
/** Espera a despedida falada da IA terminar antes de fechar. */
const END_CONVERSATION_DELAY_MS = 5000;
/**
 * Evita que o evento do mesmo toque/clique de abertura feche a janela logo no 1o segundo.
 */
const TOGGLE_CLOSE_GRACE_MS = 1000;
/**
 * Enquanto houver atividade recente nos ultimos 30s o app renova o guardrail
 * do player continuamente (sessao sem limite maximo de duracao).
 */
const KEEPALIVE_ACTIVITY_WINDOW_MS = 30000;
/**
 * Teto de seguranca caso a resposta/delegacao morra sem evento final.
 */
const AWAITING_RESPONSE_MAX_MS = 180000;

/**
 * Fallback deterministico para encerrar a conversa: so com intencao REAL de
 * encerrar. Verbo solto nao fecha ("que horas fecha o abrigo?") — exige o
 * objeto (a conversa/o chat/o app) ou despedida direta.
 */
const END_CONVERSATION_PHRASE_RE =
  /(\btchau\b|\bat[eé]\s+(?:mais|logo|breve)\b|\badeus\b|\bera\s+s[oó]\s+isso\b|\bj[aá]\s+terminei\b|\bn[aã]o\s+preciso\s+de\s+mais\s+nada\b|(?:encerra|encerrar|finaliza|finalizar|fecha|fechar|termina|terminar|desliga|desligar)\s+(?:a\s+conversa|essa\s+conversa|o\s+chat|esse\s+chat|o\s+app|o\s+aplicativo|o\s+atendimento|a\s+chamada|essa\s+chamada|aqui|por\s+aqui|pra\s+mim|para\s+mim|isso|tudo)\b|\bpode\s+(?:fechar|encerrar|finalizar|desligar|sair)\b|\bquero\s+(?:fechar|encerrar|finalizar|sair)\b)/i;

const ASSISTANT_PREAMBLE_RE =
  /(vou\s+(?:verificar|checar|pesquisar|buscar|consultar|olhar|conferir)|deixa\s+eu\s+(?:verificar|checar|pesquisar|buscar|ver|conferir)|um\s+(?:instante|momento|segundo)|s[oó]\s+um\s+(?:instante|momento|segundo)|aguarde|estou\s+(?:verificando|pesquisando|buscando|consultando))/i;

type ChatRole = 'user' | 'assistant';
type ConnectionState = 'live' | 'offline' | 'mock';
type VoicePhase = 'idle' | 'connecting' | 'live';

interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  streaming?: boolean;
}

let messageCounter = 0;

function nextMessageId(): string {
  messageCounter += 1;
  return `ia-message-${Date.now()}-${messageCounter}`;
}

function SparkIcon() {
  return (
    <svg aria-hidden="true" className="ia-icon ia-icon--spark" viewBox="0 0 32 32">
      <path d="M16 2c.6 7.1 6.9 13.4 14 14-7.1.6-13.4 6.9-14 14-.6-7.1-6.9-13.4-14-14C9.1 15.4 15.4 9.1 16 2Z" />
    </svg>
  );
}

function MicIcon() {
  return (
    <svg aria-hidden="true" className="ia-icon" viewBox="0 0 24 24">
      <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg aria-hidden="true" className="ia-icon" viewBox="0 0 24 24">
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

function RestartIcon() {
  return (
    <svg aria-hidden="true" className="ia-icon" viewBox="0 0 24 24">
      <path d="M4 11a8 8 0 1 1 2.3 6.1" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
      <path d="M4 5v6h6" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}

function connectionLabel(state: ConnectionState): string {
  if (state === 'offline') return 'Sem conexão';
  if (state === 'mock') return 'Modo demonstração';
  return 'Ao vivo';
}

function voiceHint(phase: VoicePhase): string {
  if (phase === 'connecting') return 'Conectando ao assistente...';
  if (phase === 'live') return 'Pode falar — a conversa é contínua';
  return 'Toque no microfone para falar';
}

export default function App() {
  const analytics = useAnalytics();
  const environment = detectScreenEnvironment();
  const hasTrackedPageViewRef = useRef(false);
  const [sidebarPadding, setSidebarPadding] = useState(() => readPlayerSidebarPadding());
  const [bottomPadding, setBottomPadding] = useState(readPlayerBottomPadding);
  const [playerDimensions, setPlayerDimensions] =
    useState<PlayerScreenDimensions | null>(null);
  const [playerAppliedScale, setPlayerAppliedScale] = useState(() =>
    hasPlayerAppliedLayoutScale(),
  );
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const [started, setStarted] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [connection, setConnection] = useState<ConnectionState>(
    isAiMockMode() ? 'mock' : 'live',
  );

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const lastActivityRef = useRef(Date.now());
  const sessionRef = useRef<LiveSession | null>(null);
  const streamingIdRef = useRef<string | null>(null);

  // Estados em que o fechamento por inatividade NUNCA pode disparar:
  // conexao subindo, raciocinio/busca/resposta do LLM pendente ou audio da IA tocando.
  const awaitingResponseSinceRef = useRef<number | null>(null);
  const assistantSpeakingRef = useRef(false);
  const delegationActiveRef = useRef(false);
  const mountedAtRef = useRef(Date.now());
  const lastIdlePausedRef = useRef<boolean | null>(null);

  const syncPlayerIdlePause = useCallback(
    (paused: boolean) => {
      if (environment !== 'mub-rua') {
        return;
      }
      if (lastIdlePausedRef.current === paused) {
        return;
      }
      lastIdlePausedRef.current = paused;
      setSecondaryIdlePaused(paused);
    },
    [environment],
  );

  const isWaitingForSystem = useCallback((): boolean => {
    if (phase === 'connecting' || assistantSpeakingRef.current) {
      return true;
    }
    const since = awaitingResponseSinceRef.current;
    if (since === null) {
      return false;
    }
    return Date.now() - since < AWAITING_RESPONSE_MAX_MS;
  }, [phase]);


  useEffect(() => {
    if (hasTrackedPageViewRef.current) {
      return;
    }

    hasTrackedPageViewRef.current = true;
    analytics.send('page_view', { page: 'ia', title: AI_APP_NAME });
    // Hora exata de entrada no app (o usuario abriu o app no player).
    analytics.send('user_start', { at: new Date().toISOString(), app: 'ia' });
  }, [analytics]);

  // Toda decisao relevante passa pelo console: o player engancha o console da
  // janela e grava em logs/app_console-*.txt (ver SecondaryWindowHost).
  useEffect(() => {
    console.info(
      `[ia] boot env=${environment} viewport=${window.innerWidth}x${window.innerHeight}` +
        ` autostart=${environment === 'mub-rua' ? 'sim' : 'nao'}`
    );
  }, [environment]);

  useEffect(() => {
    const updatePaddingAndViewport = () => {
      setSidebarPadding(readPlayerSidebarPadding());
      setBottomPadding(readPlayerBottomPadding());
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
      });
    };

    window.addEventListener('storage', updatePaddingAndViewport);
    window.addEventListener('resize', updatePaddingAndViewport);

    return () => {
      window.removeEventListener('storage', updatePaddingAndViewport);
      window.removeEventListener('resize', updatePaddingAndViewport);
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView?.({ block: 'end', behavior: 'smooth' });
  }, [messages, phase]);


  useEffect(() => {
    return () => {
      sessionRef.current?.stop();
    };
  }, []);

  // Segura a navegacao do container enquanto a conversa esta ativa: bloqueia
  // troca de app e aborta o retorno por inatividade. Tambem renova a atividade
  // periodicamente, porque durante o audio o usuario nao toca na tela.
  const holding = started && phase !== 'idle';

  useEffect(() => {
    if (typeof window === 'undefined' || window.parent === window) {
      return;
    }

    const post = (data: unknown) => window.parent.postMessage(data, '*');

    if (!holding) {
      post({ type: 'PLAYER_APP_HOLD', active: false });
      return;
    }

    post({ type: 'PLAYER_APP_HOLD', active: true });
    post({ type: 'PLAYER_IFRAME_USER_ACTIVITY' });

    const keepAlive = window.setInterval(() => {
      post({ type: 'PLAYER_IFRAME_USER_ACTIVITY' });
    }, 10000);

    return () => {
      window.clearInterval(keepAlive);
      post({ type: 'PLAYER_APP_HOLD', active: false });
    };
  }, [holding]);

  // MUB de rua: renova o guardrail de inatividade da janela secundaria do
  // player enquanto houver atividade de conversa. Sem atividade recente o app
  // para de renovar de proposito: o guardrail de 60s do player recolhe a
  // janela de quem saiu do abrigo — e nao corta pausas normais de conversa.
  useEffect(() => {
    if (environment !== 'mub-rua' || !holding) {
      return;
    }

    const resetPlayerIdle = () => {
      const recentActivity =
        Date.now() - lastActivityRef.current <= KEEPALIVE_ACTIVITY_WINDOW_MS;
      // Resposta/ conexao em andamento tambem contam: a IA pode estar
      // verificando algo (delegacao) sem nenhum texto novo.
      if (!recentActivity && !isWaitingForSystem()) {
        return;
      }
      getSecondaryWindowBridge()?.ipcRenderer?.sendMessage?.(
        PLAYER_IDLE_RESET_CHANNEL,
        [],
      );
    };

    resetPlayerIdle();
    const playerIdleKeepAlive = window.setInterval(resetPlayerIdle, 10000);

    return () => {
      window.clearInterval(playerIdleKeepAlive);
    };
  }, [environment, holding, isWaitingForSystem]);

  const pushMessage = useCallback((message: Omit<ChatMessage, 'id'>) => {
    setMessages((current) => [...current, { id: nextMessageId(), ...message }]);
  }, []);

  const stopConversation = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setPhase('idle');
    analytics.send('conversation_end', { reason: 'stop' });
  }, [analytics]);

  const resetConversation = useCallback(() => {
    sessionRef.current?.stop();
    sessionRef.current = null;
    setMessages([]);
    setPhase('idle');
    setStarted(false);
    setConnection(isAiMockMode() ? 'mock' : 'live');
    analytics.send('conversation_end', { reason: 'reset' });
  }, [analytics]);

  // Encerramento da conversa: inatividade (MUB de rua), comando do LLM
  // (end_conversation) ou segundo clique no botao fisico.
  // No MUB de rua fecha a janela secundaria do player; no container devolve o convite.
  const pendingEndTimeoutRef = useRef<number | null>(null);

  const cancelScheduledEnd = useCallback(() => {
    if (pendingEndTimeoutRef.current === null) return;
    window.clearTimeout(pendingEndTimeoutRef.current);
    pendingEndTimeoutRef.current = null;
    console.info('[ia] encerramento cancelado: morador voltou a falar');
  }, []);

  const endConversation = useCallback(
    (origin: 'inactivity' | 'llm' | 'button') => {
      cancelScheduledEnd();
      awaitingResponseSinceRef.current = null;
      assistantSpeakingRef.current = false;
      delegationActiveRef.current = false;
      syncPlayerIdlePause(false);

      console.info(`[ia] encerrando conversa: origem=${origin}`);
      console.info(
        origin === 'inactivity'
          ? '[App] 30s sem atividade no MUB de rua: fechando a janela.'
          : origin === 'button'
            ? '[App] Botao pressionado com app aberto: fechando a janela.'
            : '[App] Conversa encerrada pelo morador/IA: fechando o app.',
      );
      sessionRef.current?.stop();
      sessionRef.current = null;

      const analyticsReason =
        origin === 'inactivity'
          ? 'inactivity-close'
          : origin === 'button'
            ? 'button-toggle'
            : 'llm-end';
      analytics.send('conversation_end', { reason: analyticsReason });

      if (environment === 'mub-rua') {
        const closeReason =
          origin === 'inactivity'
            ? 'inactivity'
            : origin === 'button'
              ? 'button-toggle'
              : 'conversation-end';
        closeSecondaryApp(closeReason);
        return;
      }

      // Container: sem janela para fechar, volta ao convite.
      resetConversation();
    },
    [
      analytics,
      cancelScheduledEnd,
      environment,
      resetConversation,
      syncPlayerIdlePause,
    ],
  );

  /**
   * Encerramento agendado: espera a despedida falada da IA terminar (~5s)
   * antes de fechar. Se o morador voltar a falar nesse intervalo, cancela.
   */
  const scheduleEnd = useCallback(
    (delayMs: number) => {
      if (pendingEndTimeoutRef.current !== null) return;
      pendingEndTimeoutRef.current = window.setTimeout(() => {
        pendingEndTimeoutRef.current = null;
        endConversation('llm');
      }, delayMs);
    },
    [endConversation],
  );

  const streamingIdsRef = useRef<{ user?: string; assistant?: string }>({});

  const upsertTranscript = useCallback((role: ChatRole, text: string, final: boolean) => {
    setMessages((current) => {
      const id = streamingIdsRef.current[role];

      if (id) {
        const updated = current.map((item) =>
          item.id === id ? { ...item, content: text, streaming: !final } : item,
        );
        if (final) delete streamingIdsRef.current[role];
        return updated;
      }

      const newId = nextMessageId();

      if (!final) {
        streamingIdsRef.current[role] = newId;
      }

      return [...current, { id: newId, role, content: text, streaming: !final }];
    });
  }, []);

  const startConversation = useCallback(async () => {
    lastActivityRef.current = Date.now();
    setStarted(true);
    setPhase('connecting');

    try {
      const session = await startLiveSession(
        {
        onStatus: (status, detail) => {
          console.info(`[ia] status ${status}${detail ? ` (${detail})` : ''}`);
          if (status === 'live') {
            // Renova a atividade: a conexao em si pode levar alguns segundos.
            lastActivityRef.current = Date.now();
            setPhase('live');
            setConnection('live');
          }

          if (status === 'closed') {
            awaitingResponseSinceRef.current = null;
            assistantSpeakingRef.current = false;
            delegationActiveRef.current = false;
            syncPlayerIdlePause(false);
            setPhase('idle');
          }

          if (status === 'error') {
            awaitingResponseSinceRef.current = null;
            assistantSpeakingRef.current = false;
            delegationActiveRef.current = false;
            syncPlayerIdlePause(false);
            setConnection('offline');
            setPhase('idle');
            pushMessage({
              role: 'assistant',
              content: detail ? `${AI_ERROR_REPLY} (${detail})` : AI_ERROR_REPLY,
            });
            analytics.send('error', { phase: 'live', reason: detail ?? 'live' });
          }
        },
        onUserTranscript: (text, final) => {
          lastActivityRef.current = Date.now();
          if (final && END_CONVERSATION_PHRASE_RE.test(text)) {
            // Loga apenas a palavra casada, nunca a fala completa (privacidade).
            const matched = text.match(END_CONVERSATION_PHRASE_RE)?.[0] ?? '';
            console.info(`[ia] encerramento agendado: frase casou "${matched}"`);
            scheduleEnd(END_CONVERSATION_DELAY_MS);
            upsertTranscript('user', text, final);
            return;
          }
          // Morador voltou a falar: encerramento agendado (se houver) cai.
          cancelScheduledEnd();
          if (final) {
            // Turno do morador completo: a resposta da IA fica pendente e pausa o idle do player.
            delegationActiveRef.current = false;
            awaitingResponseSinceRef.current = Date.now();
            syncPlayerIdlePause(true);
            console.info('[ia] turno do morador completo: aguardando resposta');
          }
          upsertTranscript('user', text, final);
        },
        onAssistantThinking: (thinking, reason) => {
          if (thinking) {
            delegationActiveRef.current = true;
            awaitingResponseSinceRef.current = Date.now();
            lastActivityRef.current = Date.now();
            syncPlayerIdlePause(true);
            console.info(`[ia] LLM pensando (${reason ?? 'reasoning'})`);
          }
        },
        onAssistantText: (text, final) => {
          lastActivityRef.current = Date.now();
          const hasCloseTag = hasAssistantCloseTag(text);
          const cleanText = stripAssistantCloseTag(text);
          if (cleanText || !final) {
            upsertTranscript('assistant', cleanText, final);
          }
          if (hasCloseTag) {
            console.info('[ia] tag de encerramento recebida do LLM');
            scheduleEnd(END_CONVERSATION_DELAY_MS);
            return;
          }
          if (final) {
            console.info('[ia] resposta final da IA recebida');
            // Em turnos diretos do gpt-live-1 (sem delegacao/reasoning e sem
            // preambulo de espera), nao chega response.done: libera a espera.
            if (
              !delegationActiveRef.current &&
              !ASSISTANT_PREAMBLE_RE.test(cleanText)
            ) {
              awaitingResponseSinceRef.current = null;
              syncPlayerIdlePause(assistantSpeakingRef.current);
            }
          }
        },
        onResponseDone: () => {
          // Fim real da resposta (response.done): garante liberacao apos delegacao/preambulo.
          delegationActiveRef.current = false;
          awaitingResponseSinceRef.current = null;
          lastActivityRef.current = Date.now();
          syncPlayerIdlePause(assistantSpeakingRef.current);
          console.info('[ia] resposta concluida (response.done)');
        },
        onAssistantSpeech: (speaking) => {
          // O audio da resposta pode continuar tocando depois da entrega do texto final:
          // enquanto assistantSpeakingRef for true, a contagem de 30s nao corre.
          assistantSpeakingRef.current = speaking;
          lastActivityRef.current = Date.now();
          syncPlayerIdlePause(speaking || awaitingResponseSinceRef.current !== null);
          if (speaking) {
            console.info('[ia] IA falando (audio ativo)');
          } else {
            console.info('[ia] IA terminou de falar');
          }
        },
        onMetrics: (event, props) => {
          analytics.send(event, props);
        },
        onEndRequested: () => {
          lastActivityRef.current = Date.now();
          // Espera a despedida falada terminar antes de fechar.
          scheduleEnd(END_CONVERSATION_DELAY_MS);
        },
        },
        {
          hudBottomPx:
            environment === 'container' ? Number.parseFloat(bottomPadding) || 0 : 0,
          instructions: buildSessionInstructions(locationInstructionsRef.current),
        },
      );

      sessionRef.current = session;
      // 'live' chega via onStatus quando o WebRTC de fato conecta
      // (liveService). Setar aqui mascararia a espera da conexao.
    } catch (error) {
      sessionRef.current = null;
      setPhase('idle');
      setConnection('offline');
      console.warn(
        '[App] Falha ao iniciar a sessão de voz.',
        error instanceof DOMException ? `${error.name}: ${error.message}` : error,
      );
      const errorText = [
        error instanceof Error ? error.name : '',
        error instanceof Error ? error.message : String(error ?? ''),
      ].join(' ');
      const message =
        /permission|denied|notallowed|not\s*found|devicesnotfound|overconstrained/i.test(errorText)
          ? AI_MIC_UNAVAILABLE
          : AI_PROXY_UNAVAILABLE;
      pushMessage({ role: 'assistant', content: message });
      analytics.send('error', { phase: 'start', reason: 'start' });
    }
  }, [
    analytics,
    bottomPadding,
    cancelScheduledEnd,
    endConversation,
    environment,
    pushMessage,
    scheduleEnd,
    syncPlayerIdlePause,
    upsertTranscript,
  ]);

  // Contexto de localizacao e dimensoes (SecondaryWindowContext ou dados_predio.xml).
  // Busca uma vez, nunca bloqueia a conversa por mais de 2s e falha em silencio.
  const locationInstructionsRef = useRef<string>('');
  const runtimePromiseRef = useRef<Promise<PlayerRuntimeContext> | null>(null);

  const logPlayerRuntimeContext = useCallback((ctx: PlayerRuntimeContext) => {
    const appliedScale = hasPlayerAppliedLayoutScale();
    setPlayerAppliedScale(appliedScale);
    const dimsLabel = ctx.dimensions
      ? `${ctx.dimensions.width}x${ctx.dimensions.height}@${ctx.dimensions.rotate}`
      : 'none';
    const localLabel =
      [
        ctx.location.endereco,
        ctx.location.bairro,
        ctx.location.cidade,
        ctx.location.uf,
      ]
        .filter(Boolean)
        .join(', ') || 'none';
    console.info(
      `[ia] contexto source=${ctx.source ?? 'none'} dims=${dimsLabel}` +
        ` local=${localLabel} playerScale=${appliedScale ? 'sim' : 'nao'}`,
    );
  }, []);

  const ensurePlayerRuntimeContext = useCallback((): Promise<PlayerRuntimeContext> => {
    if (!runtimePromiseRef.current) {
      runtimePromiseRef.current = loadPlayerRuntimeContext(environment)
        .catch(
          (): PlayerRuntimeContext => ({
            source: 'none',
            location: {},
            dimensions: null,
            locationInstructions: '',
          }),
        )
        .then((ctx) => {
          if (ctx.locationInstructions) {
            locationInstructionsRef.current = ctx.locationInstructions;
          }
          if (ctx.dimensions) {
            setPlayerDimensions(ctx.dimensions);
          }
          logPlayerRuntimeContext(ctx);
          return ctx;
        });
    }
    return runtimePromiseRef.current;
  }, [environment, logPlayerRuntimeContext]);

  useEffect(() => {
    void ensurePlayerRuntimeContext();

    if (environment !== 'mub-rua') {
      return undefined;
    }

    const handlePlayerReady = (event: Event) => {
      const detail = (event as CustomEvent<SecondaryWindowContextPayload>).detail;
      const extracted = extractPlayerRuntimeContext(detail);
      if (extracted.locationInstructions) {
        locationInstructionsRef.current = extracted.locationInstructions;
      }
      if (extracted.dimensions) {
        setPlayerDimensions(extracted.dimensions);
      }
      logPlayerRuntimeContext(extracted);
    };

    window.addEventListener('player:ready', handlePlayerReady);
    return () => {
      window.removeEventListener('player:ready', handlePlayerReady);
    };
  }, [ensurePlayerRuntimeContext, environment, logPlayerRuntimeContext]);

  // Inicializacao automatica: parametro de diagnostico (?autostart=1) ou
  // MUB de rua, onde nao existe toque para abrir o chat. Espera o contexto
  // de localizacao para a sessao ja nascer com o prompt completo.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (autoStartedRef.current) return;
    autoStartedRef.current = true;
    if (
      new URLSearchParams(window.location.search).get('autostart') === '1' ||
      environment === 'mub-rua'
    ) {
      void ensurePlayerRuntimeContext().then(() => startConversation());
    }
  }, [ensurePlayerRuntimeContext, environment, startConversation]);

  // MUB de rua: segunda apertada no botao fisico fecha o app de IA (toggle),
  // e responde ao fechamento gracioso solicitado pelo player.
  useEffect(() => {
    if (environment !== 'mub-rua') {
      return undefined;
    }

    const handlePlayerCommand = (event: Event) => {
      const detail = (event as CustomEvent<SecondaryWindowCommandEvent>).detail;
      if (Date.now() - mountedAtRef.current < TOGGLE_CLOSE_GRACE_MS) {
        return;
      }
      if (!isToggleCloseCommand(detail)) {
        return;
      }
      console.info(
        `[ia] comando de toggle recebido com app aberto (${detail?.command ?? detail?.button ?? 'button'}): fechando janela`,
      );
      endConversation('button');
    };

    window.addEventListener('player:command', handlePlayerCommand);

    const bridge = getSecondaryWindowBridge();
    const unsubscribeClosing = bridge?.onSecondaryWindowClosing?.((payload) => {
      const reason =
        payload && typeof payload === 'object' && 'reason' in payload
          ? String((payload as { reason?: unknown }).reason ?? 'player-close')
          : 'player-close';
      sessionRef.current?.stop();
      sessionRef.current = null;
      bridge.confirmSecondaryWindowClose?.({ reason });
    });

    return () => {
      window.removeEventListener('player:command', handlePlayerCommand);
      if (typeof unsubscribeClosing === 'function') {
        unsubscribeClosing();
      }
    };
  }, [endConversation, environment]);

  useEffect(() => {
    if (!started) {
      return;
    }

    const touch = () => {
      lastActivityRef.current = Date.now();
    };

    document.addEventListener('pointerdown', touch, true);
    document.addEventListener('keydown', touch, true);

    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      // Durante conexao ou espera de resposta a inatividade nunca fecha.
      const waitingForSystem = isWaitingForSystem();

      if (environment === 'mub-rua') {
        if (!waitingForSystem && idleMs >= STREET_INACTIVITY_TIMEOUT_MS) {
          console.info(
            `[ia] fechando por inatividade: idleMs=${idleMs}` +
              ` aguardandoResposta=${awaitingResponseSinceRef.current !== null}` +
              ` phase=${phase}`
          );
          endConversation('inactivity');
        }
        return;
      }

      if (!waitingForSystem && idleMs >= INACTIVITY_TIMEOUT_MS) {
        console.info('[App] 20s sem interacao: limpando a conversa.');
        resetConversation();
      }
    }, 1000);

    return () => {
      document.removeEventListener('pointerdown', touch, true);
      document.removeEventListener('keydown', touch, true);
      window.clearInterval(interval);
    };
  }, [endConversation, environment, isWaitingForSystem, resetConversation, started]);

  const isLive = phase === 'live';
  const micLabel = isLive ? 'Encerrar conversa' : 'Falar com a IA Eletromidia';

  const effectiveWidth =
    environment === 'mub-rua' && playerDimensions?.width
      ? playerDimensions.width
      : viewport.width;
  const effectiveHeight =
    environment === 'mub-rua' && playerDimensions?.height
      ? playerDimensions.height
      : viewport.height;
  const layoutStyle = computePlayerLayoutStyle({
    environment,
    dimensions: playerDimensions,
    sidebarPadding,
    bottomPadding,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    playerAppliedScale,
  });

  return (
    <main
      className="ia-app"
      data-screen-env={environment}
      data-orientation={effectiveWidth > effectiveHeight ? 'landscape' : 'portrait'}
      data-layout-size={effectiveHeight > 860 ? 'totem' : 'compact'}
      style={layoutStyle}
    >
      {!started ? (
        <section className="ia-start" aria-label={AI_APP_NAME}>
          <div className="ia-orb" aria-hidden="true">
            <SparkIcon />
          </div>
          <span className="ia-eyebrow">Assistente por voz</span>
          <h1>{AI_APP_NAME}</h1>
          <p className="ia-start-subtitle">
            Converse por voz com a IA Eletromidia. Pergunte o que quiser.
          </p>
          <button type="button" className="ia-start-button" onClick={startConversation}>
            <MicIcon />
            <span>Toque para conversar</span>
          </button>
          <div className={`ia-status ia-status--${connection}`}>
            <span className="ia-status-dot" />
            {connectionLabel(connection)}
          </div>
          <p className="ia-start-note">
            A IA pode cometer erros. Confirme informações importantes.
          </p>
        </section>
      ) : (
        <section className="ia-chat" aria-label={`Conversa com a ${AI_APP_NAME}`}>
          <header className="ia-chat-header">
            <div className="ia-chat-identity">
              <span className="ia-orb ia-orb--small" aria-hidden="true">
                <SparkIcon />
              </span>
              <div>
                <h2>{AI_APP_NAME}</h2>
                <p className={`ia-status ia-status--${connection}`}>
                  <span className="ia-status-dot" />
                  {connectionLabel(connection)}
                </p>
              </div>
            </div>
            <button
              type="button"
              className="ia-icon-button"
              aria-label="Nova conversa"
              onClick={resetConversation}
            >
              <RestartIcon />
            </button>
          </header>

          <div className="ia-messages" role="log" aria-live="polite">
            {messages.length === 0 && phase !== 'connecting' ? (
              <div className="ia-empty">
                <SparkIcon />
                <p>Como posso ajudar hoje?</p>
                <span>Toque no microfone e fale — pode continuar falando depois da resposta.</span>
              </div>
            ) : null}

            {messages.map((message) => (
              <div key={message.id} className={`ia-message ia-message--${message.role}`}>
                {message.role === 'assistant' ? (
                  <span className="ia-message-avatar" aria-hidden="true">
                    <SparkIcon />
                  </span>
                ) : null}
                <div className="ia-message-bubble">
                  <p>{message.content}</p>
                </div>
              </div>
            ))}

            {phase === 'connecting' ? (
              <div className="ia-message ia-message--assistant">
                <span className="ia-message-avatar" aria-hidden="true">
                  <SparkIcon />
                </span>
                <div className="ia-typing" aria-label="Conectando">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            ) : null}

            <div ref={messagesEndRef} />
          </div>

          <div className="ia-voice">
            <button
              type="button"
              className={`ia-mic-button${isLive ? ' ia-mic-button--listening' : ''}`}
              aria-label={micLabel}
              aria-pressed={isLive}
              disabled={phase === 'connecting'}
              onClick={isLive ? stopConversation : startConversation}
            >
              {isLive ? <StopIcon /> : <MicIcon />}
              {isLive ? <span className="ia-mic-wave" aria-hidden="true" /> : null}
            </button>
            <p className="ia-voice-hint" aria-live="polite">
              {voiceHint(phase)}
            </p>
          </div>

          <p className="ia-disclaimer">
            A IA pode cometer erros. Confirme informações importantes.
          </p>
        </section>
      )}
    </main>
  );
}
