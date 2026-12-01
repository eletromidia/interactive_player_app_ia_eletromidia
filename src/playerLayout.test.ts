import { describe, expect, it } from 'vitest';

import { computePlayerLayoutStyle } from './playerLayout';

describe('playerLayout', () => {
  it('no container, retorna apenas paddingRight/paddingBottom e nao aplica transform nem dimensoes fixas', () => {
    const style = computePlayerLayoutStyle({
      environment: 'container',
      dimensions: { width: 1080, height: 1920, rotate: 90 },
      sidebarPadding: '280px',
      bottomPadding: '44px',
      viewportWidth: 800,
      viewportHeight: 860,
      playerAppliedScale: false,
    });

    expect(style).toEqual({
      paddingRight: '280px',
      paddingBottom: '44px',
    });
  });

  it('no mub-rua com applyLayoutScale=false, escala as dimensoes recebidas do dados_predio para caber no viewport', () => {
    const style = computePlayerLayoutStyle({
      environment: 'mub-rua',
      dimensions: { width: 1080, height: 1920, rotate: 0 },
      sidebarPadding: '300px',
      bottomPadding: '60px',
      viewportWidth: 540,
      viewportHeight: 960,
      playerAppliedScale: false,
    });

    expect(style).toMatchObject({
      paddingRight: '0px',
      paddingBottom: '0px',
      position: 'fixed',
      width: '1080px',
      height: '1920px',
      transformOrigin: 'left top',
      transform: 'scale(0.5, 0.5)',
      top: '0',
      left: '0',
      '--player-width': '1080px',
      '--player-height': '1920px',
    });
  });

  it('no mub-rua com rotate=90, aplica rotacao e escala proporcionais sem cortar o viewport', () => {
    const style = computePlayerLayoutStyle({
      environment: 'mub-rua',
      dimensions: { width: 1920, height: 1080, rotate: 90 },
      sidebarPadding: '0px',
      bottomPadding: '0px',
      viewportWidth: 540,
      viewportHeight: 960,
      playerAppliedScale: false,
    });

    expect(style).toMatchObject({
      position: 'fixed',
      width: '1920px',
      height: '1080px',
      transformOrigin: 'left top',
      transform: 'rotate(90deg) scale(0.5, 0.5)',
      top: '0',
      left: '100%',
    });
  });

  it('no mub-rua quando playerAppliedScale=true, nao duplica transform mas preenche 100% e expoe CSS vars', () => {
    const style = computePlayerLayoutStyle({
      environment: 'mub-rua',
      dimensions: { width: 1080, height: 1920, rotate: 0 },
      sidebarPadding: '0px',
      bottomPadding: '0px',
      viewportWidth: 540,
      viewportHeight: 960,
      playerAppliedScale: true,
    });

    expect(style.transform).toBeUndefined();
    expect(style.width).toBe('100%');
    expect(style.height).toBe('100%');
    expect((style as Record<string, unknown>)['--player-width']).toBe('1080px');
    expect((style as Record<string, unknown>)['--player-height']).toBe('1920px');
  });

  it('no mub-rua sem dimensoes validas, mantem layout fluido padrao', () => {
    const style = computePlayerLayoutStyle({
      environment: 'mub-rua',
      dimensions: null,
      sidebarPadding: '200px',
      bottomPadding: '40px',
      viewportWidth: 1080,
      viewportHeight: 1920,
      playerAppliedScale: false,
    });

    expect(style).toEqual({
      paddingRight: '0px',
      paddingBottom: '0px',
    });
  });
});
