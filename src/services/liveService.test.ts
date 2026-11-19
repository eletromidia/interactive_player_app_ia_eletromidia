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

  it('nao envia audio.input: a /v1/live/sessions responde unknown_parameter', async () => {
    const corpos: Array<{ session?: { audio?: Record<string, unknown> } }> = [];
    vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
      corpos.push(JSON.parse(init.body));
      return { ok: true, status: 201, json: async () => ({ transport: { sdp: 'answer' } }) };
    });

    const session = await startLiveSession();
    session.stop();

    expect(corpos[0]?.session?.audio).not.toHaveProperty('input');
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
});
