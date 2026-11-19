import React from 'react';
import ReactDOM from 'react-dom/client';
import { Analytics } from '@eletromidia/player-interativo-analytics/browser';

import App from './App';
import { AnalyticsProvider } from './context/AnalyticsContext';
import { getAnalyticsCollectorUrl } from './config/analytics';
import { installPlayerActivityReporter } from './playerActivityReporter';
import './styles.css';

installPlayerActivityReporter();

const analytics = new Analytics({
  source: 'app',
  appId: 'ia',
  collectorUrl: getAnalyticsCollectorUrl(),
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AnalyticsProvider analytics={analytics}>
      <App />
    </AnalyticsProvider>
  </React.StrictMode>
);
