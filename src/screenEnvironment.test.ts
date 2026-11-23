import { afterEach, describe, expect, it, vi } from 'vitest';

import { BUILD_SCREEN_ENV, detectScreenEnvironment } from './screenEnvironment';

describe('screenEnvironment', () => {
  afterEach(() => {
    window.history.pushState({}, '', '/');
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('sem VITE_SCREEN_ENV o build nao forca ambiente', () => {
    expect(BUILD_SCREEN_ENV).toBeNull();
  });

  it('?screen= na URL tem prioridade', () => {
    window.history.pushState({}, '', '/?screen=container');
    expect(detectScreenEnvironment()).toBe('container');

    window.history.pushState({}, '', '/?screen=mub-rua');
    expect(detectScreenEnvironment()).toBe('mub-rua');
  });

  it('jsdom (top-level) cai no ambiente mub-rua por deteccao automatica', () => {
    expect(detectScreenEnvironment()).toBe('mub-rua');
  });

  it('build dedicado VITE_SCREEN_ENV=container forca o ambiente do container', async () => {
    vi.stubEnv('VITE_SCREEN_ENV', 'container');
    vi.resetModules();

    const mod = await import('./screenEnvironment');

    expect(mod.BUILD_SCREEN_ENV).toBe('container');
    // Mesmo top-level (jsdom), o build dedicado vence a deteccao automatica.
    expect(mod.detectScreenEnvironment()).toBe('container');
  });

  it('VITE_SCREEN_ENV invalido e ignorado (cai na deteccao)', async () => {
    vi.stubEnv('VITE_SCREEN_ENV', 'tablet');
    vi.resetModules();

    const mod = await import('./screenEnvironment');

    expect(mod.BUILD_SCREEN_ENV).toBeNull();
    expect(mod.detectScreenEnvironment()).toBe('mub-rua');
  });
});
