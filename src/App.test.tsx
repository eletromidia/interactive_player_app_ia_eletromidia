import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import App from './App';
import { AI_MIC_UNAVAILABLE, AI_PROXY_UNAVAILABLE } from './config/ai';
import { AnalyticsProvider } from './context/AnalyticsContext';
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

  function renderApp() {
    return render(
      <AnalyticsProvider analytics={analytics}>
        <App />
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

  test('no mub de rua, fecha a janela apos 15s sem atividade', async () => {
    vi.useFakeTimers();
    setScreenParam('mub-rua');
    renderApp();

    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Encerrar conversa' })).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(15500);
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

    // 15s sem interacao depois da resposta: fecha.
    await act(async () => {
      vi.advanceTimersByTime(16000);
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

    // Conexao estabelecida: a contagem comeca de agora.
    act(() => {
      handlers.onStatus?.('live');
    });

    await act(async () => {
      vi.advanceTimersByTime(16000);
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
    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () =>
        '<?xml version="1.0"?><predio><nome>totem_18</nome><cidade>Sao Paulo</cidade><estado>SP</estado></predio>',
    }));
    vi.stubGlobal('fetch', fetchMock);

    setScreenParam('mub-rua');
    renderApp();

    await waitFor(() => {
      expect(startLiveMock).toHaveBeenCalledTimes(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(startLiveMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        instructions: expect.stringContaining('totem_18'),
      }),
    );
  });

  test('no mub de rua nao reserva padding de sidebar do container', () => {
    window.localStorage.setItem('player.sidebarWidthPx', '300');

    setScreenParam('mub-rua');
    const { container: street } = renderApp();
    const streetApp = street.querySelector('.ia-app') as HTMLElement;
    expect(streetApp.style.paddingRight).toBe('0px');

    setScreenParam('container');
    const { container: withSidebar } = renderApp();
    const containerApp = withSidebar.querySelector('.ia-app') as HTMLElement;
    expect(containerApp.style.paddingRight).toBe('300px');

    window.localStorage.removeItem('player.sidebarWidthPx');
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

    // A fala acabou e a resposta concluiu: 15s sem interacao fecham.
    act(() => {
      handlers.onAssistantSpeech?.(false);
      handlers.onResponseDone?.();
    });

    await act(async () => {
      vi.advanceTimersByTime(16000);
      await Promise.resolve();
    });
    expect(closeSecondaryWindowMock).toHaveBeenCalledWith({ reason: 'inactivity' });
    vi.useRealTimers();
  });

  test('para de renovar o guardrail do player apos 15s sem atividade', async () => {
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

    // Silencio prolongado: o app para de renovar e o player assume (60s).
    await act(async () => {
      vi.advanceTimersByTime(30000);
      await Promise.resolve();
    });
    const callsAfterSilence = sendMessageMock.mock.calls.filter(
      ([channel]) => channel === 'secondary-window:reset-idle',
    ).length;
    expect(callsAfterSilence).toBeLessThanOrEqual(callsWithActivity + 1);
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

    // Agora a inatividade de 15s volta a valer.
    await act(async () => {
      vi.advanceTimersByTime(16000);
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

    // Ainda sem fala do morador: 10s de inatividade fecha e loga a decisao.
    await act(async () => {
      vi.advanceTimersByTime(16000);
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
});
