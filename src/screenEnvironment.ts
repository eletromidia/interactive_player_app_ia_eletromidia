export type ScreenEnvironment = 'mub-rua' | 'container';

const SCREEN_PARAM_VALUES: ScreenEnvironment[] = ['mub-rua', 'container'];

/**
 * Onde o app esta rodando:
 * - 'mub-rua': janela secundaria do player (MUB de rua, sem touch) — janela
 *   top-level, `window.parent === window`. Entra direto no chat e fecha por
 *   inatividade.
 * - 'container': iframe do Player Interativo (telas de elevador, touch) —
 *   convite inicial e limpeza de conversa por inatividade.
 *
 * O parametro `?screen=` sobrescreve a deteccao automatica (diagnostico e
 * testes).
 */
export function detectScreenEnvironment(win: Window = window): ScreenEnvironment {
  const param = new URLSearchParams(win.location.search).get('screen');
  if (param && SCREEN_PARAM_VALUES.includes(param as ScreenEnvironment)) {
    return param as ScreenEnvironment;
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
