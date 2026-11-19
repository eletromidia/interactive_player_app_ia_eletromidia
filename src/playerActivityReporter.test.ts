import { afterEach, describe, expect, test, vi } from 'vitest';
import { installPlayerActivityReporter } from './playerActivityReporter';

describe('installPlayerActivityReporter', () => {
  const originalParent = window.parent;

  afterEach(() => {
    Object.defineProperty(window, 'parent', { configurable: true, value: originalParent });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test('envia mensagem minima de atividade para o Container App com throttle', () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    Object.defineProperty(window, 'parent', { configurable: true, value: { postMessage } });

    const uninstall = installPlayerActivityReporter();

    document.dispatchEvent(new Event('pointerdown'));
    document.dispatchEvent(new Event('pointermove'));

    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'PLAYER_IFRAME_USER_ACTIVITY' }, '*');

    vi.advanceTimersByTime(500);

    expect(postMessage).toHaveBeenCalledTimes(2);

    uninstall();
  });
});
