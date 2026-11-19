import { renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AnalyticsProvider, useAnalytics } from './AnalyticsContext';
import type { AnalyticsClient } from '../types';

function createWrapper(analytics: AnalyticsClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <AnalyticsProvider analytics={analytics}>{children}</AnalyticsProvider>;
  };
}

describe('AnalyticsContext', () => {
  it('retorna o client de analytics quando usado dentro do Provider', () => {
    const mockAnalytics: AnalyticsClient = { send: vi.fn() };

    const { result } = renderHook(() => useAnalytics(), {
      wrapper: createWrapper(mockAnalytics),
    });

    expect(result.current).toBe(mockAnalytics);
  });

  it('lanca erro quando usado fora do Provider', () => {
    expect(() => {
      renderHook(() => useAnalytics());
    }).toThrow('useAnalytics deve ser usado dentro de AnalyticsProvider');
  });
});
