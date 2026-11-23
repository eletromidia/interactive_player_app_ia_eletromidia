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

/**
 * Ponte exposta pelo preload da janela secundaria do player
 * (`src/sidecar/electron/preload/preload.ts`). Ausente no container.
 */
export interface SecondaryWindowBridge {
  closeSecondaryWindow?: (options?: {
    reason?: string;
    toastMessage?: string;
  }) => void;
  ipcRenderer?: {
    sendMessage?: (channel: string, args: unknown[]) => void;
  };
}

export function getSecondaryWindowBridge(
  win: Window = window,
): SecondaryWindowBridge | null {
  const electron = (win as Window & { electron?: SecondaryWindowBridge }).electron;
  return electron ?? null;
}
