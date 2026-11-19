import { createContext, useContext, type ReactNode } from 'react';

import type { AnalyticsClient } from '../types';

const AnalyticsContext = createContext<AnalyticsClient | null>(null);

export function AnalyticsProvider({
  children,
  analytics,
}: {
  children: ReactNode;
  analytics: AnalyticsClient;
}) {
  return <AnalyticsContext.Provider value={analytics}>{children}</AnalyticsContext.Provider>;
}

export function useAnalytics(): AnalyticsClient {
  const context = useContext(AnalyticsContext);

  if (!context) {
    throw new Error('useAnalytics deve ser usado dentro de AnalyticsProvider');
  }

  return context;
}
