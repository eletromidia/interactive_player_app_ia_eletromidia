# IA Eletromidia

> Documento para agentes de IA que forem trabalhar neste app. Leia antes de alterar código.

## Visão do app

Assistente por voz (OpenAI Realtime via WebRTC), sem texto, iniciado por toque; bloqueia navegação durante a conversa.

## Stack e comandos

| Item | Valor |
|---|---|
| Dev | `vite --host 0.0.0.0 --port 1435` |
| Test | `vitest run` |
| Build | `tsc --noEmit && vite build` |
| Porta de dev | 1435 |

## Telas, dimensões e reservas

| Cenário | Área interativa | Layout completo (exemplo local) |
|---|---|---|
| Player interativo | **800x860** | 800x1422 (`auto_layout.json`) |
| Totem interativo | **1080x1920** (Vertical Full HD) | 1080x1920 |

Regras:

- O app roda em **iframe**; `100vh`/`100%` é a área interativa. **Nunca** hardcode 800x860 ou 1080x1920.
- O container aplica `transform: scale()` no layout; o app deve ser responsivo em `%`/`vw`/`vh`.
- Diferenças de layout para telas maiores devem ser **gated**:
  - regra base: `window.innerHeight > 860` (ou `@media (min-height: 861px)`);
  - onde a largura também importa: `@media (min-width: 901px) and (min-height: 861px)`.
- Acima do gate: layout de totem. Abaixo/igual: layout do player (main).

## MUB de rua (janela secundária do player)

Fora do container: o app roda na janela secundária do player (`window.parent === window`), **sem touch**. Comportamento (ver `screenEnvironment.ts`):

- entra direto no chat ao abrir (sem convite inicial);
- **10s** sem atividade de conversa → encerra a sessão e fecha a janela (`window.electron.closeSecondaryWindow`);
- enquanto a conversa está ativa, renova o guardrail do player com `secondary-window:reset-idle` a cada 10s.

`?screen=container|mub-rua` sobrescreve a detecção automática (testes/diagnóstico).

Chaves de `localStorage` publicadas pelo container:

| Chave | Efeito |
|---|---|
| `player.sidebarWidthPx` | largura da sidebar lateral (reserva `padding-right`) |
| `player.sidebarBottomReservePx` | altura reservada quando a sidebar vai para o rodapé (totem) |
| `player.servicebarConfig` | `alturaBarraFlat` da barra de serviço (reserva inferior) |
| `player.sidebarPosition` | `right` ou `bottom` |

Reserva inferior correta = `alturaBarraFlat + sidebarBottomReservePx`. O `sidebarBottomReservePx` só vale no totem.

## Analytics — como implementar

Pacote privado: `@eletromidia/player-interativo-analytics` (Git: `analytics-player-interativo`).

### 1. Instanciar no `main` (browser)

```js
import { Analytics } from '@eletromidia/player-interativo-analytics/browser'
import { getAnalyticsCollectorUrl, playerAnalyticsAppId } from './config.mjs'

const analytics = new Analytics({
  source: 'app',
  appId: playerAnalyticsAppId,
  collectorUrl: getAnalyticsCollectorUrl(), // http://127.0.0.1:3333
})
```

### 2. Expor por contexto

`AnalyticsProvider` (local do app) recebe a instância e `useAnalytics()` a consome:

```jsx
<AnalyticsProvider analytics={analytics}>
  <App />
</AnalyticsProvider>
```

```js
const analytics = useAnalytics()
analytics.send('page_view', { page: '<slug>' })
```

### 3. Regras

- O **collector é o dono da sessão**: gera `sessionId`, carimba `domain`, fecha por timeout e grava `session_start`/`session_end`.
- O cliente é leve: envia por `sendBeacon` para `POST http://127.0.0.1:3333/collect`.
- Persistência local: `logs/analytics/analytics_YYYYMMDD_HHh.jsonl` (rotação por hora).
- **Nunca** trocar analytics por `postMessage` ou WebSocket.
- `page_view` no mount é o evento mínimo obrigatório de todo app.
- `PLAYER_IFRAME_USER_ACTIVITY` (via `installPlayerActivityReporter()`) **não é analytics**: serve para o container resetar a inatividade.

### 4. Analytics de consumo da IA (PoC)

Arquivo **separado** dos outros apps: o player configura
`perAppFilePrefixes: { ia: 'ia' }` no `AnalyticsCollector`, então os eventos com
`appId: 'ia'` (inclusive `session_start`/`session_end`) vão para
`logs/analytics/ia_YYYYMMDD_HHh.jsonl`.

A API `gpt-live-1` não manda `response.*` nem tokens: os turnos chegam por
`session.input_transcript.*` / `session.output_transcript.*` e o consumo por
`session.usage.updated` (`usage.seconds` = segundos de áudio cobrados).

