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

describe('PlayerContextProvider (contrato unificado via postMessage)', () => {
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

  it('recebe PLAYER_APP_DATA via postMessage, resolve ensureReady e nao sobrescreve padding no resize', async () => {
    window.localStorage.setItem('player.sidebarWidthPx', '999');

    render(
      <PlayerContextProvider>
        <Consumer />
      </PlayerContextProvider>,
    );

    // Ignora localStorage legado mesmo no container
    expect(screen.getByTestId('sidebar').textContent).toBe('0px');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'container',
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

    // resize atualiza apenas viewport sem zerar padding vindo do postMessage
    act(() => {
      window.innerWidth = 800;
      window.innerHeight = 1422;
      window.dispatchEvent(new Event('resize'));
    });

    expect(screen.getByTestId('viewport').textContent).toBe('800x1422');
    expect(screen.getByTestId('sidebar').textContent).toBe('120px');
    expect(screen.getByTestId('bottom').textContent).toBe('140px');
  });

  it('no container mescla layout do PLAYER_APP_DATA com location do dados_predio.xml', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () => SAMPLE_XML,
      })),
    );

    let resolvedPromise: ReturnType<ReturnType<typeof usePlayerContext>['ensureReady']> | undefined;

    render(
      <PlayerContextProvider readyTimeoutMs={0}>
        <Consumer
          onReadyPromise={(p) => {
            resolvedPromise = p;
          }}
        />
      </PlayerContextProvider>,
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_DATA_TYPE,
            environment: 'container',
            layout: {
              sidebarWidthPx: 140,
              sidebarBottomReservePx: 0,
              serviceBarHeightPx: 60,
              dimensions: { width: 800, height: 1422, rotate: 0 },
            },
          },
        }),
      );
    });

    screen.getByText('ensure').click();
    const resolved = await resolvedPromise;

    await waitFor(() => {
      expect(screen.getByTestId('instructions').textContent).toContain(
        'Av. Brigadeiro Faria Lima, 3477',
      );
    });
    expect(resolved?.locationInstructions).toContain('Av. Brigadeiro Faria Lima, 3477');
    expect(screen.getByTestId('sidebar').textContent).toBe('140px');
    expect(screen.getByTestId('bottom').textContent).toBe('60px');
    expect(screen.getByTestId('dims').textContent).toBe('800x1422@0');
  });

  it('entrega PLAYER_APP_ACTION no subscribeAction e ignora eventos legados (player:ready, player:command, onSecondaryWindowClosing)', async () => {
    window.history.pushState({}, '', '/?screen=mub-rua');
    let closingCallback: ((payload: unknown) => void) | undefined;

    (window as unknown as { electron: unknown }).electron = {
      getSecondaryContext: vi.fn(async () => ({
        context: { location: { endereco: 'Legado Bridge', cidade: 'SP', uf: 'SP' } },
      })),
      onSecondaryWindowClosing: vi.fn((cb: (payload: unknown) => void) => {
        closingCallback = cb;
        return () => {};
      }),
    };

    const actions: ParsedPlayerAppAction[] = [];

    render(
      <PlayerContextProvider readyTimeoutMs={0}>
        <Consumer onAction={(action) => actions.push(action)} />
      </PlayerContextProvider>,
    );

    screen.getByText('subscribe').click();

    // Eventos legados devem ser ignorados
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
      window.dispatchEvent(
        new CustomEvent('player:command', {
          detail: { command: 'RIGHT_SINGLE_PRESS', button: 'right' },
        }),
      );
      closingCallback?.({ reason: 'legacy-close' });
    });

    expect(screen.getByTestId('instructions').textContent).toBe('');
    expect(actions).toEqual([]);

    // Apenas PLAYER_APP_ACTION via postMessage deve disparar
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
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PLAYER_APP_ACTION_TYPE,
            action: 'closing',
            reason: 'player-shutdown',
          },
        }),
      );
    });

    expect(actions).toEqual([
      expect.objectContaining({ action: 'toggle-close', button: 'left' }),
      { action: 'closing', reason: 'player-shutdown' },
    ]);
  });

  it('ensureReady resolve apos readyTimeoutMs quando PLAYER_APP_DATA nao chega no mub-rua', async () => {
    vi.useFakeTimers();
    window.history.pushState({}, '', '/?screen=mub-rua');

    let resolved = false;
    let readyPromise: Promise<unknown> | undefined;

    render(
      <PlayerContextProvider readyTimeoutMs={200}>
        <Consumer
          onReadyPromise={(p) => {
            readyPromise = p.then((res) => {
              resolved = true;
              return res;
            });
          }}
        />
      </PlayerContextProvider>,
    );

    screen.getByText('ensure').click();
    await act(async () => {
      await Promise.resolve();
    });
    expect(resolved).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(250);
      await readyPromise;
    });
    expect(resolved).toBe(true);
    vi.useRealTimers();
  });
});
