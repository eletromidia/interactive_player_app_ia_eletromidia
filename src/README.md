# Código do app IA Eletromidia

## Responsabilidade

Chat por voz dentro do iframe do Player. O app captura o comando de voz, envia ao proxy, exibe e fala a resposta. O proxy cuida do provedor de modelo/transcrição e da chave.

## Contratos

- `config/ai.ts`: prompt de sistema, URLs do proxy e da voz, modelo, limite de mensagem, modo mock e tempo máximo de gravação.
- `guardrails.ts`: validação local da transcrição e da resposta (assunto, ofensas, prompt injection).
- `voiceCapture.ts`: `getUserMedia` + `MediaRecorder`; `stop()` devolve o `Blob` e `cancel()` descarta.
- `speech.ts`: toca `audioUrl` do proxy quando existir; senão fala com `speechSynthesis` em pt-BR.
- `services/aiService.ts`: `POST` no endpoint de voz (transcrição) e no chat (resposta), com fallback de demonstração.
- `playerActivityReporter.ts`: sinal de atividade para o idle do Container.
- `context/AnalyticsContext.tsx`: collector de analytics do Player.

## Fluxo

`App.tsx` começa no convite central. Ao tocar, mostra o microfone. O toque abre o microfone e inicia a gravação; o segundo toque envia (ou o limite de 15s encerra sozinho). A transcrição passa por `evaluateUserMessage`; se liberada, `requestAiReply` busca a resposta e `evaluateAssistantMessage` valida antes de exibir e falar. A conversa é local ao app; não há histórico persistido.

## Testes

```bash
npm test
npm run build
```

Cobrem guardrails, contrato de voz e de chat do proxy, captura de áudio, e o fluxo de início/escuta/resposta/bloqueio/microfone indisponível/nova conversa.
