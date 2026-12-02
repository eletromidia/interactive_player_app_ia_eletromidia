import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  PLAYER_APP_ACTION_TYPE,
  PLAYER_APP_DATA_TYPE,
  PLAYER_APP_READY_TYPE,
  type ParsedPlayerAppAction,
} from './playerContract';
import { PlayerContextProvider, usePlayerContext } from './PlayerContext';

function Consumer({
  onAction,
  onReadyPromise,
}: {
  onAction?: (action: ParsedPlayerAppAction) => void;
  onReadyPromise?: (p: ReturnType<ReturnType<typeof usePlayerContext>['ensureReady']>) => void;
}) {
  const ctx = usePlayerContext();

  return (
    <div>
      <span data-testid="env">{ctx.environment}</span>
      <span data-testid="source">{ctx.source}</span>
      <span data-testid="ready">{String(ctx.isReady)}</span>
      <span data-testid="instructions">{ctx.locationInstructions}</span>
      <span data-testid="dims">
        {ctx.dimensions
          ? `${ctx.dimensions.width}x${ctx.dimensions.height}@${ctx.dimensions.rotate}`
          : 'none'}
      </span>
      <span data-testid="scale">{String(ctx.playerAppliedScale)}</span>
      <span data-testid="sidebar">{ctx.sidebarPadding}</span>
      <span data-testid="bottom">{ctx.bottomPadding}</span>
      <span data-testid="viewport">{`${ctx.viewport.width}x${ctx.viewport.height}`}</span>
      <button
        type="button"
        onClick={() => {
          onReadyPromise?.(ctx.ensureReady());
        }}
      >
        ensure
      </button>
      <button
        type="button"
        onClick={() => {
          if (onAction) {
            ctx.subscribeAction(onAction);
          }
        }}
      >
        subscribe
      </button>
    </div>
  );
}

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<dados>
  <predio>
    <nome>totem_xml</nome>
    <endereco>Av. Brigadeiro Faria Lima</endereco>
    <numero>3477</numero>
    <bairro>Itaim Bibi</bairro>
    <cidade>São Paulo</cidade>
    <uf>SP</uf>
    <channel_w>800</channel_w>
    <channel_h>1422</channel_h>
    <rotacao>0</rotacao>
  </predio>
