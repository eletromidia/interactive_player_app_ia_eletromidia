# Guia de Integracao: Analytics Eletromidia

Guia generico para integrar o pacote `@eletromidia/player-interativo-analytics` em apps do Player Interativo.

## Visao Geral

Cada app roda isolado no iframe e envia eventos diretamente para o collector local do Player, normalmente em `http://127.0.0.1:3333`. O collector, que roda no Container Service, e responsavel por abrir/renovar/fechar sessoes, carimbar `sessionId` e `domain`, e persistir os eventos em JSONL.

O app nao deve criar sessao, controlar timeout nem enviar heartbeat local de analytics. O `postMessage({ type: "PLAYER_IFRAME_USER_ACTIVITY" }, "*")` pode continuar existindo, mas apenas para resetar o retorno automatico do Container App.

## Arquitetura

```text
App no iframe
  -> new Analytics({ source: 'app', appId, collectorUrl })
  -> analytics.send('event_name', props)
  -> POST /collect via navigator.sendBeacon
  -> Collector local do Player
  -> logs/analytics/*.jsonl
```

## Instalacao

Use a URL do repositorio Git, sem `.npmrc` e sem token local:

```json
{
  "dependencies": {
    "@eletromidia/player-interativo-analytics": "github:eletromidia/analytics-player-interativo#main"
  }
}
```

Depois execute:

```bash
npm install
```

## Configuracao

Crie um modulo de configuracao local para permitir override por ambiente:

```ts
const defaultCollectorUrl = 'http://127.0.0.1:3333';

export function getAnalyticsCollectorUrl(): string {
  return import.meta.env.VITE_ANALYTICS_COLLECTOR_URL || defaultCollectorUrl;
}
```

## Bootstrap Do App

Instancie o client uma unica vez no bootstrap do app:

```tsx
import { Analytics } from '@eletromidia/player-interativo-analytics/browser';
import { AnalyticsProvider } from './context/AnalyticsContext';
import { getAnalyticsCollectorUrl } from './config';

const analytics = new Analytics({
  source: 'app',
  appId: 'meu-app',
  collectorUrl: getAnalyticsCollectorUrl(),
});

createRoot(document.getElementById('root')!).render(
  <AnalyticsProvider analytics={analytics}>
    <App />
  </AnalyticsProvider>
);
```

O `appId` deve ser o mesmo identificador usado pelo app no manifesto do Player.

## Contexto React

Use uma interface minima para desacoplar componentes do pacote:

```ts
export interface AnalyticsClient {
  send: (event: string, props?: Record<string, unknown>) => void;
}
```

Distribua o client por Context API:

```tsx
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
```

## Eventos Recomendados

Eventos devem usar `snake_case`, props pequenas e nenhum dado sensivel.

| Evento | Source | Quando usar | Props sugeridas |
| --- | --- | --- | --- |
| `page_view` | `app` | App/tela principal carregou | `{ page, title }` |
| `element_click` | `app` | Clique ou toque relevante | `{ target, label }` |
| `content_view` | `app` | Conteudo exibido sem interacao direta | `{ contentType, itemId }` |
| `data_loaded` | `app` | Dados funcionais carregados | `{ contentType, itemCount }` |
| `<custom>` | `app` | Evento especifico do dominio do app | Props do dominio |

Eventos do Container App, como `app_open` e `idle_return`, devem continuar sendo emitidos pelo container, nao pelos apps.

## Cuidados

- Nao use analytics para resetar idle do Container App.
- Nao envie heartbeat periodico a partir do app.
- Nao envie payloads grandes ou listas completas; envie contadores, ids e estados resumidos.
- Em desenvolvimento, `React.StrictMode` pode executar effects mais de uma vez. Proteja eventos de montagem com `useRef` quando o evento precisa ser unico.
- Se o pacote ja exporta `@eletromidia/player-interativo-analytics/browser`, nao crie alias no Vite sem necessidade.

## Payload

O app envia o minimo:

```json
{
  "ts": "2026-06-17T12:00:00.000Z",
  "source": "app",
  "appId": "meu-app",
  "event": "page_view",
  "props": {
    "page": "home",
    "title": "Home"
  }
}
```

O collector persiste o evento enriquecido:

```json
{
  "ts": "2026-06-17T12:00:00.000Z",
  "sessionId": "0b3f4a2c-...",
  "domain": "maquina.predio.eletromidia",
  "source": "app",
  "appId": "meu-app",
  "event": "page_view",
  "props": {
    "page": "home",
    "title": "Home"
  }
}
```

## Testes

Mocke apenas a interface minima:

```ts
const mockAnalytics: AnalyticsClient = { send: vi.fn() };

render(
  <AnalyticsProvider analytics={mockAnalytics}>
    <App />
  </AnalyticsProvider>
);

expect(mockAnalytics.send).toHaveBeenCalledWith('page_view', {
  page: 'meu-app',
  title: 'Meu App',
});
```

## Eventos Do App Traffic

Este app usa `appId: 'traffic'` e emite:

| Evento | Quando | Props |
| --- | --- | --- |
| `page_view` | Montagem da tela de transito | `{ page: 'traffic', title: 'Transito' }` |
| `traffic_data_loaded` | Dados de transito carregados da API local ou fallback normalizado | `{ contentType, averageLevel, regionCount, hasRodizio }` |
| `traffic_region_view` | Regiao de transito exibida no strip principal | `{ regionId, label, level, jamLengthKm }` |
| `traffic_region_selected` | Usuario seleciona uma regiao no strip principal | `{ regionId, label, level, jamLengthKm }` |
| `traffic_ranking_region_selected` | Usuario seleciona uma regiao no ranking de lentidao | `{ regionId, label, level, jamLengthKm }` |
| `traffic_rodizio_view` | Dados de rodizio exibidos na tela | `{ hasToday, hasTomorrow, todaySuspended, tomorrowSuspended }` |
| `traffic_rodizio_selected` | Usuario seleciona bloco de rodizio de hoje/amanha | `{ dayType, weekday, plateEnding, suspended }` |
| `traffic_panel_view` | Painel do carrossel interno fica visivel | `{ panel, trigger }` |
| `traffic_panel_swipe` | Usuario troca o painel interno por gesto horizontal | `{ fromPanel, toPanel }` |
| `traffic_map_dragged` | Usuario move o mapa Google | `{ provider, latitude, longitude, zoom }` |
| `traffic_map_zoomed` | Usuario altera zoom do mapa Google | `{ provider, latitude, longitude, zoom }` |

O app tambem emite `PLAYER_IFRAME_USER_ACTIVITY` via `postMessage`, mas isso nao e evento de analytics. Esse sinal existe apenas para o Container App reiniciar a contagem de retorno automatico.

