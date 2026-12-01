import { afterEach, describe, expect, it, vi } from 'vitest';

import { AI_END_CONVERSATION_TOOL, buildSessionInstructions } from '../config/ai';
import {
  extractPlayerRuntimeContext,
  formatLocationContext,
  loadPlayerRuntimeContext,
  parseLocationContext,
} from './locationContext';

const SAMPLE_XML = `<?xml version="1.0" encoding="iso-8859-1"?>
<predio>
  <nome>otima_sp_0018</nome>
  <ambiente>Abrigos Sao Paulo - Mubs</ambiente>
  <endereco>Av. Paulista</endereco>
  <numero>1000</numero>
  <regiao>Bela Vista</regiao>
  <cidade>Sao Paulo</cidade>
  <estado>SP</estado>
  <latitude>-23.5733455</latitude>
  <longitude>-46.6550994</longitude>
</predio>`;

const SAMPLE_PLAYER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<predio>
  <nome>mub_paulista_01</nome>
  <ambiente>Abrigos SP</ambiente>
  <endereco>Av. Paulista</endereco>
  <numero>1500</numero>
  <bairro>Bela Vista</bairro>
  <cidade>Sao Paulo</cidade>
  <uf>SP</uf>
  <cep>01310-100</cep>
  <latitude>-23.5614</latitude>
  <longitude>-46.6559</longitude>
  <channel_w>1080</channel_w>
  <channel_h>1920</channel_h>
  <rotacao>0</rotacao>
</predio>`;

describe('locationContext', () => {
  afterEach(() => {
    delete (window as unknown as { __SECONDARY_WINDOW_CONTEXT__?: unknown })
      .__SECONDARY_WINDOW_CONTEXT__;
    delete (window as unknown as { electron?: unknown }).electron;
    vi.unstubAllGlobals();
  });

  it('extrai os campos de localizacao e dimensoes do dados_predio.xml (incluindo uf, bairro, channel_w, channel_h e rotacao)', () => {
    const context = parseLocationContext(SAMPLE_XML);

    expect(context.nome).toBe('otima_sp_0018');
    expect(context.ambiente).toBe('Abrigos Sao Paulo - Mubs');
    expect(context.endereco).toBe('Av. Paulista');
    expect(context.numero).toBe('1000');
    expect(context.cidade).toBe('Sao Paulo');
    expect(context.estado).toBe('SP');
    expect(context.latitude).toBe('-23.5733455');

    const fullContext = parseLocationContext(SAMPLE_PLAYER_XML);
    expect(fullContext.uf).toBe('SP');
    expect(fullContext.bairro).toBe('Bela Vista');
    expect(fullContext.cep).toBe('01310-100');
    expect(fullContext.channelWidth).toBe(1080);
    expect(fullContext.channelHeight).toBe(1920);
    expect(fullContext.rotation).toBe(0);
  });

  it('formata o contexto de localizacao e instrui busca na internet para transito, clima e transporte publico', () => {
    const text = formatLocationContext(parseLocationContext(SAMPLE_XML));

    expect(text).toContain('otima_sp_0018');
    expect(text).toContain('Av. Paulista, 1000');
    expect(text).toContain('Sao Paulo');
    expect(text).toContain('SP');
    expect(text.toLowerCase()).toContain('localiza');
    expect(text.toLowerCase()).toMatch(/tr[aâ]nsito/);
    expect(text.toLowerCase()).toContain('clima');
    expect(text.toLowerCase()).toMatch(/transporte p[uú]blico/);
    expect(text.toLowerCase()).toMatch(/busca|internet|web_search/);
  });

  it('extractPlayerRuntimeContext extrai location (com lat/long numericos) e dimensions do payload da SecondaryWindow', () => {
    const extracted = extractPlayerRuntimeContext({
      url: 'http://localhost/apps/ia/index.html',
      appId: 'ia',
      layout: { fullWidth: 1080, fullHeight: 1920, rotate: 90 },
      context: {
        location: {
          cod: '148',
          endereco: 'Av. Brigadeiro Faria Lima',
          numero: '2000',
          bairro: 'Pinheiros',
          cidade: 'Sao Paulo',
          uf: 'SP',
          cep: '01451-000',
          latitude: -23.5742,
          longitude: -46.6871,
        },
        place: {
          nome: 'otima_fl_200',
          nomeTemplate: 'Faria Lima 2000',
        },
        layout: {
          fullWidth: 1080,
          fullHeight: 1920,
          rotate: 0,
        },
      },
      appData: {
        place: {
          channelWidth: 720,
          channelHeight: 1280,
          rotation: 270,
        },
      },
    });

    expect(extracted.location).toMatchObject({
      nome: 'otima_fl_200',
      endereco: 'Av. Brigadeiro Faria Lima',
      numero: '2000',
      bairro: 'Pinheiros',
      cidade: 'Sao Paulo',
      uf: 'SP',
      cep: '01451-000',
      latitude: '-23.5742',
      longitude: '-46.6871',
    });
    expect(extracted.dimensions).toEqual({
      width: 720,
      height: 1280,
      rotate: 270,
    });
    expect(extracted.locationInstructions).toContain('Av. Brigadeiro Faria Lima, 2000');
    expect(extracted.locationInstructions).toContain('-23.5742');
    expect(extracted.locationInstructions).toContain('-46.6871');
  });

  it('loadPlayerRuntimeContext prioriza bridge/payload do player no mub-rua e mantem dados_predio.xml no container', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () => SAMPLE_PLAYER_XML,
    }));
    vi.stubGlobal('fetch', fetchMock);

    const getSecondaryContext = vi.fn(async () => ({
      context: {
        location: {
          endereco: 'Rua Augusta',
          numero: '500',
          cidade: 'Sao Paulo',
          uf: 'SP',
          latitude: -23.553,
          longitude: -46.652,
        },
        layout: {
          fullWidth: 1080,
          fullHeight: 1920,
          rotate: 0,
        },
      },
    }));
    (window as unknown as { electron: unknown }).electron = {
      getSecondaryContext,
    };

    const mubRuntime = await loadPlayerRuntimeContext('mub-rua');
    expect(getSecondaryContext).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mubRuntime.source).toBe('player');
    expect(mubRuntime.locationInstructions).toContain('Rua Augusta, 500');
    expect(mubRuntime.dimensions).toEqual({ width: 1080, height: 1920, rotate: 0 });

    const containerRuntime = await loadPlayerRuntimeContext('container');
    expect(getSecondaryContext).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(containerRuntime.source).toBe('dados_predio');
    expect(containerRuntime.locationInstructions).toContain('Av. Paulista, 1500');
    expect(containerRuntime.dimensions).toEqual({ width: 1080, height: 1920, rotate: 0 });
  });

  it('decodifica dados_predio.xml em iso-8859-1 preservando acentos sem caractere invalido', async () => {
    const xmlLatin1 = `<?xml version="1.0" encoding="iso-8859-1"?>