Eventos emitidos por `liveService` (sem áudio e sem transcrição):

| Evento | Conteúdo |
|---|---|
| `ia_api_request` | `phase: session_create`, `startedAt`, `durationMs`, `status`, `ok`, modelo/voz/delegação |
| `ia_session_started` | `openaiSessionId`, `model`, `expiresAt` |
| `ia_speech` | `startedAt`, `endedAt`, `durationMs`, `audioStartMs`, `audioEndMs` — turnos agrupados pela timeline do áudio (`start_ms`/`end_ms`, pausa > 2,5s separa) |
| `ia_response_metrics` | `startedAt`, `queueMs` (último delta do morador → 1º delta da IA), `totalMs`, `audioStartMs`/`audioEndMs`, `usageSeconds`, `usageSecondsDelta`, `bytesSent`/`bytesReceived` da resposta |
| `ia_usage_updated` | `seconds` (áudio cobrado acumulado) e `usageRatio` do contexto |
| `ia_network_summary` | por sessão no `stop`: `durationMs`, bytes, `kbps`, pacotes, perda, jitter, RTT, `candidateType`, codec, `turns`, `responses`, `usageSeconds`, `openaiSessionId` |

Diagnóstico: abrir o app com `?debugEvents=1` imprime cada evento recebido no console.

## Diagnóstico de microfone e saída

- `network` sempre inclui: `mic_rms_avg`, `mic_peak`, `speaker_rms_avg`, `speaker_peak`,
  `output_volume`, `output_muted` e `input` (label, deviceId, sampleRate, channelCount,
  echoCancellation, noiseSuppression, autoGainControl, muted, enabled, readyState).
- `user_speech` inclui `mic_rms_avg` / `mic_peak`; `time_speak_response` inclui
  `speaker_rms_avg` / `speaker_peak`.
- `?debugMic=1` (ou `localStorage['ia.debugMic']='1'`): overlay com barras de mic/som,
  logs `[ia:mic]`/`[ia:audio]` no console e evento `mic_level` a cada 1s.

Amostragem de rede: `getStats()` a cada 2s; o resumo usa a última amostra (pode
ficar até 2s atrás do stop).


### 4. Checklist para um app novo

1. Dependência `@eletromidia/player-interativo-analytics` no `package.json`.
2. `Analytics` criado no `main` com `source: 'app'` e `collectorUrl` do `config`.
3. `AnalyticsProvider` em volta da árvore.
4. `page_view` no primeiro render.
5. Eventos de domínio com nomes em `snake_case` e payload plano e curto.
6. `installPlayerActivityReporter()` no `main` para o reset de inatividade.
7. Testes com um mock de `analytics.send` (não fazer chamada real ao collector).

### Eventos deste app

- `appId` do collector: `ia`
- Eventos enviados: `ia_chat_started`, `ia_conversation_reset`, `ia_conversation_stopped`, `ia_transcription_received`, `ia_voice_error`, `ia_voice_started`, `page_view`

## postMessage (quando aplicável)

- `PLAYER_IFRAME_USER_ACTIVITY`: atividade do usuário dentro do iframe (reset de inatividade do container). Implementado por `playerActivityReporter`.
- `PLAYER_APP_HOLD { active }`: app segura a navegação (ex.: conversa por voz em andamento).
- `PLAYER_APP_FINISHED`: app avisa que terminou a própria sequência; o container rotaciona ou volta ao default.
- `PLAYER_APP_ACTION { action }`: container → app (ex.: `search`).
- `PLAYER_APP_DATA`: container → app com dados do informativo.

Toda mensagem nova deve ser aditiva e retrocompatível; o container ignora o que não conhece.

## Particularidades

- Chama a OpenAI **direto do browser** (`POST https://api.openai.com/v1/live/sessions`) usando `VITE_OPENAI_API_KEY`; a chave fica no bundle (PoC). **Nunca** versionar `.env`.
- `PLAYER_APP_HOLD { active: true }` ao iniciar e `{ active: false }` ao encerrar/20s sem interação.
- Reset por inatividade de 20s limpa o chat e libera o retorno ao app default.
- Eventos: `ia_voice_started`, `ia_chat_started`, `ia_transcription_received`, `ia_conversation_stopped`, `ia_conversation_reset`, `ia_voice_error`.
- O app depende de microfone: o player precisa liberar `api.openai.com` na allowlist e permissões de mídia.

## Agentes e skills recomendados

- `frontend-web-engineer` — implementação de UI/estado.
- `frontend-qa-automation` — testes de interação, acessibilidade e regressão.
- `tdd-engineer` — contrato de teste antes da implementação.
- `code-reviewer` — revisão semântica antes do commit.

Skills: `implement-frontend-web-tdd`, `implement-frontend-tdd`, `pre-commit-code-review`, `verify-completion-evidence`, `update-governance-log`.
