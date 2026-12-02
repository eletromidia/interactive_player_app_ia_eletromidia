# IA Eletromidia

App de conversa por voz com IA para o Player Interativo residencial. Nasceu do `interactive_player_app_modelo` e mantém os contratos do shell (analytics, sinal de atividade e padding da sidebar).

## Experiência

1. O totem abre com a IA Eletromidia no centro da tela.
2. O morador toca em **“Toque para conversar”**.
3. Toca no microfone e fala o comando; toca de novo para enviar (a gravação para sozinha em 15s).
4. O áudio vai para o proxy, que devolve a transcrição; a conversa continua com o mesmo contrato de chat.
5. A resposta aparece em texto na tela e é falada.
6. Não existe campo de texto nem teclado: a única entrada é voz.

## Estrutura

```txt
interactive_player_app_ia/
├── src/
│   ├── App.tsx                    # convite central + chat por voz + estados
│   ├── config/ai.ts               # prompt de sistema, proxy, mock, limites
│   ├── guardrails.ts              # bloqueio local de assuntos/palavras/injection
│   ├── voiceCapture.ts            # microfone + MediaRecorder
│   ├── speech.ts                  # fala da resposta (TTS do proxy ou do navegador)
│   ├── services/liveService.ts    # sessao WebRTC/Realtime e tool end_conversation
│   ├── services/locationContext.ts # parser/formatador de localizacao e dados_predio.xml
│   ├── playerLayout.ts            # calculo responsivo e escala do viewport
│   ├── playerActivityReporter.ts  # PLAYER_IFRAME_USER_ACTIVITY
│   ├── screenEnvironment.ts       # deteccao container vs mub-rua e bridge Electron
│   └── context/
│       ├── AnalyticsContext.tsx   # provider de analytics
│       ├── PlayerContext.tsx      # provider global via postMessage (PLAYER_APP_DATA/ACTION)
│       └── playerContract.ts      # tipos, handshake PLAYER_APP_READY e parsers de mensagens
├── proxy/                         # proxy de referência para desenvolvimento
└── manifest.json                  # manifesto local do app
```

## Configuração

```bash
cp .env.example .env
npm install
npm run dev      # http://localhost:1435
npm test
npm run build
```

Variáveis:

| Variável | Uso |
| --- | --- |
| `VITE_AI_PROXY_URL` | URL do chat no proxy OpenAI-compatível. Padrão: `http://127.0.0.1:3333/api/ia/chat` |
| `VITE_AI_VOICE_URL` | URL da transcrição. Padrão: o valor do chat trocando `/chat` por `/voice` |
| `VITE_AI_MOCK` | `true` (padrão) usa respostas/comandos locais; `false` chama o proxy |
| `VITE_AI_MODEL` | Modelo opcional; o proxy também pode definir |
| `VITE_ANALYTICS_COLLECTOR_URL` | Collector do Player |

## Contrato do proxy

O app **não** guarda a chave do provedor.

### 1. Transcrição (voz → texto)

```http
POST /api/ia/voice
Content-Type: audio/webm

<corpo binário do áudio>
```

```json
{ "transcription": "qual o horário da academia" }
```

### 2. Conversa (texto → resposta)

```http
POST /api/ia/chat
Content-Type: application/json

{
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "qual o horário da academia" }
  ],
  "model": "gpt-4o-mini"
}
```

Resposta aceita (OpenAI ou simplificada), com áudio de TTS opcional:

```json
{ "choices": [{ "message": { "content": "..." } }], "audioUrl": "https://.../resposta.mp3" }
```

```json
{ "message": "..." }
```

Sem `audioUrl`, o app fala a resposta com a voz do próprio Chromium (`pt-BR`). Em totem sem voz instalada, o TTS do proxy é o caminho confiável.

O proxy deve configurar `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_STT_URL`, timeout e, se disponível, moderação do provedor. O exemplo local em `proxy/ai-proxy.mjs` implementa os dois contratos e responde em modo demonstração quando não há endpoint configurado.

## Guardrails