<predio>
  <nome>otima_sp_0018</nome>
  <endereco>Av Brig Luís Antônio</endereco>
  <numero>3150</numero>
  <regiao>JD PAULISTA</regiao>
  <cidade>São Paulo</cidade>
  <uf>SP</uf>
  <channel_w>1080</channel_w>
  <channel_h>1920</channel_h>
  <rotacao>0</rotacao>
</predio>`;
    const latin1Bytes = Uint8Array.from(xmlLatin1, (ch) => ch.charCodeAt(0) & 0xff);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        headers: { get: () => 'application/xml' },
        arrayBuffer: async () => latin1Bytes.buffer,
        text: async () => new TextDecoder('utf-8').decode(latin1Bytes),
      })),
    );

    const runtime = await loadPlayerRuntimeContext('container');

    expect(runtime.source).toBe('dados_predio');
    expect(runtime.location.cidade).toBe('São Paulo');
    expect(runtime.location.endereco).toBe('Av Brig Luís Antônio');
    expect(runtime.locationInstructions).not.toContain('\uFFFD');
    expect(runtime.locationInstructions).toContain('São Paulo');
  });

  it('buildSessionInstructions preserva integralmente AI_SYSTEM_PROMPT ao concatenar contexto de localizacao', () => {
    const instructions = buildSessionInstructions(
      formatLocationContext(parseLocationContext(SAMPLE_XML)),
    );

    expect(instructions).toContain(AI_END_CONVERSATION_TOOL);
    expect(instructions).toContain('assistente por voz');
    expect(instructions).toContain('Av. Paulista, 1000');
    expect(instructions.toLowerCase()).toMatch(/tr[aâ]nsito/);
    expect(instructions.toLowerCase()).toContain('clima');
    expect(instructions.toLowerCase()).toMatch(/transporte p[uú]blico/);
  });

  it('retorna texto vazio quando nao ha dados de localizacao', () => {
    expect(formatLocationContext(parseLocationContext('<predio/>'))).toBe('');
  });

  it('nao quebra com XML invalido', () => {
    expect(parseLocationContext('isso nao e xml')).toEqual({});
  });
});
