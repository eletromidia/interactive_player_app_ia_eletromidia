import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startLiveSession } from './liveService';

function statsReport(bytesSent: number, bytesReceived: number): RTCStatsReport {
  const entries = [
    { id: 'out', type: 'outbound-rtp', kind: 'audio', bytesSent, packetsSent: 10 },
    { id: 'in', type: 'inbound-rtp', kind: 'audio', bytesReceived, packetsReceived: 10, packetsLost: 0, jitter: 0.01 },
    { id: 'pair', type: 'candidate-pair', state: 'succeeded', currentRoundTripTime: 0.04 },
  ];
  return {
    forEach: (callback: (entry: unknown) => void) => entries.forEach((entry) => callback(entry)),
  } as unknown as RTCStatsReport;
}

let channel: { onmessage: ((message: { data: string }) => void) | null };
let statsCall = 0;

class FakePeerConnection {
  public iceGatheringState = 'complete';
  public connectionState = 'connected';
  public localDescription = { type: 'offer', sdp: 'offer-local' };
  public ontrack: unknown = null;
  public onconnectionstatechange: unknown = null;

  public addTrack() {
    /* microfone */
  }

  public createDataChannel() {
    return channel;
  }

  public async createOffer() {
    return { type: 'offer', sdp: 'offer-local' };
  }

  public async setLocalDescription() {
    /* sem rede */
  }

  public async setRemoteDescription() {
    /* sem rede */
  }

  public async getStats() {
    statsCall += 1;
    // Cada resposta tira um snapshot no inicio e outro no fim; os bytes crescem.
    const leituras = [
      [1000, 2000],
      [4000, 9000],
    ];
    const [enviados, recebidos] = leituras[Math.min(statsCall - 1, leituras.length - 1)];
    return statsReport(enviados, recebidos);
  }

  public close() {
    /* sem rede */
  }
}

const AGUARDAR_TURNO_MS = 60;

