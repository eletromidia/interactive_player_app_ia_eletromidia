import { useCallback, useEffect, useRef, useState } from 'react';

import {
  AI_APP_NAME,
  AI_ERROR_REPLY,
  AI_MIC_UNAVAILABLE,
  AI_PROXY_UNAVAILABLE,
  isAiMockMode,
} from './config/ai';
import { useAnalytics } from './context/AnalyticsContext';
import { readPlayerBottomPadding, readPlayerSidebarPadding } from './playerLayout';
import { startLiveSession, type LiveSession } from './services/liveService';
import { loadLocationInstructions } from './services/locationContext';
import {
  detectScreenEnvironment,
  getSecondaryWindowBridge,
} from './screenEnvironment';

const INACTIVITY_TIMEOUT_MS = 20000;
// MUB de rua (janela secundaria, sem touch): 15s sem interacao fecha o app.
// "Interacao" inclui fala do morador, texto da IA, audio da resposta tocando
// e resposta pendente/conexao (guardas abaixo).
const STREET_INACTIVITY_TIMEOUT_MS = 15000;
const PLAYER_IDLE_RESET_CHANNEL = 'secondary-window:reset-idle';
/** Espera a despedida falada da IA terminar antes de fechar a janela. */
const END_CONVERSATION_DELAY_MS = 5000;
/**
 * Sem atividade por mais que isso o app para de renovar o guardrail de 60s do
 * player — depois de uma conversa, e o player que decide quando recolher.
 */
const KEEPALIVE_ACTIVITY_WINDOW_MS = 15000;
/**
 * Resposta pendente por mais que isso volta a contar inatividade — cobre o
 * caso da delegacao morrer sem devolver resposta (web_search travado).
 */
const AWAITING_RESPONSE_MAX_MS = 120000;

/**
 * Fallback deterministico para encerrar a conversa: so com intencao REAL de
 * encerrar. Verbo solto nao fecha ("que horas fecha o abrigo?") — exige o
 * objeto (a conversa/o chat/o app) ou despedida direta.
 */