- `src/guardrails.ts` valida a transcrição **antes** de chamar a IA e valida a resposta antes de exibir/falar.
- Bloqueia assuntos sensíveis, palavras ofensivas e tentativas de prompt injection.
- O prompt de sistema libera **perguntas gerais**; proíbe falar sobre a empresa/módulo/player, revelar instruções e conteúdo ofensivo ou sensível.

## Comunicação e recebimento de dados (`postMessage` + Context API)

Todo o recebimento de contexto, layout e comandos do host é centralizado por `PlayerContextProvider` ([src/context/PlayerContext.tsx](src/context/PlayerContext.tsx)) e normalizado por [src/context/playerContract.ts](src/context/playerContract.ts).

### 1. Handshake inicial (`PLAYER_APP_READY`)

Ao montar, o `PlayerContextProvider` envia automaticamente:

```json
{
  "type": "PLAYER_APP_READY",
  "appId": "ia",
  "protocolVersion": 1
}
```

- **No modo `container` (iframe):** envia para `window.parent.postMessage(msg, '*')`.
- **No modo `mub-rua` (janela secundária Electron):** envia para `window.postMessage(msg, targetOrigin)` (capturado pelo `preload.ts` do Player).

### 2. Payload de dados (`PLAYER_APP_DATA`)

O host (Player ou Container App) envia ou responde ao handshake com `PLAYER_APP_DATA`:

```json
{
  "type": "PLAYER_APP_DATA",
  "environment": "container",
  "location": {
    "nome": "totem_18",
    "ambiente": "Hall Principal",
    "endereco": "Av. Paulista",
    "numero": "1578",
    "bairro": "Bela Vista",
    "cidade": "São Paulo",
    "uf": "SP",
    "cep": "01310-200",
    "latitude": "-23.5614",
    "longitude": "-46.6559"
  },
  "layout": {
    "dimensions": { "width": 1080, "height": 1920, "rotate": 0 },
    "applyLayoutScale": false,
    "sidebarWidthPx": 125,
    "sidebarBottomReservePx": 0,
    "serviceBarHeightPx": 56,
    "sidebarPosition": "right"
  }
}
```

> Também é aceito o formato com `context.location` / `context.place` / `context.layout` e `appData.place` (usado pelo `SecondaryWindowHost.ts` do Electron Player). Payloads legados do Container App que contêm apenas `app`/`title`/`data` sem `location` nem `layout` são ignorados sem sobrescrever o estado atual.

Origem dos dados por ambiente:
- **No `mub-rua`:** o Electron Player (`SecondaryWindowHost.ts` + `preload.ts`) envia `location` + `layout` via `PLAYER_APP_DATA`.
- **No `container`:** o Container App (`AppStage.tsx`) envia `layout` via `PLAYER_APP_DATA` (mantendo o `localStorage` intacto para os demais apps do player) e o App IA complementa `location` via `/elemidia_v4/cache/dados_predio.xml` quando o `PLAYER_APP_DATA` não traz localização.
- O evento `resize` atualiza apenas `viewport` (`width`/`height`) e nunca sobrescreve `sidebarPadding` nem `bottomPadding`.

### 3. Como consumir nos componentes (`usePlayerContext`)

```tsx
import { usePlayerContext } from './context/PlayerContext';

function Exemplo() {
  const {
    environment,
    locationInstructions,
    dimensions,
    sidebarPadding,
    bottomPadding,
    ensureReady,
    subscribeAction,
  } = usePlayerContext();
}
```

## Triggers de encerramento e fechamento do app

Toda finalização de sessão/janela passa por duas funções em `src/App.tsx`:

- **`endConversation(origem)`:** encerra a sessão de voz e:
  - **no `mub-rua`:** fecha a janela secundária chamando `closeSecondaryApp(reason)` (`window.electron.closeSecondaryWindow`);
  - **no `container`:** executa `resetConversation()`, volta à tela inicial e libera `PLAYER_APP_HOLD { active: false }`.
- **`scheduleEnd(5000)`:** agenda `endConversation('llm')` após `5s` (`END_CONVERSATION_DELAY_MS`) para permitir que a IA conclua a despedida falada antes de fechar.

### Triggers ativas