describe('liveService metricas', () => {
  beforeEach(() => {
    statsCall = 0;
    channel = { onmessage: null };
    vi.stubEnv('VITE_OPENAI_API_KEY', 'chave-de-teste');
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
      },
    });
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 201,
      json: async () => ({ transport: { sdp: 'answer' } }),
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('registra api, fala, resposta e consumo da sessao ao vivo', async () => {
    const events: Array<{ event: string; props: Record<string, unknown> }> = [];
    const session = await startLiveSession({
      onMetrics: (event, props) => events.push({ event, props }),
    });

    const send = (message: unknown) => channel.onmessage?.({ data: JSON.stringify(message) });
    const esperar = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    expect(events[0]).toMatchObject({ event: 'init_api', props: { status: 201, ok: true } });

    send({
      type: 'session.started',
      session: { id: 'live_abc', model: 'gpt-live-1', expires_at: 123 },
    });

    // Morador fala (a API manda start_ms/end_ms do audio transcrito).
    send({ type: 'session.input_transcript.delta', start_ms: 1000, end_ms: 1200, delta: 'oi' });
    send({ type: 'session.input_transcript.delta', start_ms: 1200, end_ms: 1600, delta: ' tudo bem' });
    send({ type: 'session.input_transcript.done' });

    // IA responde.
    send({ type: 'session.output_transcript.delta', start_ms: 2400, end_ms: 2600, delta: 'Olá' });
    send({ type: 'session.output_transcript.delta', start_ms: 2600, end_ms: 3000, delta: '!' });
    send({ type: 'session.usage.updated', usage: { seconds: 15 }, context_window: { usage_ratio: 0.01 } });
    send({ type: 'session.output_transcript.done' });

    await esperar(AGUARDAR_TURNO_MS);

    expect(events.find((item) => item.event === 'user_speech')?.props).toMatchObject({
      duration_ms: 600,
      audio_start_ms: 1000,
      audio_end_ms: 1600,
    });

    expect(events.find((item) => item.event === 'usage')?.props).toMatchObject({
      seconds: 15,
      context_ratio: 0.01,
    });

    expect(events.find((item) => item.event === 'receive_response_api')?.props).toMatchObject({
      wait_ms: 800,
      speech_audio_end_ms: 1600,
      response_audio_start_ms: 2400,
    });

    expect(events.find((item) => item.event === 'time_speak_response')?.props).toMatchObject({
      duration_ms: 600,
      audio_start_ms: 2400,
      audio_end_ms: 3000,
      continuation: false,
      bytes_sent: 3000,
      bytes_received: 7000,
    });

    // Continuacao do mesmo turno (sem nova fala): nao tem fila.
    send({ type: 'session.output_transcript.delta', start_ms: 4000, end_ms: 4400, delta: 'mais' });
    send({ type: 'session.output_transcript.done' });
    await esperar(AGUARDAR_TURNO_MS);

    const continuacoes = events.filter((item) => item.event === 'time_speak_response');
    expect(continuacoes[1]?.props).toMatchObject({ continuation: true });
    expect(events.filter((item) => item.event === 'receive_response_api')).toHaveLength(1);

    session.stop();

    expect(events.find((item) => item.event === 'network')?.props).toMatchObject({
      duration_ms: expect.any(Number),
      rtt_ms: 40,
      turns: 1,
      responses: 1,
      speech_seconds: 15,
      api_session_id: 'live_abc',
    });
  });

  it('envia far_field + server_vad em session.audio.input, pede channelCount 1 e registra audio_profile full', async () => {
    const corpos: Array<{
      session?: {
        audio?: {
          input?: Record<string, unknown>;
          output?: Record<string, unknown>;
        };
      };
    }> = [];
    const getUserMediaMock = vi.fn(async () => ({
      getTracks: () => [{ stop: () => undefined }],
    }));
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: getUserMediaMock },
    });
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const events: Array<{ event: string; props: Record<string, unknown> }> = [];
    const session = await startLiveSession({
      onMetrics: (event, props) => events.push({ event, props }),
    });
    session.stop();

    expect(getUserMediaMock).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      }),
    });

    expect(corpos[0]?.session?.audio?.input).toEqual({
      noise_reduction: {
        type: 'far_field',
        strength: 1,
      },
      turn_detection: {
        type: 'server_vad',
        threshold: 0.6,
        prefix_padding_ms: 300,
        silence_duration_ms: 500,
      },
    });
    expect(events[0]).toMatchObject({
      event: 'init_api',
      props: expect.objectContaining({ status: 201, ok: true, audio_profile: 'full' }),
    });
  });

  it('faz fallback progressivo para noise_reduction simples se a API rejeitar strength/turn_detection', async () => {
    const corpos: Array<{
      session?: { audio?: { input?: Record<string, unknown> } };
    }> = [];
    let attempt = 0;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      attempt += 1;
      if (attempt === 1) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 'unknown_parameter',
              param: 'session.audio.input.noise_reduction.strength',
              message: "Unknown parameter: 'session.audio.input.noise_reduction.strength'.",
            },
          }),
        };
      }
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const events: Array<{ event: string; props: Record<string, unknown> }> = [];
    const session = await startLiveSession({
      onMetrics: (event, props) => events.push({ event, props }),
    });
    session.stop();

    expect(corpos).toHaveLength(2);
    expect(corpos[1]?.session?.audio?.input).toEqual({
      noise_reduction: { type: 'far_field' },
    });
    expect(events[0]).toMatchObject({
      event: 'init_api',
      props: expect.objectContaining({ audio_profile: 'noise_reduction_only' }),
    });
  });

  it('faz fallback final para output_only se /v1/live/sessions rejeitar session.audio.input inteiro', async () => {
    const corpos: Array<{
      session?: { audio?: { input?: Record<string, unknown>; output?: Record<string, unknown> } };
    }> = [];
    let attempt = 0;
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      attempt += 1;
      if (attempt <= 2) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              code: 'unknown_parameter',
              param: 'session.audio.input',
              message: "Unknown parameter: 'session.audio.input'.",
            },
          }),
        };
      }
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const events: Array<{ event: string; props: Record<string, unknown> }> = [];
    const session = await startLiveSession({
      onMetrics: (event, props) => events.push({ event, props }),
    });
    session.stop();

    expect(corpos).toHaveLength(3);
    expect(corpos[2]?.session?.audio).not.toHaveProperty('input');
    expect(corpos[2]?.session?.audio).toHaveProperty('output');
    expect(events[0]).toMatchObject({
      event: 'init_api',
      props: expect.objectContaining({ audio_profile: 'output_only' }),
    });
  });

  it('nao faz retry em erros que nao sejam de parametro (ex.: HTTP 401 ou 503)', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ error: 'upstream unavailable' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(startLiveSession()).rejects.toThrow('upstream unavailable');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('respeita overrides de noise reduction e semantic_vad pelas variaveis VITE_OPENAI_*', async () => {
    vi.stubEnv('VITE_OPENAI_NOISE_REDUCTION_TYPE', 'near_field');
    vi.stubEnv('VITE_OPENAI_NOISE_REDUCTION_STRENGTH', '0.5');
    vi.stubEnv('VITE_OPENAI_VAD_TYPE', 'semantic_vad');

    const corpos: Array<{
      session?: { audio?: { input?: Record<string, unknown> } };
    }> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const session = await startLiveSession();
    session.stop();

    expect(corpos[0]?.session?.audio?.input).toEqual({
      noise_reduction: {
        type: 'near_field',
        strength: 0.5,
      },
      turn_detection: {
        type: 'semantic_vad',
      },
    });
  });

  it('envia a tool end_conversation e avisa o app quando o modelo a chama', async () => {
    const corpos: Array<{ session?: { delegation?: { responses?: { tools?: Array<{ name?: string }> } } } }> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const onEndRequested = vi.fn();
    await startLiveSession({ onEndRequested });

    expect(corpos[0]?.session?.delegation?.responses?.tools).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'function', name: 'end_conversation' })]),
    );

    const send = (message: unknown) => channel.onmessage?.({ data: JSON.stringify(message) });

    send({
      type: 'response.output_item.done',
      item: { type: 'function_call', name: 'end_conversation', arguments: '{}' },
    });
    expect(onEndRequested).toHaveBeenCalledTimes(1);

    // Outros function calls nao encerram a conversa.
    send({
      type: 'response.output_item.done',
      item: { type: 'function_call', name: 'web_search_call', arguments: '{}' },
    });
    expect(onEndRequested).toHaveBeenCalledTimes(1);

    // Resposta concluida com a chamada no output tambem encerra.
    send({
      type: 'response.done',
      output: [{ type: 'function_call', name: 'end_conversation', arguments: '{}' }],
    });
    expect(onEndRequested).toHaveBeenCalledTimes(2);
  });

  it('avisa o fim da resposta tanto em response.done quanto em response.completed', async () => {
    const onResponseDone = vi.fn();
    await startLiveSession({ onResponseDone });

    const send = (message: unknown) => channel.onmessage?.({ data: JSON.stringify(message) });

    send({ type: 'response.done' });
    expect(onResponseDone).toHaveBeenCalledTimes(1);

    // A API live + delegation entrega o fim como response.completed.
    send({ type: 'response.completed' });
    expect(onResponseDone).toHaveBeenCalledTimes(2);
  });

  it('preserva AI_SYSTEM_PROMPT, tag [[ENCERRAR_CONVERSA]], end_conversation e web_search nas instructions principais e da delegacao, sem start_inactivity_countdown', async () => {
    const corpos: Array<{
      session?: {
        instructions?: string;
        delegation?: {
          responses?: {
            instructions?: string;
            tools?: Array<{ type?: string; name?: string }>;
          };
        };
      };
    }> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const session = await startLiveSession({}, {
      instructions: 'Contexto de localizacao: Av. Paulista, 1000, Sao Paulo - SP.',
    });
    session.stop();

    const sentInstructions = corpos[0]?.session?.instructions ?? '';
    const delegatedInstructions = corpos[0]?.session?.delegation?.responses?.instructions ?? '';
    expect(sentInstructions).toContain('end_conversation');
    expect(sentInstructions).toContain('[[ENCERRAR_CONVERSA]]');
    expect(sentInstructions).toContain('Av. Paulista, 1000');
    expect(sentInstructions.toLowerCase()).toMatch(/tr[aâ]nsito/);
    expect(sentInstructions.toLowerCase()).toContain('clima');
    expect(sentInstructions.toLowerCase()).toMatch(/transporte p[uú]blico/);
    expect(delegatedInstructions).toContain('[[ENCERRAR_CONVERSA]]');
    expect(delegatedInstructions).toContain('Av. Paulista, 1000');

    const tools = corpos[0]?.session?.delegation?.responses?.tools ?? [];
    expect(tools).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'web_search' }),
        expect.objectContaining({ type: 'function', name: 'end_conversation' }),
      ]),
    );
    expect(tools.some((t) => t.name === 'start_inactivity_countdown')).toBe(false);
  });

  it('aciona onAssistantThinking em eventos de delegacao/reasoning/busca', async () => {
    const onEndRequested = vi.fn();
    const onAssistantThinking = vi.fn();
    await startLiveSession({
      onEndRequested,
      onAssistantThinking,
    });

    const send = (message: unknown) => channel.onmessage?.({ data: JSON.stringify(message) });

    send({ type: 'response.created' });
    send({ type: 'session.delegation.created' });
    send({ type: 'response.reasoning.delta', delta: '...' });
    send({ type: 'response.web_search_call.searching' });
    expect(onAssistantThinking).toHaveBeenCalledTimes(4);
    expect(onAssistantThinking).toHaveBeenNthCalledWith(1, true, 'response.created');
    expect(onAssistantThinking).toHaveBeenNthCalledWith(2, true, 'session.delegation.created');
    expect(onAssistantThinking).toHaveBeenNthCalledWith(3, true, 'response.reasoning.delta');
    expect(onAssistantThinking).toHaveBeenNthCalledWith(4, true, 'response.web_search_call.searching');
    expect(onEndRequested).not.toHaveBeenCalled();
  });

  it('faz fallback para audio: true se getUserMedia rejeitar constraints detalhadas com OverconstrainedError', async () => {
    const getUserMediaMock = vi
      .fn()
      .mockRejectedValueOnce(new DOMException('Constraint failed', 'OverconstrainedError'))
      .mockResolvedValueOnce({ getTracks: () => [{ stop: () => undefined }] });
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: getUserMediaMock },
    });

    const session = await startLiveSession();
    session.stop();

    expect(getUserMediaMock).toHaveBeenCalledTimes(2);
    expect(getUserMediaMock).toHaveBeenNthCalledWith(1, {
      audio: expect.objectContaining({ channelCount: 1 }),
    });
    expect(getUserMediaMock).toHaveBeenNthCalledWith(2, { audio: true });
  });
});
