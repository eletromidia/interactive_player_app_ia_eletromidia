# Governance Log

## 2026-10-30 - Criação do app IA Eletromidia e integração no Player

- Goal: novo app de conversa por IA para o Player Interativo, iniciado por toque central, com teclado do shell, proxy OpenAI-compatível e guardrails contra assuntos e palavras ofensivas.
- Context read: `interactive_player_app_modelo` (base React/Vite, analytics, atividade e padding), `interactive_player_app_concierge/src/playerKeyboard.ts` (bridge do teclado), `interactive_player_apps_container/container-app/src/hooks/useVirtualKeyboard.ts` e `src/services/virtualKeyboard.ts` (contrato real de `KEYBOARD_SHOW/INPUT/OPENED/CLOSED`).
- Files changed:
  - `src/App.tsx`: convite central "Toque para conversar", chat, composer no topo, histórico local, estados de conexão e reset de conversa.
  - `src/config/ai.ts`: prompt de sistema, recusa segura, URL/modelo do proxy, limite de 500 caracteres e modo demonstração.
  - `src/guardrails.ts`: normalização sem acento, blocklist ofensiva, tópicos proibidos, prompt injection e validação da resposta do modelo.
  - `src/services/aiService.ts`: `POST` no proxy OpenAI-compatível, parse de `choices[0].message.content`/`message` e fallback de demonstração.
  - `src/playerKeyboard.ts`: `KEYBOARD_SHOW`, `KEYBOARD_HIDE`, `KEYBOARD_INPUT`, `KEYBOARD_OPENED`, `KEYBOARD_CLOSED` e `applyKeyboardKey`.
  - `finetune/`: `README.md`, `system-prompt.md`, `dataset.example.jsonl`, `config.example.json`.
  - `proxy/ai-proxy.mjs` e `proxy/README.md`: proxy de referência em Node.
  - `README.md` e `src/README.md`: experiência, contratos, configuração, analytics e integração.
- Tests run:
  - `npm test`: 26/26 testes passando (guardrails, aiService, playerKeyboard, App, analytics, atividade).
  - `npm run build`: compilado com sucesso.
- Deploy local: build publicado em `cache/templates/0037f029c26bb30889c3b396407fd265`; ícone em `cache/informativos_imagens/a11ce0e0a11ce0e0a11ce0e0a11ce0e0.svg`; categoria `ia` (cod. `9900200`) adicionada em `cache/player_interativo_apps.local.xml`.
- Bug encontrado e corrigido na validação ao vivo: o app enviava `maxLength: 500` no `KEYBOARD_SHOW`, mas o shell só aceita `maxLength` entre 1 e 64 e descartava o pedido inteiro — o teclado nunca abria. O pedido passou a não declarar `maxLength` (o shell não usa o campo) e o limite de 500 caracteres ficou só no app; o "Teclado aberto" agora depende do `KEYBOARD_OPENED` do shell.
- Validation: no Container App ao vivo (1080x1920, shell `2165606a16c947ca2dd04dc0b403ab6c`), a categoria `IA` abriu o app, o toque em "Toque para conversar" abriu o teclado do shell, as teclas `o`/`l`/`a` chegaram ao app, o botão de enviar do teclado submeteu a mensagem, o teclado fechou e a resposta de demonstração apareceu; nenhum erro de console.
- Risks: sem o proxy `/api/ia/chat` no backend o app opera em modo demonstração; o fine-tune real ainda não foi treinado; os guardrails locais são blocklist determinística e não cobrem variações semânticas; a área do app no shell tem 1161px de altura em 1920 e o teclado é overlay (só o campo no topo permanece visível durante a digitação).
- Status: Concluído — app publicado, categoria integrada e fluxo validado ao vivo.

## 2026-10-30 - App IA vira voz-only, sai dos destaques e o Concierge sai do player

