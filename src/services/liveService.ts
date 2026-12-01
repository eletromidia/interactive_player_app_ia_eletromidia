import {
  AI_END_CONVERSATION_TOOL,
  AI_LIVE_DELEGATE_MODEL,
  AI_LIVE_MODEL,
  AI_LIVE_VOICE,
  AI_MIC_HIGHPASS_HZ,
  type LiveAudioInputConfig,
  buildSessionInstructions,
  resolveAiLiveUrl,
  resolveLiveAudioInputConfig,
  resolveOpenAiKey,
} from "../config/ai";
import {
  EMPTY_SNAPSHOT,
  diffStats,
  summarizeStats,
  type NetworkSnapshot,
} from "./liveMetrics";
import {
  LevelWindow,
  createLevelMeter,
  roundLevel,
  type LevelMeter,
} from "./audioLevels";

export type LiveStatus = "connecting" | "live" | "closed" | "error";

export interface LiveHandlers {
  onStatus?: (status: LiveStatus, detail?: string) => void;
  onUserTranscript?: (text: string, final: boolean) => void;
  onAssistantText?: (text: string, final: boolean) => void;
  /** O modelo encerrou a conversa (tool end_conversation) — o app fecha. */
  onEndRequested?: (source: "llm") => void;
  /** O modelo iniciou ou retomou processamento interno (reasoning, busca, delegacao). */
  onAssistantThinking?: (thinking: boolean, reason?: string) => void;
  /** A resposta da IA terminou de verdade (response.done), inclusive delegacao. */
  onResponseDone?: () => void;
  /**
   * O audio da IA esta (ou parou de) tocar — o texto final chega ANTES do
   * fim da fala, e a inatividade nao pode cortar a resposta no meio.
   */
  onAssistantSpeech?: (speaking: boolean) => void;
  /** Metricas de rede/API/latencia (sem audio e sem texto). */
  onMetrics?: (event: string, props: Record<string, unknown>) => void;
}

export interface LiveSession {
  stop: () => void;
}

export interface LiveSessionOptions {
  /** Distancia do rodape (barra de servico) em px; o painel de audio fica 30px acima. */
  hudBottomPx?: number;
  /** Bloco complementar de localizacao / instrucoes anexado ao AI_SYSTEM_PROMPT. */
  instructions?: string;
}

const USER_IDLE_MS = 1200;
const ASSISTANT_IDLE_MS = 2000;

interface LiveEvent {
  type?: string;
  delta?: string;
  event?: { type?: string; delta?: string } & Record<string, unknown>;
  error?: { message?: string };
}

const STATS_POLL_MS = 2000;
/** Pausa no audio que separa duas falas do morador (a API manda os deltas em rajada). */
const SPEECH_GAP_MS = 2500;
/** RMS do audio da IA acima disso = ela esta falando. */
const SPEAKER_SPEAKING_RMS = 0.01;
/** ~2s de silencio confirmam o fim da fala (evita disparar entre pausas). */
const SPEAKER_SILENCE_SAMPLES_TO_STOP = 2;

/** Verifica se um item de output corresponde a chamada da tool informada. */
function isToolCall(item: unknown, toolName: string): boolean {
  if (!item || typeof item !== "object") {
    return false;
  }
  const candidate = item as { type?: string; name?: string };
  return candidate.type === "function_call" && candidate.name === toolName;
}

const THINKING_EVENT_TYPES = new Set([
  "session.delegation.created",
  "response.created",
  "response.in_progress",
  "response.output_item.added",
  "response.reasoning.delta",
  "response.reasoning_summary.delta",
  "response.reasoning_summary_text.delta",
  "response.web_search_call.in_progress",
  "response.web_search_call.searching",
  "response.function_call_arguments.delta",
]);

function iso(ts: number): string {
  return new Date(ts).toISOString();
}

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const check = () => {
      if (pc.iceGatheringState === "complete") {
        pc.removeEventListener("icegatheringstatechange", check);
        resolve();
      }
    };

    pc.addEventListener("icegatheringstatechange", check);
    window.setTimeout(resolve, 4000);
  });
}

type AudioSessionProfile = "full" | "noise_reduction_only" | "output_only";

const AUDIO_SESSION_PROFILES: AudioSessionProfile[] = [
  "full",
  "noise_reduction_only",
  "output_only",
];

