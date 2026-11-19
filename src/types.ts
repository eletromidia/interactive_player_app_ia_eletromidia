export interface AnalyticsClient {
  send: (event: string, props?: Record<string, unknown>) => void;
}