- Goal: o player é residencial, a IA não divide destaques com o Concierge, o Concierge não entra nesse player e o app passa a receber apenas comandos de voz (sem digitação).
- Context read: `interactive_player_apps_container/container-app/src/services/VoiceInputService.ts` (stub), `elemidia_v4/player/src/main/server/modules/interactive/ContainerService.ts` (`interactive-voice-command` só abre app; `transcription` descartada), `docs/GOVERNANCE_LOG.md` do container (voz centralizada no service).
- Files changed:
  - `src/App.tsx`: removidos composer, input e todo o fluxo de teclado; novo botão de microfone com estados `idle`/`listening`/`processing`, limite de 15s por comando e recusa falada.
  - `src/voiceCapture.ts` (novo): `getUserMedia` + `MediaRecorder`, `stop()` devolve o `Blob`, `cancel()` descarta; erro claro quando o navegador não captura áudio.
  - `src/speech.ts` (novo): toca `audioUrl` do proxy quando existir, senão usa `speechSynthesis` em pt-BR.
  - `src/services/aiService.ts`: novo `transcribeVoiceCommand` (`POST /api/ia/voice` com o áudio binário) e leitura opcional de `audioUrl` na resposta do chat.
  - `src/config/ai.ts`: `resolveAiVoiceUrl()` (deriva `/voice` do proxy), frase de demonstração, limite de gravação e mensagem de microfone indisponível.
  - `src/playerKeyboard.ts` e seu teste: removidos (não há mais teclado).
  - `proxy/ai-proxy.mjs` e `proxy/README.md`: rota `/api/ia/voice` (mock ou STT via `AI_STT_URL`).
  - `README.md`, `src/README.md`, `.env.example`: contratos de voz, TTS e permissões de microfone.
  - `elemidia_v4/cache/player_interativo_apps.local.xml`: app `9900200` com `destaque/busca = 0` e ordem 5; bloco do Concierge (`2230647`) removido.
- Tests run:
  - `npm test`: 29/29 testes passando (inclui transcrição, TTS opcional, captura de áudio e fluxo por voz).
  - `npm run build`: compilado com sucesso (`index-CTcL7BQI.js`).
- Validation: app publicado (`18be2abb...`) validado em 1080x1161 com microfone fake do Chromium: sem `textbox`, gravação aberta no toque, envio no segundo toque, transcrição de demonstração, resposta exibida e falada, nenhum teclado do shell.
- Risks: o contrato de voz ainda não existe no Container Service real — em produção o `/api/ia/voice` precisa de STT (ex.: whisper) e, para fala confiável no totem, TTS no proxy (`audioUrl`), porque o Chromium do kiosk pode não ter voz pt-BR instalada; o microfone precisa de permissão no iframe do shell.
- Status: Concluído no app; integração do proxy de voz no backend pendente.

## 2026-11-03 - Respiro e fonte maior no template da IA

- Goal: mais padding no topo e no rodapé do template e fonte default cerca de 25-30% maior.
- Files changed: `src/styles.css` apenas — `.ia-chat` de `28px 36px 22px` para `48px 36px 44px` (e `gap` 14→16), `.ia-start` de `48px` para `72px`, ajustes equivalentes no breakpoint de 620px, e todas as `font-size` multiplicadas por 1.28 (clamp do título `38-58px` → `49-74px`).
- Tests run: `npm test` 29/29; `npm run build` ok (`index-CYZoyviN.css`).
- Validation: build `2aa7daf4...` em 1080x1161 sem overflow (`scrollHeight` = `clientHeight` = 1161) e sem erro de console; título, bolhas e legenda legíveis com o novo tamanho.
- Risks: textos longos do modelo ocupam mais altura; a área de mensagens já tem rolagem própria.
- Status: Concluído e publicado.

## 2026-11-03 - Container fora da lista de apps e categorias ignoráveis

