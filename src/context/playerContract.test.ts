import { describe, expect, it } from 'vitest';

import {
  PLAYER_APP_ACTION_TYPE,
  PLAYER_APP_DATA_TYPE,
  PLAYER_APP_READY_TYPE,
  buildPlayerAppReadyMessage,
  parsePlayerAppActionMessage,
  parsePlayerAppDataMessage,
} from './playerContract';

describe('playerContract', () => {
  it('buildPlayerAppReadyMessage retorna o payload de handshake padrao', () => {
    expect(buildPlayerAppReadyMessage()).toEqual({
      type: PLAYER_APP_READY_TYPE,
      appId: 'ia',
      protocolVersion: 1,
    });
  });

  describe('parsePlayerAppDataMessage', () => {
    it('retorna null para payloads invalidos ou com type diferente de PLAYER_APP_DATA', () => {
      expect(parsePlayerAppDataMessage(null)).toBeNull();
      expect(parsePlayerAppDataMessage('PLAYER_APP_DATA')).toBeNull();
      expect(parsePlayerAppDataMessage({ type: 'PLAYER_APP_READY' })).toBeNull();
      expect(parsePlayerAppDataMessage({ type: 'OTHER' })).toBeNull();
    });

    it('extrai environment, location, dimensions, applyLayoutScale e reservas do formato unificado', () => {
      const parsed = parsePlayerAppDataMessage({
        type: PLAYER_APP_DATA_TYPE,
        environment: 'container',
        location: {
          nome: 'totem_18',
          ambiente: 'Hall Principal',
          endereco: 'Av. Paulista',
          numero: '1578',
          bairro: 'Bela Vista',
          cidade: 'São Paulo',
          uf: 'SP',
          cep: '01310-200',
          latitude: '-23.5614',
          longitude: '-46.6559',
        },
        layout: {
          dimensions: { width: 1080, height: 1920, rotate: 90 },
          applyLayoutScale: true,
          sidebarWidthPx: 140,
          sidebarBottomReservePx: 132,
          serviceBarHeightPx: 80,
          sidebarPosition: 'bottom',
        },
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.environment).toBe('container');
      expect(parsed?.hasLocation).toBe(true);
      expect(parsed?.hasLayout).toBe(true);
      expect(parsed?.location.endereco).toBe('Av. Paulista');
      expect(parsed?.location.cidade).toBe('São Paulo');
      expect(parsed?.locationInstructions).toContain('Av. Paulista, 1578');
      expect(parsed?.locationInstructions).toContain('totem_18');
      expect(parsed?.dimensions).toEqual({ width: 1080, height: 1920, rotate: 90 });
      expect(parsed?.applyLayoutScale).toBe(true);
      expect(parsed?.sidebarPadding).toBe('140px');
      expect(parsed?.bottomPadding).toBe('212px');
      expect(parsed?.sidebarPosition).toBe('bottom');
    });

    it('extrai dados quando o payload segue o formato SecondaryWindowContextPayload', () => {
      const parsed = parsePlayerAppDataMessage({
        type: PLAYER_APP_DATA_TYPE,
        environment: 'mub-rua',
        layout: {
          fullWidth: 1080,
          fullHeight: 1920,
          rotate: 0,
          applyLayoutScale: false,
        },
        context: {
          place: { nome: 'mub_paulista' },
          location: {
            endereco: 'Rua Bela Cintra',
            numero: '100',
            bairro: 'Consolação',
            cidade: 'São Paulo',
            uf: 'SP',
            latitude: '-23.556',
            longitude: '-46.662',
          },
        },
        appData: {
          place: {
            channelWidth: 1080,
            channelHeight: 1920,
            rotation: 0,
          },
        },
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.environment).toBe('mub-rua');
      expect(parsed?.hasLocation).toBe(true);
      expect(parsed?.hasLayout).toBe(true);
      expect(parsed?.locationInstructions).toContain('Rua Bela Cintra, 100');
      expect(parsed?.locationInstructions).toContain('mub_paulista');
      expect(parsed?.dimensions).toEqual({ width: 1080, height: 1920, rotate: 0 });
      expect(parsed?.applyLayoutScale).toBe(false);
    });

    it('ignora payload legado do Container App sem location nem layout sem sobrescrever estado valido', () => {
      const parsed = parsePlayerAppDataMessage({
        type: PLAYER_APP_DATA_TYPE,
        app: { id: 'ia', name: 'IA Eletromidia' },
        title: 'IA',
        titulo: 'IA',
        data: 'texto legado',
      });

      expect(parsed).not.toBeNull();
      expect(parsed?.hasLocation).toBe(false);
      expect(parsed?.hasLayout).toBe(false);
      expect(parsed?.locationInstructions).toBe('');
      expect(parsed?.dimensions).toBeNull();
      expect(parsed?.sidebarPadding).toBeUndefined();
      expect(parsed?.bottomPadding).toBeUndefined();
      expect(parsed?.applyLayoutScale).toBeUndefined();
    });
  });

  describe('parsePlayerAppActionMessage', () => {
    it('retorna null quando type nao for PLAYER_APP_ACTION', () => {
      expect(parsePlayerAppActionMessage(null)).toBeNull();
      expect(parsePlayerAppActionMessage({ type: 'PLAYER_APP_DATA' })).toBeNull();
      expect(parsePlayerAppActionMessage({ type: PLAYER_APP_ACTION_TYPE })).toBeNull();
    });

    it('normaliza toggle-close respeitando isToggleCloseCommand e ignorando toque na tela', () => {
      expect(
        parsePlayerAppActionMessage({
          type: PLAYER_APP_ACTION_TYPE,
          action: 'toggle-close',
          command: 'LEFT_SINGLE_PRESS',
          button: 'left',
        }),
      ).toEqual({
        action: 'toggle-close',
        command: 'LEFT_SINGLE_PRESS',
        button: 'left',
        gesture: undefined,
        reason: undefined,
      });

      expect(
        parsePlayerAppActionMessage({
          type: PLAYER_APP_ACTION_TYPE,
          action: 'toggle-close',
          command: 'SCREEN_TOUCH',
          button: 'screen',
          gesture: 'tap',
        }),
      ).toBeNull();

      expect(
        parsePlayerAppActionMessage({
          type: PLAYER_APP_ACTION_TYPE,
          action: 'toggle-close',
        }),
      ).toEqual({
        action: 'toggle-close',
        command: undefined,
        button: undefined,
        gesture: undefined,
        reason: undefined,
      });
    });

    it('normaliza acao closing com reason', () => {
      expect(
        parsePlayerAppActionMessage({
          type: PLAYER_APP_ACTION_TYPE,
          action: 'closing',
          reason: 'timeout',
        }),
      ).toEqual({
        action: 'closing',
        reason: 'timeout',
        command: undefined,
        button: undefined,
        gesture: undefined,
      });
    });
  });
});
