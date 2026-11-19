/**
 * Extrato de metricas de rede (WebRTC) e de uso da API de voz.
 *
 * Serve apenas ao analytics: nao guarda audio, texto nem qualquer dado pessoal.
 */

export interface NetworkSnapshot {
  bytesSent: number;
  bytesReceived: number;
  packetsSent: number;
  packetsReceived: number;
  packetsLost: number;
  jitterMs: number;
  rttMs: number;
  candidateType: string;
  codec: string;
}

export const EMPTY_SNAPSHOT: NetworkSnapshot = {
  bytesSent: 0,
  bytesReceived: 0,
  packetsSent: 0,
  packetsReceived: 0,
  packetsLost: 0,
  jitterMs: 0,
  rttMs: 0,
  candidateType: '',
  codec: '',
};

interface StatsEntry {
  id: string;
  type: string;
  kind?: string;
  state?: string;
  nominated?: boolean;
  bytesSent?: number;
  bytesReceived?: number;
  packetsSent?: number;
  packetsReceived?: number;
  packetsLost?: number;
  jitter?: number;
  currentRoundTripTime?: number;
  localCandidateId?: string;
  codecId?: string;
  mimeType?: string;
  candidateType?: string;
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Resume o RTCStatsReport de audio: bytes, pacotes, perda, jitter, RTT,
 * tipo de candidato e codec.
 */
export function summarizeStats(report: RTCStatsReport | null | undefined): NetworkSnapshot {
  const snapshot: NetworkSnapshot = { ...EMPTY_SNAPSHOT };
  if (!report) return snapshot;

  const entries = new Map<string, StatsEntry>();
  report.forEach((entry) => {
    const typed = entry as unknown as StatsEntry;
    entries.set(typed.id, typed);
  });
  const all = [...entries.values()];

  const outbound = all.find((entry) => entry.type === 'outbound-rtp' && entry.kind === 'audio');
  const inbound = all.find((entry) => entry.type === 'inbound-rtp' && entry.kind === 'audio');
  const pairs = all.filter((entry) => entry.type === 'candidate-pair');
  const pair = pairs.find((entry) => entry.state === 'succeeded' || entry.nominated) ?? pairs[0];

  const local = pair?.localCandidateId ? entries.get(pair.localCandidateId) : undefined;
  const codecId = outbound?.codecId ?? inbound?.codecId;
  const codec = codecId ? entries.get(codecId) : undefined;

  snapshot.bytesSent = num(outbound?.bytesSent);
  snapshot.packetsSent = num(outbound?.packetsSent);
  snapshot.bytesReceived = num(inbound?.bytesReceived);
  snapshot.packetsReceived = num(inbound?.packetsReceived);
  snapshot.packetsLost = num(inbound?.packetsLost);
  // jitter e RTT chegam em segundos no getStats.
  snapshot.jitterMs = Math.round(num(inbound?.jitter) * 1000);
  snapshot.rttMs = Math.round(num(pair?.currentRoundTripTime) * 1000);
  snapshot.candidateType = local?.candidateType ?? '';
  snapshot.codec = codec?.mimeType ?? '';
  return snapshot;
}

/** Delta de consumo de rede entre dois snapshots. */
export function diffStats(before: NetworkSnapshot, after: NetworkSnapshot): NetworkSnapshot {
  return {
    bytesSent: Math.max(0, after.bytesSent - before.bytesSent),
    bytesReceived: Math.max(0, after.bytesReceived - before.bytesReceived),
    packetsSent: Math.max(0, after.packetsSent - before.packetsSent),
    packetsReceived: Math.max(0, after.packetsReceived - before.packetsReceived),
    packetsLost: Math.max(0, after.packetsLost - before.packetsLost),
    jitterMs: after.jitterMs,
    rttMs: after.rttMs,
    candidateType: after.candidateType,
    codec: after.codec,
  };
}
