export type ScreenEnvironment = 'mub-rua' | 'container';

const SCREEN_PARAM_VALUES: ScreenEnvironment[] = ['mub-rua', 'container'];

/** Build dedicado por tela: VITE_SCREEN_ENV=mub-rua | container (npm run build). */
export const BUILD_SCREEN_ENV: ScreenEnvironment | null = (() => {
  const value = String(import.meta.env.VITE_SCREEN_ENV ?? '').trim();
  return SCREEN_PARAM_VALUES.includes(value as ScreenEnvironment)
    ? (value as ScreenEnvironment)
    : null;
})();

/**
 * Onde o app esta rodando. Prioridade:
 * 1. `?screen=` na URL (testes/diagnostico);
 * 2. build dedicado (`VITE_SCREEN_ENV`, para gerar um zip por tipo de tela);
 * 3. deteccao automatica:
 *    - 'mub-rua': janela secundaria do player (top-level, sem parent);
 *    - 'container': iframe do Player Interativo (elevador/totem, touch).
 */
export function detectScreenEnvironment(win: Window = window): ScreenEnvironment {
  const param = new URLSearchParams(win.location.search).get('screen');
  if (param && SCREEN_PARAM_VALUES.includes(param as ScreenEnvironment)) {
    return param as ScreenEnvironment;
  }
  if (BUILD_SCREEN_ENV) {
    return BUILD_SCREEN_ENV;
  }
  return win.parent === win ? 'mub-rua' : 'container';
}

export interface SecondaryWindowPlaceAppData {
  cod?: string;
  name?: string;
  displayName?: string;
  address?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  uf?: string;
  channelWidth?: number;
  channelHeight?: number;
  rotation?: number;
}

export interface SecondaryWindowContextPayload {
  open?: boolean;
  url?: string | null;
  appId?: string | null;
  command?: string | null;
  allowedContext?: string[];
  allowedHosts?: string[];
  layout?: {
    fullWidth?: number;
    fullHeight?: number;
    rotate?: number;
    applyLayoutScale?: boolean;
    viewportWidth?: number | null;
    viewportHeight?: number | null;
  };
  context?: {
    location?: {
      cod?: string | null;
      endereco?: string | null;
      numero?: string | null;
      enderecoCompleto?: string | null;
      bairro?: string | null;
      cidade?: string | null;
      uf?: string | null;
      cep?: string | null;
      latitude?: number | string | null;
      longitude?: number | string | null;
    };
    place?: {
      cod?: string | null;
      nome?: string | null;
      nomeTemplate?: string | null;
      location?: {
        cod?: string | null;
        endereco?: string | null;
        numero?: string | null;
        bairro?: string | null;
        cidade?: string | null;
        uf?: string | null;
        cep?: string | null;
        latitude?: number | string | null;
        longitude?: number | string | null;
      };
    };
    layout?: {
      fullWidth?: number;
      fullHeight?: number;
      rotate?: number;
      viewportWidth?: number | null;
      viewportHeight?: number | null;
    };
    [key: string]: unknown;
  };
  appData?: {
    place?: SecondaryWindowPlaceAppData;
    [key: string]: unknown;
  };
}

/**
 * Ponte exposta pelo preload da janela secundaria do player
 * (`src/sidecar/electron/preload/preload.ts`). Ausente no container.
 */
export interface SecondaryWindowBridge {
  closeSecondaryWindow?: (options?: {
    reason?: string;
    toastMessage?: string;
  }) => void;
  onSecondaryWindowClosing?: (
    func: (payload: unknown) => void,
  ) => (() => void) | void;
  confirmSecondaryWindowClose?: (options?: {
    reason?: string;
    toastMessage?: string;
  }) => void;
  getSecondaryContext?: () => Promise<SecondaryWindowContextPayload | null>;
  getSecondaryData?: (
    key: string,
  ) => Promise<{ allowed: boolean; key: string; data: unknown }>;
  ipcRenderer?: {
    sendMessage?: (channel: string, args: unknown[]) => void;
  };
}

export interface SecondaryWindowCommandEvent {
  command?: string;
  button?: string;
  gesture?: string;
  payload?: Record<string, unknown>;
  timestamp?: number;
}

const CLOSE_EXPLICIT_COMMANDS = new Set([
  'SHORTCUT_DEV',
  'SHORTCUT_MAINTENANCE',
  'SHORTCUT_HANG_UP',
  'HANG_UP',
  'SHORTCUT_CLOSE_APP',
  'CLOSE_APP',
]);

const PHYSICAL_BUTTONS = new Set(['left', 'right', 'up', 'down']);

export function isToggleCloseCommand(
  detail: SecondaryWindowCommandEvent | null | undefined,
): boolean {
  if (!detail || typeof detail !== 'object') {
    return false;
  }

  const command = String(detail.command ?? '').trim().toUpperCase();
  const button = String(detail.button ?? '').trim().toLowerCase();
  const gesture = String(detail.gesture ?? '').trim().toLowerCase();

  if (command === 'SCREEN_TOUCH' || button === 'screen' || gesture === 'tap') {
    return false;
  }

  if (CLOSE_EXPLICIT_COMMANDS.has(command)) {
    return true;
  }

  if (PHYSICAL_BUTTONS.has(button)) {
    return true;
  }

  return /^(LEFT|RIGHT|UP|DOWN)_(SINGLE_PRESS|DOUBLE_PRESS|LONG_PRESS)$/.test(
    command,
  );
}

type LegacySecondaryWindowGlobals = Window & {
  CLOSE_SECONDARY_WINDOW?: (options?: {
    reason?: string;
    toastMessage?: string;
  }) => void;
  SET_SECONDARY_WINDOW_IDLE_PAUSED?: (paused: boolean) => void;
};

export function closeSecondaryApp(reason: string, win: Window = window): void {
  const bridge = getSecondaryWindowBridge(win);
  if (typeof bridge?.closeSecondaryWindow === 'function') {
    bridge.closeSecondaryWindow({ reason });
    return;
  }

  (win as LegacySecondaryWindowGlobals).CLOSE_SECONDARY_WINDOW?.({ reason });
}

export function setSecondaryIdlePaused(
  paused: boolean,
  win: Window = window,
): void {
  const bridge = getSecondaryWindowBridge(win);
  if (typeof bridge?.ipcRenderer?.sendMessage === 'function') {
    bridge.ipcRenderer.sendMessage('secondary-window:set-idle-paused', [
      { paused: Boolean(paused) },
    ]);
    return;
  }

  (win as LegacySecondaryWindowGlobals).SET_SECONDARY_WINDOW_IDLE_PAUSED?.(
    Boolean(paused),
  );
}

export function getSecondaryWindowBridge(
  win: Window = window,
): SecondaryWindowBridge | null {
  const electron = (win as Window & { electron?: SecondaryWindowBridge }).electron;
  return electron ?? null;
}

export function getInjectedSecondaryContext(
  win: Window = window,
): SecondaryWindowContextPayload | null {
  const injected = (
    win as Window & {
      __SECONDARY_WINDOW_CONTEXT__?: SecondaryWindowContextPayload;
    }
  ).__SECONDARY_WINDOW_CONTEXT__;
  return injected && typeof injected === 'object' ? injected : null;
}

export function hasPlayerAppliedLayoutScale(win: Window = window): boolean {
  const cfg = (
    win as Window & {
      __PLAYER_LAYOUT_CONFIG__?: { applyLayoutScale?: boolean };
    }
  ).__PLAYER_LAYOUT_CONFIG__;
  return cfg?.applyLayoutScale === true;
}
