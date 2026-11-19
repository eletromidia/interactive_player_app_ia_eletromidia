const defaultCollectorUrl = 'http://127.0.0.1:3333';

export function getAnalyticsCollectorUrl(): string {
  return import.meta.env.VITE_ANALYTICS_COLLECTOR_URL || defaultCollectorUrl;
}