- Goal: o container aparecia como app no menu e o Concierge voltou junto com o manifesto base novo.
- Context read: `cache/player_interativo_apps.xml` (base sincronizada: container `2228766`/`794176b6…`, concierge `2230647`), `cache/player_interativo_apps.local.xml` (overlay com container `2228800`/`2165606a…`), `util/build_player_interativo_apps.php` (`formatAppsByContainer` usa o primeiro container como shell e transforma o excedente em categoria).
- Files changed:
  - `cache/player_interativo_apps.local.xml`: removida a entrada duplicada do container (`cod 2228800`); o shell passa a ser o do manifesto base.
  - `util/build_player_interativo_apps.php`: novo `getIgnoredPlayerInteractiveAppCategories()` lendo `cache/player_interativo_apps.ignore`; o container é excluído da regra para nunca sair do shell.
  - `cache/player_interativo_apps.ignore` (novo): `concierge`.
- Validation: endpoint retorna o container só como shell (`794176b6…`) e as categorias `announcements`, `contacts`, `weather`, `ia`, `games`, `sports`, `traffic`, `finances`, `horoscope` — sem `container` e sem `concierge`. App IA abre na nova shell `794176b6…` sem erros.
- Risks: o Container Service do Player só relê o manifesto no poll de 5 min; a mudança aparece no menu após esse intervalo.
- Status: Concluído.

## 2026-11-19 - Modo MUB de rua: chat direto e fechamento por inatividade

- Goal: o mesmo app atende telas de elevador (touch, no container) e MUBs de rua (janela secundaria, sem touch): no MUB de rua abrir direto no chat e fechar apos 10s de inatividade.
- Files changed: `src/screenEnvironment.ts` (novo), `src/App.tsx`, `src/App.test.tsx`, `.agents/AGENTS.md`, `.gitignore` (+`.env`, na main).
- Tests run: `npm test` 31/31 — Red->Green: 3 testes novos falharam antes da implementacao; 9 testes do contrato do container preservados.
- Validation: `npm run build` ok (`index-DU99fj-W.js`); build publicado na pasta da hash `0b0e7fc21c0163debc91d5a79d11cba0/` e zip refeito (template responde 200; `resolve_input_command.php` segue selecionando o app); `cache/dados_predio.xml` ganhou `<allowed_url_1>api.openai.com</allowed_url_1>` para o filtro de requests do player.
- Risks: `dados_predio.xml` e regenerado pelo sync do painel (a liberacao precisa ser registrada no gestor); permissao de microfone na janela secundaria depende da sessao do player (nao validada em runtime aqui); a chave OpenAI segue no bundle (design PoC).
- Status: Concluido no app; branch `feat/mub-rua` com push no repositorio remoto.

## 2026-11-19 - Encerramento por comando da IA (tool end_conversation)

- Goal: o morador poder encerrar a conversa por voz ("tchau", "obrigado, era so isso") e a IA passar o comando ao app, que fecha a janela; complementa o fechamento por inatividade (10s) do MUB de rua.
- Context: fechamento durante conversa ativa reportado em teste (13:26-13:27, 52s de sessao; guardrail do player nao fechou — foi o timer de 10s do app).
- Files changed: `src/config/ai.ts` (tool `end_conversation` + regra 4 no prompt), `src/services/liveService.ts` (tool na sessao delegada + deteccao de `response.output_item.done`/`response.function_call_arguments.done`/`response.done`), `src/App.tsx` (`endConversation('inactivity'|'llm')`: MUB de rua fecha janela, container volta ao convite), `src/App.test.tsx`, `src/services/liveService.test.ts`.
- Tests run: `npm test` 34/34 (Red->Green; 3 testes novos).
- Validation: `npm run build` ok (`index-DIaF62i_.js`); publicado na pasta da hash `0b0e7fc21c0163debc91d5a79d11cba0/` + zip refeito (200).
- Risks: nomes de evento da API delegada variam — cobrimos tres formatos; silencio >10s no meio da conversa ainda fecha (constante `STREET_INACTIVITY_TIMEOUT_MS`); o modelo pode nao chamar a tool em despedidas incomuns (prompt cobre casos comuns).
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Localizacao no prompt, encerramento por voz e layout natural

