import { describe, expect, it } from 'vitest';

import { diffStats, EMPTY_SNAPSHOT, summarizeStats } from './liveMetrics';

function report(entries: Record<string, unknown>[]): RTCStatsReport {
  const map = new Map(entries.map((entry) => [String(entry.id), entry]));
  return {
    forEach: (callback: (entry: unknown) => void) => map.forEach((entry) => callback(entry)),
  } as unknown as RTCStatsReport;
}

describe('liveMetrics', () => {
  it('resume audio outbound/inbound, candidate-pair e codec', () => {
    const stats = report([
      { id: 'out', type: 'outbound-rtp', kind: 'audio', bytesSent: 12000, packetsSent: 120, codecId: 'codec' },
      {
        id: 'in',
        type: 'inbound-rtp',
        kind: 'audio',
        bytesReceived: 48000,
        packetsReceived: 450,
        packetsLost: 3,
        jitter: 0.012,
        codecId: 'codec',
      },
      { id: 'pair', type: 'candidate-pair', state: 'succeeded', currentRoundTripTime: 0.05, localCandidateId: 'local' },
      { id: 'local', type: 'local-candidate', candidateType: 'srflx' },
      { id: 'codec', type: 'codec', mimeType: 'audio/opus' },
      { id: 'video', type: 'inbound-rtp', kind: 'video', bytesReceived: 999999 },
    ]);

    expect(summarizeStats(stats)).toEqual({
      bytesSent: 12000,
      bytesReceived: 48000,
      packetsSent: 120,
      packetsReceived: 450,
      packetsLost: 3,
      jitterMs: 12,
      rttMs: 50,
      candidateType: 'srflx',
      codec: 'audio/opus',
    });
  });

  it('devolve snapshot vazio sem report', () => {
    expect(summarizeStats(null)).toEqual(EMPTY_SNAPSHOT);
  });

  it('calcula o delta de consumo entre dois snapshots', () => {
    const delta = diffStats(
      { ...EMPTY_SNAPSHOT, bytesSent: 100, bytesReceived: 400, packetsLost: 1 },
      { ...EMPTY_SNAPSHOT, bytesSent: 900, bytesReceived: 1400, packetsLost: 4, rttMs: 30 },
    );

    expect(delta).toMatchObject({ bytesSent: 800, bytesReceived: 1000, packetsLost: 3, rttMs: 30 });
  });
});