function buildSessionAudioConfig(
  profile: AudioSessionProfile,
  inputConfig: LiveAudioInputConfig,
  voice: string,
): Record<string, unknown> {
  if (profile === "full") {
    return {
      input: inputConfig,
      output: { voice },
    };
  }
  if (profile === "noise_reduction_only") {
    return {
      input: {
        noise_reduction: {
          type: inputConfig.noise_reduction.type,
        },
      },
      output: { voice },
    };
  }
  return {
    output: { voice },
  };
}

interface ApiErrorInfo {
  code: string;
  param: string;
  message: string;
}

function extractApiErrorInfo(payload: unknown, status: number): ApiErrorInfo {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const rawError = (payload as { error?: unknown }).error;
    if (typeof rawError === "object" && rawError !== null) {
      const errObj = rawError as Record<string, unknown>;
      return {
        code: typeof errObj.code === "string" ? errObj.code : "",
        param: typeof errObj.param === "string" ? errObj.param : "",
        message:
          typeof errObj.message === "string" && errObj.message.trim()
            ? errObj.message
            : `HTTP ${status}`,
      };
    }
    if (typeof rawError === "string" && rawError.trim()) {
      return { code: "", param: "", message: rawError };
    }
  }
  return { code: "", param: "", message: `HTTP ${status}` };
}

function isAudioInputParameterError(info: ApiErrorInfo): boolean {
  const haystack = `${info.code} ${info.param} ${info.message}`.toLowerCase();
  const isParamErr =
    info.code === "unknown_parameter" ||
    info.code === "invalid_request_error" ||
    haystack.includes("unknown parameter") ||
    haystack.includes("unknown_parameter");
  if (!isParamErr) {
    return false;
  }
  return (
    haystack.includes("audio.input") ||
    haystack.includes("noise_reduction") ||
    haystack.includes("turn_detection") ||
    haystack.includes("strength")
  );
}

interface FilteredMicStream {
  stream: MediaStream;
  dispose: () => void;
}

function createFilteredMicStream(rawStream: MediaStream): FilteredMicStream {
  if (typeof window === "undefined") {
    return { stream: rawStream, dispose: () => undefined };
  }
  const AudioCtx =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (typeof AudioCtx !== "function") {
    return { stream: rawStream, dispose: () => undefined };
  }

  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let highpass: BiquadFilterNode | null = null;

  try {
    ctx = new AudioCtx();
    if (
      typeof ctx.createMediaStreamSource !== "function" ||
      typeof ctx.createBiquadFilter !== "function" ||
      typeof ctx.createMediaStreamDestination !== "function"
    ) {
      void ctx.close?.().catch(() => undefined);
      return { stream: rawStream, dispose: () => undefined };
    }

    source = ctx.createMediaStreamSource(rawStream);
    highpass = ctx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = AI_MIC_HIGHPASS_HZ;
    highpass.Q.value = 0.707;

    const destination = ctx.createMediaStreamDestination();
    source.connect(highpass);
    highpass.connect(destination);

    if (typeof ctx.resume === "function" && ctx.state === "suspended") {
      void ctx.resume().catch(() => undefined);
    }

    return {
      stream: destination.stream,
      dispose: () => {
        try {
          source?.disconnect();
          highpass?.disconnect();
        } catch {
          /* ignore */
        }
        void ctx?.close?.().catch(() => undefined);
      },
    };
  } catch {
    void ctx?.close?.().catch(() => undefined);
    return { stream: rawStream, dispose: () => undefined };
  }
}

