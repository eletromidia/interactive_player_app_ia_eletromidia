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
│   ├── services/aiService.ts      # transcrição + chat no proxy e fallback mock
│   ├── playerLayout.ts            # padding da sidebar/rodapé do Player
│   ├── playerActivityReporter.ts  # PLAYER_IFRAME_USER_ACTIVITY
│   └── context/AnalyticsContext.tsx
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