- Goal: IA com contexto de localizacao (dados_predio.xml); encerramento por voz deterministico (alem da tool); app sem distorcao de tamanho no monitor de teste.
- Context: morador pediu para encerrar e a tool nao foi chamada pelo modelo; o script do player (getExternalJavascript) forca body 1080x1920 + scale nao-uniforme, distorcendo o app em janela de tamanho diferente do layout (fix no player).
- Files changed: `src/services/locationContext.ts` (+teste), `src/services/liveService.ts` (opcao `instructions`), `src/config/ai.ts` (regra de encerramento no topo do prompt), `src/App.tsx` (regex de despedida no transcript final + espera da localizacao no autostart), `src/App.test.tsx`.
- Tests run: `npm test` 41/41 (4 testes novos); `npm run build` ok (`index-HBWF3s64.js`), publicado na pasta da hash + zip (200).
- Player (repo elemidia_v4/player, nao commitado): `getExternalJavascript` aplica layout/scale SO com rotacao; sem rotacao o app preenche 100vw/100vh (nova suite 3/3) — corrigia distorcao no monitor horizontal com layout vertical do MUB.
- Risks: regex de despedida pode fechar em "tchau" dito de passagem (aceito: encerramento e o pedido do morador); localizacao falha em silencio (prompt sem contexto, conversa segue); dados_predio do painel em producao define o contexto real.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Encerramento espera a despedida falada (3s)

- Goal: pedir para encerrar nao pode cortar a fala de despedida da IA; ~3s de espera antes de fechar, cancelavel se o morador voltar a falar.
- Files changed: `src/App.tsx` (scheduleEnd/cancelScheduledEnd; paths tool e frase de voz usam o delay), `src/App.test.tsx`.
- Tests run: `npm test` 42/42; `npm run build` ok (`index-D6uf6fK2.js`), publicado na pasta da hash (200).
- Risks: se a IA demorar mais de 3s para terminar a despedida, ainda corta no fim (constante `END_CONVERSATION_DELAY_MS`).
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Inatividade nunca fecha durante espera da IA

- Goal: resposta lenta da IA (delegacao com web_search) ou conexao lenta nao podem ser interrompidas pelo fechamento por inatividade.
- Context: morador pediu uma informacao, a IA demorou e o timer de 10s fechou a conversa antes do resultado.
- Files changed: `src/App.tsx` (estado de espera: `awaitingResponseSinceRef` entre o turno final do morador e o primeiro texto da IA; guarda `phase === 'connecting'`; removido o set otimista de `phase='live'` — 'live' vem de onStatus quando o WebRTC conecta; limite de 60s cobre delegacao morta), `src/App.test.tsx`.
- Tests run: `npm test` 44/44 (2 testes novos: espera de 30s sem resposta e conexao de 12s); `npm run build` ok (`index-D0_l-n2M.js`), publicado na pasta da hash (200).
- Contexto externo: o "app em 1/4 da tela" era o `<redimensionar>` ativo no system.xml (janela 540x960 = 1/4 da tela vertical) — desativado no system.xml local; registro definitivo no painel.
- Risks: resposta que nunca chega deixa a conversa aberta por ate ~70s (60 de guarda + 10 de inatividade) antes de fechar — aceitavel frente a cortar resposta em andamento.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Regex de encerramento so com intencao real

- Goal: perguntas que mencionam fechar/encerrar ("que horas fecha o abrigo?") nao podem fechar o app — fechamento so com intencao real de encerrar.
- Context: fechamento as 15:34:53 durante espera de resposta (log sem guardrail do player = app fechou sozinho); causa mais provavel: regex antiga casava verbo solto "fecha/encerra/finaliza".
- Files changed: `src/App.tsx` (regex exige objeto "a conversa/o chat/o app/o atendimento" ou despedida direta; removidos verbos soltos), `src/config/ai.ts` (regra negativa no prompt contra o mesmo falso positivo), `src/App.test.tsx`.
- Tests run: `npm test` 45/45 (teste novo: "Que horas fecha o abrigo?" nao fecha); `npm run build` ok, publicado na pasta da hash (200).
- Player: `SecondaryWindowHost.close()` agora loga o motivo do fechamento (info, secondary_window) — diagnostico futuro; suite 7/7.
- Risks: o modelo ainda pode chamar end_conversation erroneamente (prompt endurecido, mas sem garantia); regex nao cobre despedidas muito criativas — o 10s de inatividade cobre.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Logs de diagnostico e sem padding lateral no MUB

