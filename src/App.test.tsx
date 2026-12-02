import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import App from './App';
import { AI_MIC_UNAVAILABLE, AI_PROXY_UNAVAILABLE } from './config/ai';
import { AnalyticsProvider } from './context/AnalyticsContext';
import { PlayerContextProvider } from './context/PlayerContext';
import {
  PLAYER_APP_ACTION_TYPE,
  PLAYER_APP_DATA_TYPE,
  PLAYER_APP_READY_TYPE,
} from './context/playerContract';
import { startLiveSession, type LiveHandlers } from './services/liveService';
import type { AnalyticsClient } from './types';

vi.mock('./services/liveService', () => ({ startLiveSession: vi.fn() }));

const startLiveMock = vi.mocked(startLiveSession);

function setScreenParam(screen: 'mub-rua' | 'container') {
  window.history.pushState({}, '', `/?screen=${screen}`);
}

describe('IA Eletromidia App', () => {
  let analytics: AnalyticsClient & { send: ReturnType<typeof vi.fn> };
  let handlers: LiveHandlers;
  let stopMock: ReturnType<typeof vi.fn>;
  let closeSecondaryWindowMock: ReturnType<typeof vi.fn>;
  let sendMessageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    analytics = { send: vi.fn() };
    stopMock = vi.fn();
    handlers = {};

    closeSecondaryWindowMock = vi.fn();
    sendMessageMock = vi.fn();
    (window as unknown as { electron: unknown }).electron = {
      closeSecondaryWindow: closeSecondaryWindowMock,
      ipcRenderer: { sendMessage: sendMessageMock },
    };

    // O app busca o dados_predio.xml ao montar; sem stub o jsdom faz fetch real.
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));

    // Os testes deste arquivo descrevem o contrato do container (telas de elevador).
    setScreenParam('container');

    startLiveMock.mockImplementation(async (nextHandlers = {}) => {
      handlers = nextHandlers;
      nextHandlers.onStatus?.('live');
      return { stop: stopMock };
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    setScreenParam('container');
  });

  function renderApp(options?: { readyTimeoutMs?: number }) {
    return render(
      <AnalyticsProvider analytics={analytics}>
        <PlayerContextProvider readyTimeoutMs={options?.readyTimeoutMs ?? 0}>
          <App />
        </PlayerContextProvider>
      </AnalyticsProvider>,
    );
  }

  test('comeca no convite central', () => {
    renderApp();

    expect(screen.getByRole('heading', { name: 'IA Eletromidia' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Toque para conversar/i })).toBeInTheDocument();
  });

  test('nao oferece campo de texto', () => {
    renderApp();

    expect(screen.queryByRole('textbox')).toBeNull();
  });

  test('inicia a sessao de voz continua ao tocar', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });

    expect(await screen.findByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();
    expect(analytics.send).toHaveBeenCalledWith(
      'user_start',
      expect.objectContaining({ at: expect.any(String), app: 'ia' }),
    );
  });

  test('mostra a transcricao do morador e a resposta da IA em streaming', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));
    await screen.findByRole('button', { name: 'Encerrar conversa' });

    handlers.onUserTranscript?.('Qual o horário da academia?', false);
    handlers.onUserTranscript?.('Qual o horário da academia?', true);
    handlers.onAssistantText?.('A academia funciona ', false);
    handlers.onAssistantText?.('A academia funciona das 6h às 22h.', true);

    await waitFor(() => {
      expect(screen.getByText('Qual o horário da academia?')).toBeInTheDocument();
      expect(screen.getByText('A academia funciona das 6h às 22h.')).toBeInTheDocument();
    });
  });

  test('avisa quando o microfone nao esta disponivel', async () => {
    startLiveMock.mockRejectedValueOnce(new Error('Permission denied'));
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await waitFor(() => {
      expect(screen.getByText(AI_MIC_UNAVAILABLE)).toBeInTheDocument();
    });
  });

  test('avisa quando o proxy de voz nao responde', async () => {
    startLiveMock.mockRejectedValueOnce(new Error('HTTP 503'));
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await waitFor(() => {
      expect(screen.getByText(AI_PROXY_UNAVAILABLE)).toBeInTheDocument();
    });
  });

  test('encerra a sessao no botao do microfone', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    const stopButton = await screen.findByRole('button', { name: 'Encerrar conversa' });
    fireEvent.click(stopButton);

    expect(stopMock).toHaveBeenCalled();
  });

  test('volta ao convite central em nova conversa', async () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));
    await screen.findByRole('button', { name: 'Encerrar conversa' });

    fireEvent.click(screen.getByRole('button', { name: 'Nova conversa' }));

    expect(screen.getByRole('button', { name: /Toque para conversar/i })).toBeInTheDocument();
    expect(stopMock).toHaveBeenCalled();
  });

  test('limpa a conversa e sai apos 20s sem interacao', async () => {
    vi.useFakeTimers();
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(21000);
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: /Toque para conversar/i })).toBeInTheDocument();
    expect(stopMock).toHaveBeenCalled();
    // Elevador (container) nunca fecha a janela do player.
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('no mub de rua, entra direto no chat ao abrir o app', async () => {
    setScreenParam('mub-rua');
    renderApp();

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });
    expect(await screen.findByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();
  });

  test('no mub de rua, nao fecha aos 20s e fecha apos 30s sem atividade', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(11000);
      await Promise.resolve();
    });

    expect(stopMock).toHaveBeenCalled();
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('no mub de rua, mantem a conversa viva com atividade e renova o guardrail do player', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Transcricao em andamento mantem o app aberto depois de 10s.
    await act(async () => {
      vi.advanceTimersByTime(9000);
      await Promise.resolve();
    });
    handlers.onUserTranscript?.('Qual o horario da visitacao?', true);

    await act(async () => {
      vi.advanceTimersByTime(8000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // Guardrail do player (secondary-window:reset-idle) renovado periodicamente.
    expect(sendMessageMock).toHaveBeenCalledWith('secondary-window:reset-idle', []);
    vi.useRealTimers();
  });

  test('no mub de rua, fecha a janela quando a IA encerra a conversa', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onEndRequested?.('llm');
    });

    // Da tempo para a despedida falada terminar antes de fechar.
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(stopMock).toHaveBeenCalled();
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'conversation-end' });
    expect(analytics.send).toHaveBeenCalledWith(
      'conversation_end',
      expect.objectContaining({ reason: 'llm-end' }),
    );
    vi.useRealTimers();
  });

  test('no container, a IA encerrar a conversa volta ao convite sem fechar janela', async () => {
    vi.useFakeTimers();
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onEndRequested?.('llm');
    });

    // Ainda em conversa durante a despedida falada.
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(stopMock).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Toque para conversar/i })).toBeInTheDocument();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('no mub de rua, fecha quando o morador pede para encerrar por voz', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onUserTranscript?.('Pode encerrar a conversa, obrigado pelo atendimento', true);
    });

    // Nao fecha na hora: a IA ainda fala a despedida.
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(stopMock).toHaveBeenCalled();
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'conversation-end' });
    vi.useRealTimers();
  });

  test('morador voltou a falar durante a espera de 5s: encerramento cancelado', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onUserTranscript?.('tchau', true);
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    act(() => {
      handlers.onUserTranscript?.('espera, tenho mais uma pergunta', false);
    });

    await act(async () => {
      vi.advanceTimersByTime(6000);
      await Promise.resolve();
    });

    expect(stopMock).not.toHaveBeenCalled();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('nao fecha enquanto a IA demora para responder', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Morador terminou a pergunta: a resposta fica pendente.
    act(() => {
      handlers.onUserTranscript?.('qual a previsao do tempo em sao paulo', true);
    });

    // 30s sem resposta da IA (web_search lento): nada fecha.
    await act(async () => {
      vi.advanceTimersByTime(30000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // A resposta comeca, entrega o texto e conclui (response.done).
    act(() => {
      handlers.onAssistantText?.('A previsao e de sol.', false);
      handlers.onAssistantText?.('A previsao e de sol.', true);
      handlers.onResponseDone?.();
    });

    // 30s sem interacao depois da resposta: nao fecha aos 20s, fecha aos 31s.
    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(11000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('nao fecha enquanto a conexao da sessao sobe devagar', async () => {
    vi.useFakeTimers();
    startLiveMock.mockImplementationOnce(async (nextHandlers = {}) => {
      // Sem onStatus('live'): a sessao fica conectando.
      handlers = nextHandlers;
      return { stop: stopMock };
    });
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(12000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // Conexao estabelecida: a contagem de 30s comeca de agora.
    act(() => {
      handlers.onStatus?.('live');
    });

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(11000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('nao fecha com agradecimento simples no meio da conversa', async () => {
    setScreenParam('mub-rua');
    renderApp();
    await screen.findByRole('button', { name: 'Encerrar conversa' });

    act(() => {
      handlers.onUserTranscript?.('Muito obrigado pela ajuda', true);
    });

    expect(stopMock).not.toHaveBeenCalled();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
  });

  test('nao fecha com pergunta que menciona fechar (ex.: horario do abrigo)', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onUserTranscript?.('Que horas fecha o abrigo?', true);
    });

    await act(async () => {
      vi.advanceTimersByTime(5000);
      await Promise.resolve();
    });

    expect(stopMock).not.toHaveBeenCalled();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('autostart do mub de rua espera o contexto de localizacao', async () => {
    setScreenParam('mub-rua');
    renderApp({ readyTimeoutMs: 1500 });

    await Promise.resolve();
    expect(startLiveMock).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'mub-rua',
            location: {
              nome: 'totem_18',
              cidade: 'Sao Paulo',
              uf: 'SP',
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });
    expect(startLiveMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        instructions: expect.stringContaining('totem_18'),
      }),
    );
  });

  test('no mub de rua nao reserva padding de sidebar do container', () => {
    setScreenParam('mub-rua');
    const { container: street } = renderApp();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'mub-rua',
            layout: { sidebarWidthPx: 300 },
          },
        }),
      );
    });
    const streetApp = street.querySelector('.ia-app') as HTMLElement;
    expect(streetApp.style.paddingRight).toBe('0px');

    setScreenParam('container');
    const { container: withSidebar } = renderApp();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'container',
            layout: { sidebarWidthPx: 300 },
          },
        }),
      );
    });
    const containerApp = withSidebar.querySelector('.ia-app') as HTMLElement;
    expect(containerApp.style.paddingRight).toBe('300px');
  });

  test('nao fecha enquanto a IA ainda esta falando o resultado', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Pergunta respondida: texto final chegou...
    act(() => {
      handlers.onUserTranscript?.('qual a previsao do tempo hoje', true);
      handlers.onAssistantText?.('A previsao e de sol o dia inteiro.', true);
    });

    // ...mas o audio da resposta continua tocando por muito tempo.
    act(() => {
      handlers.onAssistantSpeech?.(true);
    });

    await act(async () => {
      vi.advanceTimersByTime(9000);
      handlers.onAssistantSpeech?.(true);
      vi.advanceTimersByTime(9000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // A fala acabou e a resposta concluiu: 30s sem interacao fecham.
    act(() => {
      handlers.onAssistantSpeech?.(false);
      handlers.onResponseDone?.();
    });

    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(11000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('para de renovar o guardrail do player apos 30s sem atividade', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Conversa com atividade: guardrail renovado.
    act(() => {
      handlers.onUserTranscript?.('oi', true);
      handlers.onResponseDone?.();
    });
    await act(async () => {
      vi.advanceTimersByTime(10000);
      await Promise.resolve();
    });
    const callsWithActivity = sendMessageMock.mock.calls.filter(
      ([channel]) => channel === 'secondary-window:reset-idle',
    ).length;
    expect(callsWithActivity).toBeGreaterThan(0);

    // Silencio prolongado: depois dos 30s sem atividade nao continua renovando indefinidamente.
    await act(async () => {
      vi.advanceTimersByTime(45000);
      await Promise.resolve();
    });
    const callsAfterSilence = sendMessageMock.mock.calls.filter(
      ([channel]) => channel === 'secondary-window:reset-idle',
    ).length;
    expect(callsAfterSilence).toBeLessThanOrEqual(callsWithActivity + 2);
    vi.useRealTimers();
  });

  test('nao fecha enquanto o modelo avisa que vai verificar e demora', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Morador pede a informacao.
    act(() => {
      handlers.onUserTranscript?.('qual a previsao do tempo para amanha', true);
    });

    // A IA responde um preambulo ("vou verificar") e vai buscar o dado.
    act(() => {
      handlers.onAssistantText?.('Vou verificar isso para voce, um instante.', true);
    });

    // 40s de verificacao sem nada tocar: NADA pode fechar.
    await act(async () => {
      vi.advanceTimersByTime(40000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // A resposta de fato terminou.
    act(() => {
      handlers.onResponseDone?.();
    });

    // Agora a inatividade de 30s volta a valer.
    await act(async () => {
      vi.advanceTimersByTime(20000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(11000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('decisoes de encerramento e inatividade geram logs analitaveis', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Sem fala do morador: 30s de inatividade fecha e loga a decisao.
    await act(async () => {
      vi.advanceTimersByTime(31000);
      await Promise.resolve();
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[ia\] fechando por inatividade: idleMs=\d+ aguardandoResposta=/)
    );

    logSpy.mockRestore();
    vi.useRealTimers();
  });

  test('encerramento por frase loga a palavra casada sem o conteudo da fala', async () => {
    const logSpy = vi.spyOn(console, 'info').mockImplementation(() => {});

    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    act(() => {
      handlers.onUserTranscript?.('pode encerrar a conversa', true);
    });

    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\[ia\] encerramento agendado: frase casou/)
    );
    expect(logSpy).not.toHaveBeenCalledWith(expect.stringContaining('pode encerrar a conversa'));

    logSpy.mockRestore();
    vi.useRealTimers();
  });

  test('no mub-rua usa contexto recebido via postMessage (location + dimensoes) nas instructions e no layout', async () => {
    window.innerWidth = 540;
    window.innerHeight = 960;

    const replyOnReady = (event: MessageEvent) => {
      if ((event.data as { type?: unknown })?.type !== PLAYER_APP_READY_TYPE) {
        return;
      }
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'mub-rua',
            context: {
              location: {
                endereco: 'Av. Paulista',
                numero: '1578',
                bairro: 'Bela Vista',
                cidade: 'Sao Paulo',
                uf: 'SP',
                latitude: -23.5614,
                longitude: -46.6559,
              },
              layout: { fullWidth: 1080, fullHeight: 1920, rotate: 0 },
            },
            appData: {
              place: {
                name: 'MUB_PAULISTA_1578',
                channelWidth: 1080,
                channelHeight: 1920,
                rotation: 0,
              },
            },
          },
        }),
      );
    };
    window.addEventListener('message', replyOnReady);

    setScreenParam('mub-rua');
    const { container } = renderApp({ readyTimeoutMs: 1500 });

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });
    window.removeEventListener('message', replyOnReady);

    const callOptions = startLiveMock.mock.calls[0]?.[1];
    expect(callOptions?.instructions).toContain('end_conversation');
    expect(callOptions?.instructions).toContain('Av. Paulista, 1578');
    expect(callOptions?.instructions).toContain('-23.5614');
    expect(callOptions?.instructions?.toLowerCase()).toMatch(/tr[aâ]nsito/);
    expect(callOptions?.instructions?.toLowerCase()).toContain('clima');
    expect(callOptions?.instructions?.toLowerCase()).toMatch(/transporte p[uú]blico/);

    const mainEl = container.querySelector('.ia-app') as HTMLElement;
    expect(mainEl.dataset.screenEnv).toBe('mub-rua');
    expect(mainEl.style.width).toBe('1080px');
    expect(mainEl.style.height).toBe('1920px');
    expect(mainEl.style.transform).toBe('scale(0.5, 0.5)');
  });

  test('no container mantem comportamento isolado com padding da sidebar sem transform do mub-rua', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () =>
        '<?xml version="1.0"?><predio><nome>elevador_01</nome><endereco>Rua Bela Cintra</endereco><numero>100</numero><cidade>Sao Paulo</cidade><uf>SP</uf><channel_w>800</channel_w><channel_h>1422</channel_h></predio>',
    }));
    vi.stubGlobal('fetch', fetchMock);

    setScreenParam('container');
    const { container } = renderApp();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'container',
            layout: { sidebarWidthPx: 250 },
          },
        }),
      );
    });

    const mainEl = container.querySelector('.ia-app') as HTMLElement;
    expect(mainEl.dataset.screenEnv).toBe('container');
    expect(mainEl.style.paddingRight).toBe('250px');
    expect(mainEl.style.transform).toBe('');

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));
    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });

    const callOptions = startLiveMock.mock.calls[0]?.[1];
    expect(callOptions?.instructions).toContain('end_conversation');
    expect(callOptions?.instructions).toContain('Rua Bela Cintra, 100');
  });

  test('no mub-rua, fecha ao apertar o botao uma segunda vez apos grace period e ignora SCREEN_TOUCH', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    // Comando imediato na abertura (dentro de 1s) nao fecha para evitar duplo disparo do clique inicial.
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
            gesture: 'single_press',
          },
        }),
      );
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // SCREEN_TOUCH com app aberto tambem nao fecha.
    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'SCREEN_TOUCH',
            button: 'screen',
            gesture: 'tap',
          },
        }),
      );
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // Segunda apertada de botao fisico depois do grace period fecha o app de IA.
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
            gesture: 'single_press',
          },
        }),
      );
    });
    expect(stopMock).toHaveBeenCalled();
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'button-toggle' });
    vi.useRealTimers();
  });

  test('no container, PLAYER_APP_ACTION toggle-close nao fecha janela nem encerra conversa', async () => {
    vi.useFakeTimers();
    setScreenParam('container');
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      vi.advanceTimersByTime(1500);
      await Promise.resolve();
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
            gesture: 'single_press',
          },
        }),
      );
    });

    expect(stopMock).not.toHaveBeenCalled();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  test('no mub-rua nao tem tempo limite total enquanto o usuario continuar interagindo (>90s)', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(20000);
        await Promise.resolve();
      });
      act(() => {
        handlers.onUserTranscript?.(`pergunta ${i}`, true);
        handlers.onResponseDone?.();
      });
    }

    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();
    expect(stopMock).not.toHaveBeenCalled();
    expect(sendMessageMock).toHaveBeenCalledWith('secondary-window:reset-idle', []);
    vi.useRealTimers();
  });

  test('no mub-rua congela contagem durante reasoning e fala continua e inicia 30s apenas apos response.done + fim da fala', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    // LLM pensando (reasoning/web_search): pausa idle do player e congela contagem mesmo por 45s.
    act(() => {
      handlers.onUserTranscript?.('como esta o transito aqui perto?', true);
      handlers.onAssistantThinking?.(true, 'response.reasoning.delta');
    });
    expect(sendMessageMock).toHaveBeenCalledWith('secondary-window:set-idle-paused', [
      { paused: true },
    ]);

    await act(async () => {
      vi.advanceTimersByTime(45000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // LLM termina response.done, mas ainda esta falando audio continuo por 45s:
    // um unico onAssistantSpeech(true) deve segurar sem precisar repetir o evento.
    act(() => {
      handlers.onAssistantSpeech?.(true);
      handlers.onResponseDone?.();
    });

    await act(async () => {
      vi.advanceTimersByTime(45000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // Fala termina -> agora sim comeca a contagem de 30s e despausa o player.
    act(() => {
      handlers.onAssistantSpeech?.(false);
    });
    expect(sendMessageMock).toHaveBeenCalledWith('secondary-window:set-idle-paused', [
      { paused: false },
    ]);

    await act(async () => {
      vi.advanceTimersByTime(25000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(6000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('detecta tag [[ENCERRAR_CONVERSA]] na resposta do LLM, oculta a tag na UI e fecha o app', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handlers.onAssistantText?.('Até logo! Foi um prazer ajudar. [[ENCERRAR_CONVERSA]]', true);
    });

    expect(screen.getByText('Até logo! Foi um prazer ajudar.')).toBeInTheDocument();
    expect(screen.queryByText(/ENCERRAR_CONVERSA/)).toBeNull();
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5100);
      await Promise.resolve();
    });

    expect(stopMock).toHaveBeenCalled();
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'conversation-end' });
    vi.useRealTimers();
  });

  test('encerra por variacoes naturais de pedido para fechar chamada/app sem quebrar perguntas comuns', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      handlers.onUserTranscript?.('que horas fecha a loja?', true);
    });
    await act(async () => {
      vi.advanceTimersByTime(5500);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    act(() => {
      handlers.onUserTranscript?.('por favor fecha a chamada agora', true);
    });
    await act(async () => {
      vi.advanceTimersByTime(5100);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'conversation-end' });
    vi.useRealTimers();
  });

  test('turno direto do gpt-live-1 sem response.done libera contagem de 30s apos resposta nao-preambulo e fim da fala', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    // Fala normal do usuario -> resposta direta (sem delegacao/reasoning nem response.done).
    act(() => {
      handlers.onUserTranscript?.('ola tudo bem', true);
      handlers.onAssistantSpeech?.(true);
      handlers.onAssistantText?.('Tudo ótimo! Como posso ajudar?', true);
      handlers.onAssistantSpeech?.(false);
    });

    await act(async () => {
      vi.advanceTimersByTime(25000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(6000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('avisa erro de microfone corretamente quando recebe NotFoundError: Requested device not found', async () => {
    startLiveMock.mockRejectedValueOnce(new DOMException('Requested device not found', 'NotFoundError'));
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await waitFor(() => {
      expect(screen.getByText(AI_MIC_UNAVAILABLE)).toBeInTheDocument();
    });
  });

  test('recebe PLAYER_APP_DATA via postMessage e aplica instructions e layout no container', async () => {
    setScreenParam('container');
    renderApp();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'container',
            location: {
              nome: 'totem_postmessage',
              endereco: 'Av. Rebouças',
              numero: '2500',
              bairro: 'Pinheiros',
              cidade: 'São Paulo',
              uf: 'SP',
            },
            layout: {
              dimensions: { width: 1080, height: 1920, rotate: 0 },
              sidebarWidthPx: 150,
              sidebarBottomReservePx: 90,
              serviceBarHeightPx: 70,
            },
          },
        }),
      );
    });

    const main = screen.getByRole('main');
    await waitFor(() => {
      expect(main.style.paddingRight).toBe('150px');
      expect(main.style.paddingBottom).toBe('160px');
    });

    fireEvent.click(screen.getByRole('button', { name: /Toque para conversar/i }));

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });

    const callOptions = startLiveMock.mock.calls[0]?.[1];
    expect(callOptions?.instructions).toContain('totem_postmessage');
    expect(callOptions?.instructions).toContain('Av. Rebouças, 2500');
  });

  test('recebe PLAYER_APP_ACTION toggle-close (apos grace period) e closing via postMessage no mub-rua', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    const confirmSecondaryWindowCloseMock = vi.fn();
    (window as unknown as { electron: unknown }).electron = {
      closeSecondaryWindow: closeSecondaryWindowMock,
      confirmSecondaryWindowClose: confirmSecondaryWindowCloseMock,
      ipcRenderer: { sendMessage: sendMessageMock },
    };

    renderApp();

    await act(async () => {
      await Promise.resolve();
    });

    // Dentro do grace period (1000ms), toggle-close nao fecha
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
          },
        }),
      );
    });
    expect(closeSecondaryWindowMock).not.toHaveBeenCalled();

    // Apos grace period, toggle-close encerra conversa e fecha janela
    await act(async () => {
      vi.advanceTimersByTime(1100);
      await Promise.resolve();
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
          },
        }),
      );
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'button-toggle' });

    // Acao closing para sessao e confirma fechamento no bridge
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'closing',
            reason: 'host-shutdown',
          },
        }),
      );
    });
    expect(confirmSecondaryWindowCloseMock).toHaveBeenCalledWith({ reason: 'host-shutdown' });
    vi.useRealTimers();
  });
});
