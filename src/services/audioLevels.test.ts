import { describe, expect, it } from 'vitest';

import { LevelWindow, roundLevel } from './audioLevels';

describe('audioLevels', () => {
  it('acumula media e pico das amostras', () => {
    const window = new LevelWindow();
    window.push({ rms: 0.1, peak: 0.2 });
    window.push({ rms: 0.3, peak: 0.9 });
    window.push({ rms: 0.2, peak: 0.4 });

    expect(window.summary()).toEqual({ avg: 0.2, peak: 0.9 });
  });

  it('zera ao resetar', () => {
    const window = new LevelWindow();
    window.push({ rms: 0.5, peak: 0.8 });
    window.reset();

    expect(window.summary()).toEqual({ avg: 0, peak: 0 });
  });

  it('arredonda para 4 casas', () => {
    expect(roundLevel(0.123456)).toBe(0.1235);
  });
});