- Goal: tornar visivel toda decisao de fechamento do app durante interacao; janela do MUB de rua sem reserva de sidebar (padding lateral).
- Files changed: `src/App.tsx` (linhas `[ia]` no console: boot env+viewport, status, turno final, resposta final, encerramento agendado com a PALAVRA casada — nunca a fala completa — cancelamento, decisao de inatividade com idleMs/aguardandoResposta/phase; padding e hudBottomPx zerados fora do container), `src/App.test.tsx`.
- Player: `SecondaryWindowHost.attachAppConsoleLog` engancha o console da janela e grava em `logs/app_console-*.txt` (formatos novo e legado do console-message); suite 8/8 com mock do logsRepository.
- Tests run: `npm test` 47/47 (2 testes novos: padding por ambiente; log das decisoes); `npm run build` ok (`index-CJNPTZFp.js`), publicado na pasta da hash (200).
- Diagnostico do proximo fechamento: `logs/app_console-*.txt` mostra a linha do app e `logs/secondary_window-*.txt` mostra `motivo:` do close.
- Risks: volume de logs baixo (so decisoes); fala do morador nunca e logada (privacidade).
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Inatividade nao corta o audio da resposta

- Goal: o fechamento por inatividade nunca pode cortar a IA no meio da fala — o texto final chega ANTES do fim do audio.
- Context (logs/app_console 16:02): resposta final recebida 16:02:06, fechamento 16:02:17 (10s depois do TEXTO final, com o audio ainda tocando). AguardandoResposta=false — a guarda cobria a espera, faltava cobrir a FALA.
- Files changed: `src/services/liveService.ts` (onAssistantSpeech com histerese: RMS do audio da IA >= 0.01 = falando; ~2s de silencio confirmam o fim), `src/App.tsx` (audio ativo = atividade), `src/App.test.tsx`.
- Tests run: `npm test` 48/48; `npm run build` ok (`index-DAocPBOE.js`), publicado na pasta da hash (200).
- Player (nao commitado): checkWindowSize passou a respeitar `<redimensionar><ativar>` — o monitor forcava 540x960 mesmo com ativar=0 (causa real do "app em 1/4 da tela", vista nos logs window_size 16:00/16:05); suite 3/3.
- Risks: ambiente sem AudioContext (jsdom) nao emite o sinal — comporta como antes (corta no pior caso); microfone ecoando no stream remoto nao afeta (o medidor le o stream da IA, nao o microfone).
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Silencio nao fecha conversa iniciada (regra definitiva)

- Goal: encerrar de vez o fechamento de 10s no meio de uma conversa humana — pausas de >10s para pensar sao normais.
- Context (logs 16:12): 5 trocas seguidas entre 16:11:51 e 16:12:44; ultima resposta terminou 16:12:44 e o app fechou 16:12:53 (idleMs=10191) com o morador apenas pensando.
- Regra nova: 10s de inatividade fecham SO quando o morador nunca falou (abriu e ninguem engajou). Conversa iniciada -> o app nao fecha por silencio; o keepalive para de renovar o guardrail de 60s do player apos 15s sem atividade, e o player recolhe a janela de quem saiu. Pedido explicito de encerrar continua fechando em 3s.
- Files changed: `src/App.tsx` (`hasUserSpokenRef`, keepalive com `KEEPALIVE_ACTIVITY_WINDOW_MS`), `src/App.test.tsx` (50 testes).
- Tests run: `npm test` 50/50; `npm run build` ok, publicado na pasta da hash (200).
- Risks: janela abandonada no meio de conversa fica ate ~60s (guardrail do player) — comportamento intencional.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Regra final de encerramento: 15s de inatividade, 5s para despedida

