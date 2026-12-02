import React from 'react';
import ReactDOM from 'react-dom/client';
import { Analytics } from '@eletromidia/player-interativo-analytics/browser';

import App from './App';
import { AnalyticsProvider } from './context/AnalyticsContext';
import { PlayerContextProvider } from './context/PlayerContext';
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
      <PlayerContextProvider>
        <App />
      </PlayerContextProvider>
    </AnalyticsProvider>
  </React.StrictMode>
);