async function acquireMicrophoneStream(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (error) {
    const errText = [
      error instanceof Error ? error.name : "",
      error instanceof Error ? error.message : String(error ?? ""),
    ].join(" ");
    if (/overconstrained|not\s*found/i.test(errText)) {
      console.warn(
        `[ia] getUserMedia com constraints detalhadas falhou (${errText}): tentando audio: true`,
      );
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw error;
  }
}

/**
 * Conversa por voz contínua via OpenAI Realtime (WebRTC): microfone aberto, VAD
 * no servidor e voz configurada no proxy. A transcrição vem por
 * `session.input_transcript.*` (morador) e `session.output_transcript.*` (IA).
 */
export async function startLiveSession(
  handlers: LiveHandlers = {},
  options: LiveSessionOptions = {},
): Promise<LiveSession> {
  handlers.onStatus?.("connecting");

  const rawStream = await acquireMicrophoneStream();
  const processedMic = createFilteredMicStream(rawStream);
  const stream = processedMic.stream;

  const pc = new RTCPeerConnection();
  const remoteAudio = document.createElement("audio");
  remoteAudio.autoplay = true;
  remoteAudio.setAttribute("playsinline", "true");

  let closed = false;

  // --- Diagnostico de audio (microfone e saida) ---------------------------
  // Nao guarda audio: apenas nivel (RMS/pico) e configuracao do dispositivo.
  const debugMic =
    typeof window !== "undefined" &&
    (new URLSearchParams(window.location.search).get("debugMic") === "1" ||
      window.localStorage?.getItem("ia.debugMic") === "1");
  const micTrack =
    typeof rawStream.getAudioTracks === "function"
      ? rawStream.getAudioTracks()[0]
      : undefined;
  let micMeter: LevelMeter | null = createLevelMeter(stream);
  let speakerMeter: LevelMeter | null = null;
  const micWindow = new LevelWindow();
  const speakerWindow = new LevelWindow();
  const micSession = new LevelWindow();
  const speakerSession = new LevelWindow();
  let outputVolume = 1;
  let micPermission = "desconhecido";
  let outputCount: number | null = null;

  if (typeof navigator !== "undefined" && navigator.permissions?.query) {
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((status) => {
        micPermission = status.state;
        renderOverlay();
      })
      .catch(() => {
        /* navegador sem suporte */
      });
  }

  if (navigator.mediaDevices?.enumerateDevices) {
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => {
        outputCount = devices.filter(
          (device) => device.kind === "audiooutput",
        ).length;
        renderOverlay();
      })
      .catch(() => {
        /* sem acesso a lista */
      });
  }

  const inputSettings = (): Record<string, unknown> => {
    if (!micTrack) return { available: false };
    const settings = micTrack.getSettings?.() ?? {};
    return {
      available: true,
      label: micTrack.label || "",
      device_id: settings.deviceId || "",
      sample_rate: settings.sampleRate ?? null,
      channel_count: settings.channelCount ?? null,
      echo_cancellation: settings.echoCancellation ?? null,
      noise_suppression: settings.noiseSuppression ?? null,
      auto_gain_control: settings.autoGainControl ?? null,
      muted: micTrack.muted,
      enabled: micTrack.enabled,
      ready_state: micTrack.readyState,
    };
  };

  let assistantSpeaking = false;
  let speechSilenceSamples = 0;

  const audioTimer = window.setInterval(() => {
    if (micMeter) {
      const sample = micMeter.read();
      micWindow.push(sample);
      micSession.push(sample);
      if (debugMic) {
        console.info(
          `[ia:mic] rms=${roundLevel(sample.rms)} peak=${roundLevel(sample.peak)}`,
        );
      }
    }
    if (speakerMeter) {
      const sample = speakerMeter.read();
      speakerWindow.push(sample);
      speakerSession.push(sample);
      if (debugMic) {
        console.info(
          `[ia:audio] rms=${roundLevel(sample.rms)} peak=${roundLevel(sample.peak)} volume=${outputVolume}`,
        );
      }

      // Sinal de "a IA esta falando": o texto final chega antes do fim do
      // audio; sem isso a inatividade do app corta a resposta no meio.
      if (sample.rms >= SPEAKER_SPEAKING_RMS) {
        speechSilenceSamples = 0;
        if (!assistantSpeaking) {
          assistantSpeaking = true;
          handlers.onAssistantSpeech?.(true);
        }
      } else if (assistantSpeaking) {
        speechSilenceSamples += 1;
        if (speechSilenceSamples >= SPEAKER_SILENCE_SAMPLES_TO_STOP) {
          assistantSpeaking = false;
          speechSilenceSamples = 0;
          handlers.onAssistantSpeech?.(false);
        }
      }
    }
    updateDebugOverlay();
    if (debugMic) {
      send("mic_level", {
        mic_rms: micSession.summary().avg,
        mic_peak: micSession.summary().peak,
        speaker_rms: speakerSession.summary().avg,
        speaker_peak: speakerSession.summary().peak,
        output_volume: outputVolume,
        device_label: inputSettings().label,
      });
    }
  }, 1000);

  // Painel de audio SEMPRE visivel durante a conversa: mostra se o app esta
  // captando o microfone e se ha som saindo (diagnostico em campo).
  const overlayElement = document.createElement("div");
  overlayElement.style.cssText =
    `position:fixed;z-index:2147483647;left:14px;bottom:${Math.max(0, Math.round((options.hudBottomPx ?? 44) + 30))}px;padding:10px 12px;border-radius:10px;` +
    'background:rgba(10,14,20,.82);color:#e6edf3;font:12px/1.5 "Segoe UI",monospace;pointer-events:none;' +
    "min-width:230px;border:1px solid rgba(255,255,255,.12)";
  document.body.appendChild(overlayElement);

  const audioStatus = (value: number): { label: string; color: string } => {
    if (value >= 0.01) return { label: "ok", color: "#2ea043" };
    if (value >= 0.002) return { label: "baixo", color: "#d29922" };
    return { label: "sem sinal", color: "#f85149" };
  };

  const bar = (value: number, color: string): string => {
    const width = Math.min(100, Math.round(value * 300));
    return (
      '<div style="height:6px;background:rgba(255,255,255,.12);border-radius:3px;overflow:hidden;margin:3px 0 6px">' +
      `<div style="height:100%;width:${width}%;background:${color}"></div></div>`
    );
  };

  const permissionLabel = (): string => {
    if (micPermission === "granted") return "autorizado";
    if (micPermission === "denied") return "negado";
    if (micPermission === "prompt") return "aguardando";
    return "n/d";
  };

  const trackLabel = (): string => {
    if (!micTrack) return "sem track";
    if (micTrack.readyState !== "live") return "inativo";
    if (micTrack.muted) return "mudo";
    if (!micTrack.enabled) return "desabilitado";
    return "ativo";
  };

  const speakerLabel = (): string => {
    if (outputCount === null) return "n/d";
    if (outputCount === 0) return "sem saída";
    return "saída ok";
  };

  const playingLabel = (): string => {
    if (!remoteAudio.srcObject) return "parado";
    if (remoteAudio.paused) return "pausado";
    return "tocando";
  };

  const renderOverlay = () => {
    const mic = micSession.summary();
    const speaker = speakerSession.summary();
    const micStatus = audioStatus(mic.avg);
    const speakerStatus = audioStatus(speaker.avg);
    const device = inputSettings();
    overlayElement.innerHTML =
      '<div style="font-weight:700;margin-bottom:6px">Áudio do app</div>' +
      `<div>Microfone: <b style="color:${micPermission === "granted" ? "#2ea043" : micPermission === "denied" ? "#f85149" : "#d29922"}">${permissionLabel()}</b> · ${trackLabel()} · <b style="color:${micStatus.color}">${micStatus.label}</b> (${mic.avg.toFixed(4)})</div>` +
      bar(mic.avg, micStatus.color) +
      `<div>Som: <b style="color:${outputCount ? "#2ea043" : outputCount === 0 ? "#f85149" : "#d29922"}">${speakerLabel()}</b> · ${playingLabel()} · <b style="color:${speakerStatus.color}">${speakerStatus.label}</b> (${speaker.avg.toFixed(4)})</div>` +
      bar(speaker.avg, speakerStatus.color) +
      `<div style="opacity:.7">volume ${outputVolume.toFixed(2)}${remoteAudio.muted ? " (mudo)" : ""}</div>` +
      `<div style="opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:230px">${device.label || "device n/d"}</div>`;
  };

  const updateDebugOverlay = () => {
    renderOverlay();
  };

  renderOverlay();

  // --- Metricas da sessao (analytics) -------------------------------------
  // A API `gpt-live-1` entrega turnos por `session.input_transcript.*` /
  // `session.output_transcript.*` (sem eventos `response.*`) e o consumo por
  // `session.usage.updated` (segundos de audio).
  const startedAt = Date.now();
  let latest: NetworkSnapshot = { ...EMPTY_SNAPSHOT };
  let turns = 0;
  let responses = 0;
  let usageSeconds = 0;
  let usageRatio: number | null = null;
  let openaiSessionId: string | undefined;
  let lastInputAt: number | null = null;
  // So a primeira resposta apos uma fala tem fila; as seguintes sao continuacao
  // do mesmo turno (o modelo pausa >2s e o app fecha o trecho anterior).
  let pendingInputSinceResponse = false;

  interface Turn {
    startedAt: number;
    lastAt: number;
    audioStartMs: number | null;
    audioEndMs: number | null;
    queueMs: number | null;
    continuation: boolean;
    bytesAtStart: NetworkSnapshot;
    usageAtStart: number;
  }
  let assistantTurn: Turn | null = null;

  // Fala do morador agrupada pela linha de tempo do audio: a API manda os
  // deltas em rajada, entao o relogio local nao serve para separar turnos.
  interface Speech {
    startedAt: number;
    audioStartMs: number;
    audioEndMs: number;
  }
  let speech: Speech | null = null;
  /** Fim da ultima fala na linha de tempo do audio (ms de sessao). */
  let speechEndedAudioMs: number | null = null;

  const send = (event: string, props: Record<string, unknown>) =>
    handlers.onMetrics?.(event, props);

  const snapshot = async (): Promise<NetworkSnapshot> => {
    try {
      latest = summarizeStats(await pc.getStats());
      return latest;
    } catch {
      return latest;
    }
  };

  const statsTimer = window.setInterval(() => {
    void snapshot();
  }, STATS_POLL_MS);

  const beginTurn = (
    payload: Record<string, unknown>,
    queueMs: number | null,
    continuation: boolean,
  ): Turn => {
    const now = Date.now();
    const turn: Turn = {
      startedAt: now,
      lastAt: now,
      audioStartMs:
        typeof payload.start_ms === "number" ? payload.start_ms : null,
      audioEndMs: typeof payload.end_ms === "number" ? payload.end_ms : null,
      queueMs,
      continuation,
      bytesAtStart: latest,
      usageAtStart: usageSeconds,
    };
    // O getStats do inicio pode resolver depois do fim: guardar no proprio turno.
    void snapshot().then((bytes) => {
      turn.bytesAtStart = bytes;
    });
    return turn;
  };

  const touchTurn = (turn: Turn, payload: Record<string, unknown>) => {
    turn.lastAt = Date.now();
    if (typeof payload.start_ms === "number") {
      turn.audioStartMs =
        turn.audioStartMs === null
          ? payload.start_ms
          : Math.min(turn.audioStartMs, payload.start_ms);
    }
    if (typeof payload.end_ms === "number") {
      turn.audioEndMs =
        turn.audioEndMs === null
          ? payload.end_ms
          : Math.max(turn.audioEndMs, payload.end_ms);
    }
  };

  const audioDuration = (turn: Turn): number | null =>
    turn.audioStartMs === null || turn.audioEndMs === null
      ? null
      : turn.audioEndMs - turn.audioStartMs;

  const closeSpeech = () => {
    const atual = speech;
    speech = null;
    if (!atual) return;

    turns += 1;
    speechEndedAudioMs = atual.audioEndMs;
    const micLevels = micWindow.summary();
    micWindow.reset();
    send("user_speech", {
      // Hora exata em que o morador começou e terminou de falar (relógio local
      // do app) + duração real medida na linha de tempo do áudio.
      started_at: iso(atual.startedAt),
      ended_at: iso(Date.now()),
      duration_ms: atual.audioEndMs - atual.audioStartMs,
      audio_start_ms: atual.audioStartMs,
      audio_end_ms: atual.audioEndMs,
      mic_rms_avg: micLevels.avg,
      mic_peak: micLevels.peak,
      output_volume: outputVolume,
    });
  };

  const finishAssistantTurn = () => {
    const turn = assistantTurn;
    assistantTurn = null;
    if (!turn) return;

    // Continuacao do mesmo turno nao conta como nova resposta.
    if (!turn.continuation) responses += 1;
    const endedAt = turn.lastAt;
    const audio = audioDuration(turn);
    void snapshot().then((end) => {
      const delta = diffStats(turn.bytesAtStart, end);
      const speakerLevels = speakerWindow.summary();
      speakerWindow.reset();
      send("time_speak_response", {
        // Do inicio ao fim do audio da resposta (tempo real falado pela IA).
        started_at: iso(turn.startedAt),
        ended_at: iso(endedAt),
        duration_ms: audio ?? endedAt - turn.startedAt,
        audio_start_ms: turn.audioStartMs,
        audio_end_ms: turn.audioEndMs,
        continuation: turn.continuation,
        bytes_sent: delta.bytesSent,
        bytes_received: delta.bytesReceived,
        speech_seconds: usageSeconds,
        speaker_rms_avg: speakerLevels.avg,
        speaker_peak: speakerLevels.peak,
        output_volume: outputVolume,
      });
    });
  };

  const buffers = { user: "", assistant: "" };
  const timers: { user?: number; assistant?: number } = {};

  const clearTimers = () => {
    if (timers.user) window.clearTimeout(timers.user);
    if (timers.assistant) window.clearTimeout(timers.assistant);
    timers.user = undefined;
    timers.assistant = undefined;
  };

  const finalize = (role: "user" | "assistant") => {
    const text = buffers[role].trim();
    buffers[role] = "";
    if (timers[role]) {
      window.clearTimeout(timers[role]);
      timers[role] = undefined;
    }
    if (role === "user") {
      if (text) handlers.onUserTranscript?.(text, true);
      return;
    }
    if (!text) {
      assistantTurn = null;
      return;
    }
    handlers.onAssistantText?.(text, true);
    finishAssistantTurn();
  };

  const appendDelta = (role: "user" | "assistant", delta: string) => {
    if (!delta) return;
    buffers[role] += delta;
    if (role === "user") handlers.onUserTranscript?.(buffers[role], false);
    else handlers.onAssistantText?.(buffers[role], false);

    if (timers[role]) window.clearTimeout(timers[role]);
    timers[role] = window.setTimeout(
      () => finalize(role),
      role === "user" ? USER_IDLE_MS : ASSISTANT_IDLE_MS,
    );
  };

  const stop = () => {
    if (closed) return;
    closed = true;
    window.clearInterval(statsTimer);
    window.clearInterval(audioTimer);
    clearTimers();
    closeSpeech();
    micMeter?.dispose();
    speakerMeter?.dispose();
    overlayElement.remove();

    // shortcut: resumo usa a ultima amostra do getStats (ate 2s antes do stop);
    // se um dia a cobranca exigir bytes exatos, tirar um snapshot final antes de fechar o pc.
    const durationMs = Date.now() - startedAt;
    const totalBytes = latest.bytesSent + latest.bytesReceived;
    send("network", {
      duration_ms: durationMs,
      bytes_sent: latest.bytesSent,
      bytes_received: latest.bytesReceived,
      kbps: durationMs > 0 ? Math.round((totalBytes * 8) / durationMs) : 0,
      packets_sent: latest.packetsSent,
      packets_received: latest.packetsReceived,
      packets_lost: latest.packetsLost,
      jitter_ms: latest.jitterMs,
      rtt_ms: latest.rttMs,
      candidate_type: latest.candidateType,
      codec: latest.codec,
      turns,
      responses,
      speech_seconds: usageSeconds,
      context_ratio: usageRatio,
      api_session_id: openaiSessionId,
      mic_rms_avg: micSession.summary().avg,
      mic_peak: micSession.summary().peak,
      speaker_rms_avg: speakerSession.summary().avg,
      speaker_peak: speakerSession.summary().peak,
      output_volume: outputVolume,
      output_muted: remoteAudio.muted,
      input: inputSettings(),
    });

    stream.getTracks().forEach((track) => track.stop());
    if (rawStream !== stream && typeof rawStream.getTracks === "function") {
      rawStream.getTracks().forEach((track) => track.stop());
    }
    processedMic.dispose();
    try {
      pc.close();
    } catch {
      /* ignore */
    }
    remoteAudio.pause();
    remoteAudio.srcObject = null;
    handlers.onStatus?.("closed");
  };

  pc.ontrack = (event) => {
    const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
    remoteAudio.srcObject = remoteStream;
    outputVolume = remoteAudio.volume;
    speakerMeter?.dispose();
    speakerMeter = createLevelMeter(remoteStream);
    void remoteAudio.play().catch(() => {});
  };

  pc.onconnectionstatechange = () => {
    if (
      pc.connectionState === "failed" ||
      pc.connectionState === "disconnected"
    ) {
      handlers.onStatus?.("error", "conexão encerrada");
      stop();
    }
  };

  stream.getTracks().forEach((track) => pc.addTrack(track, stream));

  const channel = pc.createDataChannel("oai-events");

  // ?debugEvents=1 imprime os tipos de evento recebidos (diagnostico da PoC).
  const debugEvents =
    new URLSearchParams(window.location.search).get("debugEvents") === "1";

  channel.onmessage = (message) => {
    let event: LiveEvent;
    try {
      event = JSON.parse(String(message.data));
    } catch {
      return;
    }

    // A API entrega parte dos eventos embrulhados em `response.event`.
    const inner =
      event.type === "response.event" && event.event ? event.event : null;
    const type = inner?.type ?? event.type;
    const payload: Record<string, unknown> =
      inner ?? (event as unknown as Record<string, unknown>);

    if (debugEvents) {
      console.info(
        "[ia:event]",
        type ?? "sem-tipo",
        JSON.stringify(payload).slice(0, 220),
      );
    }

    switch (type) {
      case "response.output_item.done":
        if (isToolCall(payload.item, AI_END_CONVERSATION_TOOL)) {
          handlers.onEndRequested?.("llm");
        }
        break;
      case "response.function_call_arguments.done":
        if (payload.name === AI_END_CONVERSATION_TOOL) {
          handlers.onEndRequested?.("llm");
        }
        break;
      case "response.done":
      case "response.completed":
      case "response.failed":
      case "response.incomplete": {
        const output = Array.isArray(payload.output) ? payload.output : [];
        if (output.some((item) => isToolCall(item, AI_END_CONVERSATION_TOOL))) {
          handlers.onEndRequested?.("llm");
        }
        // Fim real da resposta (inclui preambulos + delegacao concluida).
        handlers.onResponseDone?.();
        break;
      }
      case "session.input_transcript.delta":
        if (event.delta) {
          lastInputAt = Date.now();
          pendingInputSinceResponse = true;
          const inicio =
            typeof payload.start_ms === "number" ? payload.start_ms : null;
          const fim =
            typeof payload.end_ms === "number" ? payload.end_ms : null;
          if (
            speech &&
            inicio !== null &&
            inicio - speech.audioEndMs > SPEECH_GAP_MS
          ) {
            closeSpeech();
          }
          if (speech) {
            speech.audioEndMs =
              fim === null
                ? speech.audioEndMs
                : Math.max(speech.audioEndMs, fim);
          } else if (inicio !== null && fim !== null) {
            speech = {
              startedAt: lastInputAt,
              audioStartMs: inicio,
              audioEndMs: fim,
            };
          }
          appendDelta("user", event.delta);
        }
        break;
      case "session.input_transcript.done":
        finalize("user");
        break;
      case "session.output_transcript.delta":
        if (event.delta) {
          if (!assistantTurn) {
            // A resposta comecou: a fala do morador terminou.
            closeSpeech();
            const continuation = !pendingInputSinceResponse;
            const queueMs =
              continuation || lastInputAt === null
                ? null
                : Math.max(0, Date.now() - lastInputAt);
            pendingInputSinceResponse = false;
            assistantTurn = beginTurn(payload, queueMs, continuation);

            if (!continuation) {
              // Tempo ate a API comecar a devolver a resposta (fim da fala -> 1o trecho).
              const audioStart =
                typeof payload.start_ms === "number" ? payload.start_ms : null;
              const waitMs =
                speechEndedAudioMs !== null && audioStart !== null
                  ? Math.max(0, audioStart - speechEndedAudioMs)
                  : queueMs;
              send("receive_response_api", {
                at: iso(Date.now()),
                wait_ms: waitMs,
                speech_audio_end_ms: speechEndedAudioMs,
                response_audio_start_ms: audioStart,
              });
            }
          }
          touchTurn(assistantTurn, payload);
          appendDelta("assistant", event.delta);
        }
        break;
      case "session.output_transcript.done":
        finalize("assistant");
        break;
      case "session.started": {
        const session = payload.session as Record<string, unknown> | undefined;
        openaiSessionId =
          typeof session?.id === "string" ? session.id : undefined;
        break;
      }
      case "session.usage.updated": {
        const usage = payload.usage as Record<string, unknown> | undefined;
        const context = payload.context_window as
          | Record<string, unknown>
          | undefined;
        if (typeof usage?.seconds === "number") usageSeconds = usage.seconds;
        if (typeof context?.usage_ratio === "number")
          usageRatio = context.usage_ratio;
        send("usage", { seconds: usageSeconds, context_ratio: usageRatio });
        break;
      }
      case "error":
        handlers.onStatus?.(
          "error",
          event.error?.message ?? "erro na sessão de voz",
        );
        send("error", {
          phase: "session",
          reason: event.error?.message ?? "erro na sessão de voz",
        });
        break;
      default:
        if (typeof type === "string" && THINKING_EVENT_TYPES.has(type)) {
          handlers.onAssistantThinking?.(true, type);
          break;
        }
        // Eventos nao tratados aparecem no log (app_console no player) para
        // diagnosticar a API sem adivinhar nomes. Deltas ficam de fora (ruido).
        if (
          typeof type === "string" &&
          !type.endsWith(".delta") &&
          !type.endsWith("_transcript")
        ) {
          console.info(`[ia:evento nao tratado] ${type}`);
        }
        break;
    }
  };

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);

    const localSdp = pc.localDescription?.sdp ?? "";
    const apiKey = resolveOpenAiKey();

    if (!apiKey) {
      throw new Error("chave da OpenAI ausente no app (VITE_OPENAI_API_KEY)");
    }

    const sessionInstructions = buildSessionInstructions(options.instructions);
    const audioInputConfig = resolveLiveAudioInputConfig();
    const requestStartedAt = Date.now();
    let response: Response | null = null;
    let payload: unknown = {};
    let usedProfile: AudioSessionProfile = "full";

    for (let index = 0; index < AUDIO_SESSION_PROFILES.length; index += 1) {
      const profile = AUDIO_SESSION_PROFILES[index];
      usedProfile = profile;
      const attemptResponse = await fetch(resolveAiLiveUrl(), {
        method: "POST",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          session: {
            model: AI_LIVE_MODEL,
            instructions: sessionInstructions,
            audio: buildSessionAudioConfig(profile, audioInputConfig, AI_LIVE_VOICE),
            delegation: {
              type: "responses",
              responses: {
                parallel_tool_calls: false,
                model: AI_LIVE_DELEGATE_MODEL,
                instructions: sessionInstructions,
                reasoning: { effort: "medium" },
                tools: [
                  { type: "web_search" },
                  {
                    type: "function",
                    name: AI_END_CONVERSATION_TOOL,
                    description:
                      "Encerra a conversa. Chame quando o morador pedir para finalizar, se despedir (tchau, ate mais, obrigado) ou indicar claramente que terminou. Nunca chame por conta propria apenas por ter respondido uma pergunta.",
                    parameters: {
                      type: "object",
                      properties: {},
                      additionalProperties: false,
                    },
                  },
                ],
              },
            },
          },
          transport: { type: "webrtc", sdp: localSdp },
        }),
      });

      const attemptPayload: unknown = await attemptResponse.json().catch(() => ({}));
      response = attemptResponse;
      payload = attemptPayload;

      if (attemptResponse.ok) {
        break;
      }

      const errorInfo = extractApiErrorInfo(attemptPayload, attemptResponse.status);
      const hasNextProfile = index + 1 < AUDIO_SESSION_PROFILES.length;
      if (
        attemptResponse.status === 400 &&
        hasNextProfile &&
        isAudioInputParameterError(errorInfo)
      ) {
        console.warn(
          `[ia] API rejeitou audio.input (${errorInfo.param || errorInfo.code}): aplicando fallback ${AUDIO_SESSION_PROFILES[index + 1]}`,
        );
        continue;
      }

      break;
    }

    if (!response) {
      throw new Error("falha ao iniciar sessao de voz");
    }

    send("init_api", {
      // Quanto a API levou para aceitar/criar a sessao de voz.
      at: iso(requestStartedAt),
      duration_ms: Date.now() - requestStartedAt,
      status: response.status,
      ok: response.ok,
      model: AI_LIVE_MODEL,
      voice: AI_LIVE_VOICE,
      delegate_model: AI_LIVE_DELEGATE_MODEL,
      audio_profile: usedProfile,
    });

    if (!response.ok) {
      const errorInfo = extractApiErrorInfo(payload, response.status);
      throw new Error(errorInfo.message);
    }

    console.info(`[ia] sessao live criada com audioProfile=${usedProfile}`);

    const registros =
      typeof payload === "object" && payload !== null
        ? (payload as Record<string, unknown>)
        : {};
    const transporte =
      typeof registros.transport === "object" && registros.transport !== null
        ? (registros.transport as Record<string, unknown>)
        : {};
    const answerSdp =
      typeof transporte.sdp === "string"
        ? transporte.sdp
        : typeof registros.sdp === "string"
          ? registros.sdp
          : "";

    if (!answerSdp) {
      throw new Error("resposta sem sdp");
    }

    await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    handlers.onStatus?.("live");

    return { stop };
  } catch (error) {
    stop();
    throw error;
  }
}