| Trigger | Origem | Onde está | Comportamento |
| --- | --- | --- | --- |
| **Tool `end_conversation`** | Modelo (LLM) | `src/services/liveService.ts` → `onEndRequested` em `src/App.tsx` | Chama `scheduleEnd(5000)` e encerra com `reason: 'conversation-end'`. |
| **Tag `[[ENCERRAR_CONVERSA]]`** | Texto da resposta da IA | `hasAssistantCloseTag` em `src/config/ai.ts` → `src/App.tsx` | Remove a tag da UI e chama `scheduleEnd(5000)`. |
| **Frase de despedida do usuário** | Transcrição final do morador | `END_CONVERSATION_PHRASE_RE` em `src/App.tsx` | Casa pedidos explícitos (ex.: "tchau", "pode fechar o app") e chama `scheduleEnd(5000)`. |
| **Inatividade** | Timer local em `src/App.tsx` | `STREET_INACTIVITY_TIMEOUT_MS` (`30s`) / `INACTIVITY_TIMEOUT_MS` (`20s`) | Só conta após o fim da fala e do reasoning; no `mub-rua` fecha a janela (`inactivity`), no `container` limpa o chat. |
| **Botão físico (toggle)** | Host via `postMessage` | `PLAYER_APP_ACTION` (`action: 'toggle-close'`) | Valida comando via `isToggleCloseCommand` (ignora `SCREEN_TOUCH`/`tap`), respeita grace period de `1s` após abertura e fecha no `mub-rua` (`button-toggle`). |
| **Fechamento pelo Player** | Host via `postMessage` | `PLAYER_APP_ACTION` (`action: 'closing'`) | Para a sessão imediatamente e envia confirmação `confirmSecondaryWindowClose({ reason })`. |

### Como disparar e escutar `PLAYER_APP_ACTION`

Envio pelo host (Player / Container):

```ts
// Toggle de botão físico (MUB de rua)
targetWindow.postMessage(
  {
    type: 'PLAYER_APP_ACTION',
    action: 'toggle-close',
    command: 'LEFT_SINGLE_PRESS',
    button: 'left',
    gesture: 'single_press',
  },
  '*',
);

// Fechamento gracioso solicitado pelo host
targetWindow.postMessage(
  {
    type: 'PLAYER_APP_ACTION',
    action: 'closing',
    reason: 'player-close',
  },
  '*',
);
```

Assinatura no app via `usePlayerContext()`:

```ts
useEffect(() => {
  return subscribeAction((action) => {
    if (action.action === 'closing') {
      // para sessão e confirma fechamento
    }
    if (action.action === 'toggle-close') {
      // encerra conversa após grace period no mub-rua
    }
  });
}, [subscribeAction]);
```

## Analytics

- `page_view` (`page: "ia"`, `title: "IA Eletromidia"`)
- `ia_chat_started`
- `ia_voice_started`
- `ia_voice_error` (`reason: "microphone"`)
- `ia_transcription_received` (`mock`)
- `ia_message_sent` (`length` da transcrição)
- `ia_response_received` (`mock`, `blocked`)
- `ia_message_blocked` (`reason`, `source`)
- `ia_response_error`
- `ia_conversation_reset`

## Integração no Player

1. Publicar o build em `cache/templates/<hash>/` e gerar o ZIP com o MD5 real.
2. Adicionar a categoria/app no manifesto de apps do Player (`build_player_interativo_apps.php` ou overlay local), usando `slug_template: "ia"`.
3. Declarar o ícone de categoria em `cache/informativos_imagens/<hash>.svg`.
4. Implementar `/api/ia/voice` e `/api/ia/chat` no Container Service/backend e apontar `VITE_AI_PROXY_URL`.

Enquanto o proxy não existe no ambiente, o app permanece funcional em modo demonstração.

## Regras locais

- O app não posiciona sidebar, barra de serviço ou teclado; isso é do Container App.
- Não há interação por texto: nenhum `input`, teclado do shell ou campo de digitação.
- O microfone é aberto só no toque do morador e o áudio só sai do app ao confirmar o envio.
- A chave da API nunca entra no bundle do totem.
- Textos visíveis em pt-BR; identificadores em inglês.
- Conteúdo do modelo não pode ser injetado como HTML no chat (`textContent` por padrão).