- Goal: alinhar com a regra do produto — conversa sem limite de tempo, encerra por inatividade real >15s; comando de encerramento do modelo/despedida fecha em 5s.
- Context: a rodada anterior removeu o fechamento por silencio apos a primeira fala (tolerancia no guardrail de 60s do player); a regra correta e 15s de inatividade sempre, com as guardas de atividade (texto, audio da IA, resposta pendente, conexao).
- Files changed: `src/App.tsx` (STREET_INACTIVITY_TIMEOUT_MS 10000 -> 15000; END_CONVERSATION_DELAY_MS 3000 -> 5000; removido hasUserSpokenRef), `src/App.test.tsx` (50 testes).
- Tests run: `npm test` 50/50; `npm run build` ok, publicado na pasta da hash (200).
- Risks: pausa de >15s apos a ultima resposta fecha — e a regra definida; audio em andamento e resposta pendente continuam contando como atividade.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Espera de resposta vai ate o response.done (preambulo nao libera inatividade)

- Goal: quando a IA avisa que vai verificar algo ("vou verificar...") e a verificacao demora, o app NUNCA pode fechar por inatividade.
- Context: a guarda de resposta pendente era liberada no PRIMEIRO texto da IA — um preambulo liberava e o timer de 15s fechava durante a delegacao.
- Files changed: `src/services/liveService.ts` (onResponseDone em response.done), `src/App.tsx` (texto nao libera mais a espera; response.done libera; AWAITING_RESPONSE_MAX_MS 60s -> 120s; keepalive do player tambem renova durante espera/conexao; isWaitingForSystem movido para cima), `src/App.test.tsx`.
- Tests run: `npm test` 51/51 (teste novo: preambulo + 40s de verificacao sem fechar); `npm run build` ok, publicado na pasta da hash (200).
- Risks: se o evento response.done nao vier (API fora do padrao), a espera segura por ate 120s — nunca corta resposta em andamento.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-19 - Fim de resposta tambem em response.completed (API live/delegation)

- Goal: liberar a espera da IA no fim real da resposta; a API live + delegation nao emite response.done.
- Context (logs 17:02-17:03): ultima atividade 17:02:17, fechamento 17:03:49 com aguardandoResposta=true — a guarda segurou 120s porque response.done nunca chegou; o player guardrail nao agiu (keepalive renovando durante a espera).
- Files changed: `src/services/liveService.ts` (response.completed + response.failed/incomplete liberam onResponseDone; eventos nao tratados agora aparecem no log como [ia:evento nao tratado] para diagnosticar nomes reais), `src/services/liveService.test.ts`.
- Tests run: `npm test` 52/52; `npm run build` ok, publicado na pasta da hash (200).
- Risks: se o fim vier com outro nome, o log app_console mostra o nome exato na proxima interacao; a guarda de 120s continua como teto.
- Status: Concluido; branch `feat/mub-rua`.

## 2026-11-23 - Builds dedicados por tela (MUB e interativa) e zips

- Goal: gerar dois pacotes do app IA — um para o MUB de rua e outro para tela interativa (elevador/totem) — sem depender so da deteccao automatica de contexto.
- Files changed: `src/screenEnvironment.ts` (prioridade: `?screen=` > `VITE_SCREEN_ENV` de build > deteccao automatica), `src/screenEnvironment.test.ts` (novo).
- Builds: `VITE_SCREEN_ENV=mub-rua npm run build` e `VITE_SCREEN_ENV=container npm run build`.
- Zips: `Player-interativo/zip/ia-eletromidia-mub.zip` e `ia-eletromidia-tela-interativa.zip` (raiz do zip = dist).
- Tests run: `npm test` 57/57; ambos os builds com `tsc --noEmit` ok.
- Risks: o zip do MUB forca mub-rua (autostart + regras de fechamento) mesmo se rodar em iframe; o da tela interativa forca container (convite + 20s).
- Status: Concluido; branch `feat/mub-rua`.