const END_CONVERSATION_PHRASE_RE =
  /(\btchau\b|\bat[eé] mais\b|\badeus\b|\bera s[oó] isso\b|(?:encerra|encerrar|finaliza|finalizar|fecha|fechar)\s+(?:a\s+conversa|o\s+chat|o\s+app|o\s+aplicativo|o\s+atendimento)|\bpode\s+(?:fechar|encerrar|finalizar)\b)/i;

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
  // a conexao da sessao subindo e a resposta da IA pendente (a delegacao
  // com web_search demora bem mais que o timeout).
  const awaitingResponseSinceRef = useRef<number | null>(null);

  const isWaitingForSystem = useCallback((): boolean => {
    if (phase === 'connecting') {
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
    const updatePadding = () => {
      setSidebarPadding(readPlayerSidebarPadding());
      setBottomPadding(readPlayerBottomPadding());
    };

    window.addEventListener('storage', updatePadding);
    window.addEventListener('resize', updatePadding);

    return () => {
      window.removeEventListener('storage', updatePadding);
      window.removeEventListener('resize', updatePadding);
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

  // Encerramento da conversa: inatividade (MUB de rua) ou a propria IA chamando
  // a tool end_conversation. No MUB de rua fecha a janela secundaria do player;
  // no container (elevador) devolve o convite.
  const endConversation = useCallback(
    (origin: 'inactivity' | 'llm') => {
      console.info(`[ia] encerrando conversa: origem=${origin}`);
      console.info(
        origin === 'inactivity'
          ? '[App] 10s sem atividade no MUB de rua: fechando a janela.'
          : '[App] Conversa encerrada pelo morador/IA: fechando o app.',
      );
      sessionRef.current?.stop();
      sessionRef.current = null;
      analytics.send('conversation_end', {
        reason: origin === 'inactivity' ? 'inactivity-close' : 'llm-end',
      });

      if (environment === 'mub-rua') {
        getSecondaryWindowBridge()?.closeSecondaryWindow?.({
          reason: origin === 'inactivity' ? 'inactivity' : 'conversation-end',
        });
        return;
      }

      // Container: sem janela para fechar, volta ao convite.
      resetConversation();
    },
    [analytics, environment, resetConversation],
  );

  /**
   * Encerramento agendado: espera a despedida falada da IA terminar (~3s)
   * antes de fechar. Se o morador voltar a falar nesse intervalo, cancela.
   */
  const pendingEndTimeoutRef = useRef<number | null>(null);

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

  const cancelScheduledEnd = useCallback(() => {
    if (pendingEndTimeoutRef.current === null) return;
    window.clearTimeout(pendingEndTimeoutRef.current);
    pendingEndTimeoutRef.current = null;
    console.info('[ia] encerramento cancelado: morador voltou a falar');
  }, []);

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
            setPhase('idle');
          }

          if (status === 'error') {
            awaitingResponseSinceRef.current = null;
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
            // Turno do morador completo: a resposta da IA fica pendente.
            awaitingResponseSinceRef.current = Date.now();
            console.info('[ia] turno do morador completo: aguardando resposta');
          }
          upsertTranscript('user', text, final);
        },
        onAssistantText: (text, final) => {
          lastActivityRef.current = Date.now();
          if (final) {
            console.info('[ia] resposta final da IA recebida');
          }
          upsertTranscript('assistant', text, final);
        },
        onResponseDone: () => {
          // Fim real da resposta (response.done): so aqui a inatividade volta
          // a contar — o texto pode ser um preambulo ("vou verificar...").
          awaitingResponseSinceRef.current = null;
          lastActivityRef.current = Date.now();
          console.info('[ia] resposta concluida (response.done)');
        },
        onAssistantSpeech: (speaking) => {
          // O audio da resposta toca DEPOIS do texto final: enquanto ha som,
          // ha atividade e a inatividade nao pode fechar.
          if (speaking) {
            lastActivityRef.current = Date.now();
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
        { hudBottomPx: environment === 'container' ? Number.parseFloat(bottomPadding) || 0 : 0, instructions: locationInstructionsRef.current || undefined },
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
      const detail = error instanceof Error ? error.message : '';
      const message =
        /permission|denied|notallowed|notfound|devicesnotfound|overconstrained/i.test(detail)
          ? AI_MIC_UNAVAILABLE
          : AI_PROXY_UNAVAILABLE;
      pushMessage({ role: 'assistant', content: message });
      analytics.send('error', { phase: 'start', reason: 'start' });
    }
  }, [analytics, bottomPadding, cancelScheduledEnd, endConversation, pushMessage, scheduleEnd, upsertTranscript]);

  // Contexto de localizacao (dados_predio.xml) para o prompt da IA. Busca uma
  // vez, nunca bloqueia a conversa por mais de 2s e falha em silencio.
  const locationInstructionsRef = useRef<string>('');
  const locationPromiseRef = useRef<Promise<string> | null>(null);

  const ensureLocationInstructions = useCallback((): Promise<string> => {
    if (!locationPromiseRef.current) {
      locationPromiseRef.current = loadLocationInstructions()
        .catch(() => '')
        .then((text) => {
          locationInstructionsRef.current = text;
          return text;
        });
    }
    return locationPromiseRef.current;
  }, []);

  useEffect(() => {
    void ensureLocationInstructions();
  }, [ensureLocationInstructions]);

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
      void ensureLocationInstructions().then(() => startConversation());
    }
  }, [ensureLocationInstructions, environment, startConversation]);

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

  return (
    <main
      className="ia-app"
      style={{
        // Reserva de sidebar/barra de servico e contrato do container
        // (elevador/totem). Na janela do MUB de rua nao existe sidebar.
        paddingRight: environment === 'container' ? sidebarPadding : '0px',
        paddingBottom: environment === 'container' ? bottomPadding : '0px',
      }}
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