</dados>`;

describe('PlayerContextProvider', () => {
  const originalParent = window.parent;

  beforeEach(() => {
    window.history.pushState({}, '', '/?screen=container');
    window.localStorage.clear();
    delete (window as unknown as { __SECONDARY_WINDOW_CONTEXT__?: unknown })
      .__SECONDARY_WINDOW_CONTEXT__;
    delete (window as unknown as { __PLAYER_LAYOUT_CONFIG__?: unknown })
      .__PLAYER_LAYOUT_CONFIG__;
    delete (window as unknown as { electron?: unknown }).electron;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })));
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: originalParent,
    });
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('envia PLAYER_APP_READY para window.parent no modo container e para window no mub-rua', () => {
    const parentPostMessage = vi.fn();
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: { postMessage: parentPostMessage },
    });

    render(
      <PlayerContextProvider>
        <Consumer />
      </PlayerContextProvider>,
    );

    expect(parentPostMessage).toHaveBeenCalledWith(
      {
        type: PLAYER_APP_READY_TYPE,
        appId: 'ia',
        protocolVersion: 1,
      },
      '*',
    );

    cleanup();
    window.history.pushState({}, '', '/?screen=mub-rua');
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: window,
    });
    const windowPostMessageSpy = vi.spyOn(window, 'postMessage');

    render(
      <PlayerContextProvider>
        <Consumer />
      </PlayerContextProvider>,
    );

    expect(windowPostMessageSpy).toHaveBeenCalledWith(
      {
        type: PLAYER_APP_READY_TYPE,
        appId: 'ia',
        protocolVersion: 1,
      },
      expect.any(String),
    );
  });

  it('atualiza contexto ao receber PLAYER_APP_DATA via postMessage e resolve ensureReady imediatamente', async () => {
    render(
      <PlayerContextProvider>
        <Consumer />
      </PlayerContextProvider>,
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'mub-rua',
            location: {
              nome: 'mub_1',
              endereco: 'Av. Paulista',
              numero: '1578',
              cidade: 'São Paulo',
              uf: 'SP',
            },
            layout: {
              dimensions: { width: 1080, height: 1920, rotate: 90 },
              applyLayoutScale: true,
              sidebarWidthPx: 120,
              sidebarBottomReservePx: 100,
              serviceBarHeightPx: 40,
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByTestId('source').textContent).toBe('postmessage');
    });

    expect(screen.getByTestId('ready').textContent).toBe('true');
    expect(screen.getByTestId('instructions').textContent).toContain('Av. Paulista, 1578');
    expect(screen.getByTestId('dims').textContent).toBe('1080x1920@90');
    expect(screen.getByTestId('scale').textContent).toBe('true');
    expect(screen.getByTestId('sidebar').textContent).toBe('120px');
    expect(screen.getByTestId('bottom').textContent).toBe('140px');
  });

  it('ensureReady resolve pelo fallback de dados_predio.xml e localStorage no container quando postMessage nao chega', async () => {
    window.localStorage.setItem('player.sidebarWidthPx', '260');
    window.localStorage.setItem('player.sidebarBottomReservePx', '50');
    window.localStorage.setItem(
      'player.servicebarConfig',
      JSON.stringify({ alturaBarraFlat: 90 }),
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () => SAMPLE_XML,
      })),
    );

    let resolvedPromise: ReturnType<ReturnType<typeof usePlayerContext>['ensureReady']> | undefined;

    render(
      <PlayerContextProvider>
        <Consumer
          onReadyPromise={(p) => {
            resolvedPromise = p;
          }}
        />
      </PlayerContextProvider>,
    );

    expect(screen.getByTestId('sidebar').textContent).toBe('260px');
    expect(screen.getByTestId('bottom').textContent).toBe('140px');

    screen.getByText('ensure').click();
    const resolved = await resolvedPromise;

    expect(resolved?.source).toBe('dados_predio');
    expect(resolved?.locationInstructions).toContain('Av. Brigadeiro Faria Lima, 3477');
    await waitFor(() => {
      expect(screen.getByTestId('source').textContent).toBe('dados_predio');
      expect(screen.getByTestId('ready').textContent).toBe('true');
    });

    // storage update continua funcionando no container
    act(() => {
      window.localStorage.setItem('player.sidebarWidthPx', '300');
      window.dispatchEvent(new Event('storage'));
    });
    expect(screen.getByTestId('sidebar').textContent).toBe('300px');

    // se PLAYER_APP_DATA chegar depois do fallback, atualiza sem perder dados; payload legado vazio nao apaga
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            app: { id: 'ia' },
            title: 'IA',
          },
        }),
      );
    });
    expect(screen.getByTestId('instructions').textContent).toContain(
      'Av. Brigadeiro Faria Lima, 3477',
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            location: {
              endereco: 'Rua Augusta',
              numero: '500',
              cidade: 'São Paulo',
              uf: 'SP',
            },
          },
        }),
      );
    });
    expect(screen.getByTestId('instructions').textContent).toContain('Rua Augusta, 500');
    expect(screen.getByTestId('dims').textContent).toBe('800x1422@0');
  });

  it('mantem fallback legado (player:ready, player:command, onSecondaryWindowClosing) e entrega PLAYER_APP_ACTION no subscribeAction', async () => {
    window.history.pushState({}, '', '/?screen=mub-rua');
    let closingCallback: ((payload: unknown) => void) | undefined;

    (window as unknown as { electron: unknown }).electron = {
      getSecondaryContext: vi.fn(async () => null),
      onSecondaryWindowClosing: vi.fn((cb: (payload: unknown) => void) => {
        closingCallback = cb;
        return () => {};
      }),
    };

    const actions: ParsedPlayerAppAction[] = [];

    render(
      <PlayerContextProvider>
        <Consumer onAction={(action) => actions.push(action)} />
      </PlayerContextProvider>,
    );

    screen.getByText('subscribe').click();

    // Evento legado player:ready
    act(() => {
      window.dispatchEvent(
        new CustomEvent('player:ready', {
          detail: {
            context: {
              location: {
                endereco: 'Rua Bela Cintra',
                numero: '100',
                cidade: 'São Paulo',
                uf: 'SP',
              },
            },
          },
        }),
      );
    });
    expect(screen.getByTestId('instructions').textContent).toContain('Rua Bela Cintra, 100');

    // Acao unificada PLAYER_APP_ACTION
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'toggle-close',
            command: 'LEFT_SINGLE_PRESS',
            button: 'left',
          },
        }),
      );
    });

    // Evento legado player:command
    act(() => {
      window.dispatchEvent(
        new CustomEvent('player:command', {
          detail: { command: 'RIGHT_SINGLE_PRESS', button: 'right' },
        }),
      );
    });

    // Bridge legado onSecondaryWindowClosing
    act(() => {
      closingCallback?.({ reason: 'player-shutdown' });
    });

    expect(actions).toEqual([
      expect.objectContaining({ action: 'toggle-close', button: 'left' }),
      expect.objectContaining({ action: 'toggle-close', button: 'right' }),
      { action: 'closing', reason: 'player-shutdown' },
    ]);
  });
});
