import { describe, expect, it } from 'vitest';

import {
  formatLocationContext,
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

describe('locationContext', () => {
  it('extrai os campos de localizacao do dados_predio.xml', () => {
    const context = parseLocationContext(SAMPLE_XML);

    expect(context.nome).toBe('otima_sp_0018');
    expect(context.ambiente).toBe('Abrigos Sao Paulo - Mubs');
    expect(context.endereco).toBe('Av. Paulista');
    expect(context.numero).toBe('1000');
    expect(context.cidade).toBe('Sao Paulo');
    expect(context.estado).toBe('SP');
    expect(context.latitude).toBe('-23.5733455');
  });

  it('formata o contexto de localizacao para o prompt da IA', () => {
    const text = formatLocationContext(parseLocationContext(SAMPLE_XML));

    expect(text).toContain('otima_sp_0018');
    expect(text).toContain('Av. Paulista, 1000');
    expect(text).toContain('Sao Paulo');
    expect(text).toContain('SP');
    expect(text.toLowerCase()).toContain('localiza');
  });

  it('retorna texto vazio quando nao ha dados de localizacao', () => {
    expect(formatLocationContext(parseLocationContext('<predio/>'))).toBe('');
  });

  it('nao quebra com XML invalido', () => {
    expect(parseLocationContext('isso nao e xml')).toEqual({});
  });
});
