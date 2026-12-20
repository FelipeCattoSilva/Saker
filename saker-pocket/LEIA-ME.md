# Saker Pocket

Protótipo de acesso móvel ao Saker. Ele mostra os projetos e chats abertos no Saker do seu PC em qualquer celular, pelo navegador, e deixa você acompanhar o trabalho ao vivo, responder perguntas e permissões do agente e mandar mensagens e imagens nos chats mesmo estando fora de casa.

Não precisa instalar aplicativo em loja e não depende de serviços online de terceiros além do túnel temporário. O Saker Pocket roda junto com o app Saker no PC e usa um túnel HTTPS temporário do Cloudflare para o celular alcançar o computador pela internet.

## Como usar

### Pelo próprio Saker (recomendado)

1. Abra o Saker no PC com os projetos e chats que você quer acompanhar.
2. Na barra lateral, clique em **Mobile** (**Saker Mobile**). A janela já inicia o compartilhamento e mostra o QR code e o link de acesso.
3. Escaneie o QR code com a câmera do celular ou copie o link. Na primeira vez o Saker baixa o `cloudflared` (cerca de 56 MB) na pasta de dados do Saker e leva alguns segundos até o QR code aparecer.
4. No celular, use a opção de adicionar à tela inicial para abrir como um app.
5. Pode fechar a janela do Saker Mobile: o compartilhamento continua enquanto o Saker estiver aberto. Para encerrar, abra **Mobile** de novo e clique em **Parar**. O botão **Gerar novo código** invalida o QR e o link antigos.

Na janela integrada, os dados do Saker Mobile ficam na pasta do perfil do Saker (`saker-mobile`), separados do modo `.bat`.

### Pelo atalho `.bat` (alternativa standalone)

1. Deixe o app Saker aberto no PC.
2. Dê dois cliques em `Abrir Saker no Celular.bat`, na raiz do repositório Saker.
3. O painel abre no navegador do PC com um QR code e o link de acesso. Na primeira vez, o Saker Pocket baixa o `cloudflared` para `saker-pocket/bin/` e leva alguns segundos para o link do celular aparecer.
4. Escaneie o QR code com a câmera do celular ou abra o link no navegador do celular.
5. No celular, use a opção de adicionar à tela inicial para abrir como um app.
6. Deixe a janela preta do Saker Pocket aberta enquanto estiver usando o celular. Para encerrar, pressione `Ctrl+C` nela.

O link atual do modo `.bat` também fica salvo em `saker-pocket/ACESSO-ATUAL.txt`. O endereço do túnel muda a cada vez que o compartilhamento é iniciado, então use sempre o QR code ou link mais recente.

## O que dá para fazer no celular

- Ver todos os projetos do Saker com os chats abertos em cada um, ordenados por atividade.
- Acompanhar o estado de cada chat: trabalhando, concluído, aguardando ou ocioso.
- Abrir um chat na aba **Conversa** para ver a conversa completa no estilo do desktop do Saker: mensagens do usuário e do assistente, blocos de **Pensamento** recolhíveis, cada chamada de ferramenta com o comando de entrada e a saída (shell, leitura, edição, busca etc.), tabelas e blocos de código no markdown, imagens anexadas e subagentes ou tarefas em segundo plano. A linha de informações no topo mostra o agente, o modelo, a quantidade de mensagens carregadas e quando o chat foi atualizado.
- No rodapé da conversa aparece o estado ao vivo (**Trabalhando agora…**, **Aguardando sua resposta** ou **Aguardando no PC**) com o tempo decorrido e um atalho para o terminal. Enquanto o agente trabalha, o último pensamento e a última ferramenta ficam abertos por padrão, e os cartões de ferramenta mostram `ok`, `erro` ou `rodando…`.
- O botão **Carregar mensagens anteriores** busca mais 40 mensagens da transcrição no PC e mantém a posição da leitura; os cartões abertos ou fechados por você continuam assim nas atualizações seguintes.
- Se o agente não tiver transcrição disponível (um terminal comum, por exemplo), a aba Conversa continua mostrando o histórico de pedidos, a última resposta e a atividade ao vivo do terminal.
- Abrir a aba **Terminal ao vivo** para espelhar a tela real do terminal do Saker, com controle de tamanho da fonte (A− e A+).
- **Responder perguntas e permissões do agente pelo celular.** Quando o agente pede permissão para usar uma ferramenta ou faz uma pergunta, um cartão aparece acima do campo de mensagem, na aba Conversa e na aba Terminal, com as mesmas opções que o Saker mostra no PC. Toque em uma opção para responder, escreva uma resposta livre quando o cartão oferecer o campo de texto ou cancele a pergunta pelo X. Também funciona com perguntas de múltipla escolha e com várias perguntas em sequência. Enquanto existe uma pergunta pendente, o campo de mensagem normal fica bloqueado para não atrapalhar o seletor do agente. Na lista de projetos o chat aparece com o aviso `Responder: ...`.
- **Anexar imagens.** Use o botão de imagem ao lado do campo de mensagem para escolher uma ou até quatro fotos da galeria ou da câmera. O celular redimensiona e comprime fotos grandes antes de enviar. A imagem é salva em uma pasta temporária do PC e inserida no chat do agente como anexo; escreva uma legenda e toque em enviar, ou toque em enviar só com a imagem anexada. As miniaturas ficam visíveis acima do campo de mensagem até o envio. Cada miniatura tem um **X** para remover a imagem antes do envio; se houver várias, as outras continuam anexadas.
- **Colar foto sem abrir a galeria.** Copie uma imagem em outro aplicativo do celular e toque no botão de prancheta (**Colar imagem**) ao lado do botão de imagem. O Saker Pocket lê a foto da área de transferência e anexa direto ao chat, sem abrir a galeria. Também funciona colando com `Ctrl+V` no navegador do PC ou segurando no campo de mensagem e escolhendo Colar no celular, quando o sistema entregar a imagem ao navegador. Na primeira vez o navegador pode pedir permissão para ler a área de transferência.
- **Ditar mensagem por voz.** Toque no botão de microfone ao lado do botão de enviar. Na primeira vez o navegador pede permissão para usar o microfone. Fale em português: o texto vai aparecendo no campo de mensagem enquanto você fala, com o aviso **Ouvindo… fale agora**. Toque de novo no microfone para parar, revise o texto e toque em enviar. O áudio é transcrito pelo próprio navegador do celular e o que chega ao chat é o texto; não fica um arquivo de áudio anexado. Se você já tiver texto no campo, o ditado continua depois dele.
- Escrever uma mensagem no campo de texto e enviar direto para o chat real no PC. O texto é colado no terminal e o Enter é pressionado.
- **Apagar uma mensagem já enviada.** Na aba **Conversa**, cada mensagem sua tem um botão **Apagar** abaixo do balão. Ao confirmar, a mensagem e a imagem daquela mensagem somem da conversa no Saker Pocket e não voltam ao recarregar nem ao carregar mensagens antigas. Isso apaga só da visualização do celular: o Saker não tem como remover uma mensagem já enviada do histórico do agente, então ela continua no terminal, na transcrição do agente e no PC. Para desistir de uma imagem antes de enviar, use o **X** na miniatura.
- Interromper o turno atual de um chat com o botão de parar, que envia Ctrl+C depois de pedir confirmação.
- Tudo atualiza sozinho a cada segundo, sem precisar recarregar a página.

## Opções

O atalho `.bat` aceita as mesmas opções do comando direto:

```powershell
node saker-pocket/iniciar.mjs
```

- `--porta 8787` muda a porta local do Saker Pocket.
- `--lan` libera o acesso também na mesma rede Wi-Fi e mostra o link `http://IP-DO-PC:8787`. Sem ele, o servidor local escuta só em `127.0.0.1`.
- `--sem-tunel` não abre o túnel HTTPS do Cloudflare.
- `--novo-token` gera um código de acesso novo e invalida os links antigos.
- `--cloudflared <caminho>` usa um executável do cloudflared que você já tenha.
- `--abrir-painel` abre o painel no navegador do PC. O `.bat` já usa essa opção.
- `--ajuda` mostra a lista de opções.

## Segurança e privacidade

- O link contém um código de acesso aleatório de 256 bits. Quem tiver o link consegue ler e mandar mensagens nos seus chats, então trate o QR code e o link como senha e não compartilhe.
- O QR code e o link só aparecem no painel local e no terminal do PC depois que o Saker Pocket inicia. O painel local exige o mesmo código de acesso.
- Para trocar o código e derrubar links antigos, rode com `--novo-token`.
- Por padrão o servidor local escuta somente em `127.0.0.1`; o `cloudflared` faz a ponte HTTPS de dentro da mesma máquina. Com `--lan`, o servidor também aceita conexões da rede local.
- O túnel usado é o Quick Tunnel do Cloudflare, sem conta e sem custo, indicado para protótipo. O tráfego passa pela borda do Cloudflare em HTTPS. Para uso contínuo, prefira uma VPN privada entre o PC e o celular (como Tailscale ou WireGuard) ou um túnel próprio.
- O túnel temporário pode cair ou mudar de endereço. O Saker Pocket tenta reconectar sozinho, e o painel mostra o estado atualizado.

## Limitações conhecidas do protótipo

- O app Saker precisa estar aberto e conectado no PC. Se ele fechar, o celular mostra o último estado e tenta reconectar.
- A funcionalidade cobre os chats de terminal e sessões de agente abertos no Saker, incluindo OpenCode, Codex e terminais comuns. Chats nativos estruturados (`agent-session`) ainda não aparecem na lista.
- A aba Conversa usa a transcrição nativa do Saker quando o agente e a sessão oferecem uma (OpenCode, Codex, Claude e outros agentes com transcrição reconhecida). São carregadas as 40 mensagens mais recentes e o botão **Carregar mensagens anteriores** busca mais páginas de 40, até 300 mensagens por visualização. Para manter o celular leve, textos muito longos e saídas de ferramentas são limitados no celular (por exemplo, cerca de 1.500 caracteres por saída de ferramenta e 2.000 no comando); o conteúdo completo continua disponível na aba Terminal ao vivo e no PC. Se a transcrição não estiver disponível, a aba mostra o histórico de pedidos, a última resposta e a atividade do terminal.
- O cartão de pergunta ou permissão depende do que o Saker publica no estado do agente. Funciona com os agentes que usam os envelopes e seletores reconhecidos pelo Saker, como OpenCode, Codex e Claude. Se um agente mostrar um seletor sem esse envelope, o Saker Pocket continua indicando `Aguardando no PC` e dá para responder pelo terminal ao vivo ou no próprio PC.
- As imagens anexadas aceitam JPG, PNG, WebP, GIF e BMP. Fotos HEIC do iPhone dependem do navegador converter ao escolher o arquivo; se a conversão não acontecer, exporte ou escolha uma foto em JPG ou PNG.
- Colar imagem depende de o navegador e o sistema operacional do celular exporem fotos na área de transferência. Em alguns aparelhos o botão de colar pede permissão ou não entrega imagens copiadas de outros apps; nesse caso use o botão de imagem da galeria.
- O ditado por voz depende do suporte do navegador do celular ao reconhecimento de fala (Web Speech API), disponível no Chrome do Android e em versões recentes do Safari no iPhone; no Firefox pode não existir. Nesse caso o Saker Pocket avisa para usar o microfone do teclado do celular. O reconhecimento usa o serviço do navegador e precisa de internet; a precisão varia com ruído, sotaque e idioma do aparelho. O chat recebe o texto transcrito, não uma mensagem de áudio.
- A imagem anexada entra no compositor do agente no PC. Se houver uma pergunta ou permissão pendente, responda o cartão primeiro; o botão de anexar fica desabilitado enquanto o cartão está aberto.
- **Apagar mensagem enviada só vale para o Saker Pocket.** O botão **Apagar** esconde a mensagem (inclusive prints) da conversa no celular e guarda essa escolha no PC, mas não apaga do histórico do agente nem do terminal no PC. Se a mensagem já foi enviada, o agente já a recebeu. Remover uma imagem ainda não enviada pelo **X** limpa o compositor do agente no PC, inclusive algum texto que esteja digitado nele naquele momento, e recoloca as outras imagens anexadas na ordem.
- O botão de parar envia interrupção ao chat em primeiro plano daquele terminal. Se o agente estiver esperando uma permissão ou pergunta, use o cartão de resposta ou cancele a pergunta.
- Não há notificações push nem histórico de mensagens enviadas pelo Saker Pocket fora do próprio chat.
- O protótipo foi feito e validado no Windows com Node.js 24. O servidor é Node puro e deve rodar em macOS e Linux, mas no macOS o download automático do cloudflared não é feito (instale o binário e passe `--cloudflared`).

## Como funciona

- `iniciar.mjs`: sobe o servidor HTTP local, inicia o túnel quando disponível, imprime o QR code no terminal, abre o painel e escreve `ACESSO-ATUAL.txt`.
- `lib/runtime-client.mjs`: encontra o runtime do Saker aberto no PC pelo arquivo de metadados do perfil e conversa com ele pelo canal local (named pipe no Windows, socket Unix em macOS/Linux). Não precisa de rede nem de login.
- `lib/projects-snapshot.mjs`: monta a lista de projetos e chats a partir dos worktrees, abas de sessão, terminais e estado dos agentes; inclui a pergunta ou permissão pendente e a identidade de transcrição de cada sessão.
- `lib/transcript-view.mjs`: projeta as páginas de `nativeChat.readSession` do Saker em blocos leves para o celular (texto, pensamento, chamada e saída de ferramenta, imagem, subagente e tarefa em segundo plano), resumindo entradas e saídas longas.
- `lib/pending-prompt.mjs`: interpreta os envelopes de permissão e os seletores de pergunta do agente, valida as escolhas e gera as teclas ou a mensagem de resposta na mesma ordem usada pelo Saker no PC.
- `lib/image-attachment.mjs`: detecta o formato da imagem, sanitiza o nome do arquivo e monta o texto de colagem do anexo conforme o agente.
- `lib/chat-actions.mjs`: envia mensagens, submete anexos, interrompe o turno, responde perguntas e permissões com passos cronometrados e envia imagens em blocos para o runtime do Saker. Também controla os anexos pendentes de cada chat para remover uma imagem antes do envio, limpando o compositor do agente e recolocando as imagens restantes, e limpa essa lista quando a mensagem é enviada.
- `lib/state.mjs`: mantém o cache do estado, das telas do terminal e das páginas de transcrição; encontra sessões, indexa a identidade de transcrição, controla perguntas já respondidas para evitar respostas duplicadas e filtra as mensagens apagadas do Saker Pocket com `hideTranscriptMessage`. O endpoint `GET /api/chats/:handle/transcript` serve as páginas de conversa com `limit` e `beforeOffset`; `POST /api/chats/:handle/transcript/hide` apaga uma mensagem da visualização do celular.
- `lib/hidden-transcript-store.mjs`: guarda por chat, em `dados/transcricoes-ocultas.json`, os IDs das mensagens apagadas do Saker Pocket, para que continuem ocultas ao recarregar a página e ao carregar mensagens antigas.
- `lib/tunnel.mjs`: baixa o `cloudflared` na primeira execução, abre o Quick Tunnel para a porta local e tenta reconectar se o processo cair.
- `lib/web-server.mjs` e `public/`: servem o app móvel instalável (PWA) e o painel local. A API exige o código de acesso no cabeçalho `Authorization`, limita o tamanho das mensagens e não expõe rotas de arquivos do PC. As rotas `POST /api/chats/:handle/attachments` e `POST /api/chats/:handle/transcript/hide` cuidam da remoção de anexos pendentes e de mensagens apagadas do celular. O cabeçalho `Permissions-Policy` libera o microfone apenas para a própria página (`microphone=(self)`), usada pelo ditado por voz em `public/app.js` (`startDictation`, `stopDictation`, `toggleDictation`).
- `dados/`, `bin/` e `ACESSO-ATUAL.txt` são gerados localmente e ficam fora do Git. No app desktop, o Saker Mobile importa estes mesmos módulos e sobrescreve `SAKER_POCKET_DATA_DIR`, `SAKER_POCKET_BIN_DIR` e `SAKER_POCKET_ACCESS_FILE` para usar a pasta do perfil do Saker; o código é empacotado como recurso extra `saker-pocket` do instalador.

## Solução de problemas

- **O painel diz que o Saker está sem conexão:** confirme que o app Saker está aberto e com projetos carregados. O Saker Pocket tenta reconectar sozinho, e o botão Tentar de novo força uma nova leitura.
- **O QR code não aparece no painel:** aguarde o túnel ficar ativo ou veja a mensagem de erro exibida. Sem internet para o Cloudflare, use `--lan` na mesma rede Wi-Fi.
- **O link do celular parou de funcionar:** o túnel pode ter sido reiniciado e gerado outro endereço. Abra o painel no PC e escaneie o QR code novo.
- **O celular abriu a página mas não conecta:** verifique se o código de acesso do link é o atual. Se você usou `--novo-token`, links antigos param de funcionar.
- **Mensagem recusada:** o chat pode ter sido fechado ou o agente pode estar aguardando uma permissão no PC. Confira o estado no terminal ao vivo.
- **Com `--lan` o celular não abre o link Wi-Fi:** confirme que o celular está na mesma rede do PC e permita o Node.js na rede privada se o firewall do Windows perguntar. Fora de casa use o túnel HTTPS normal, que não precisa dessa liberação.
- **O cartão de pergunta não apareceu:** o agente pode estar usando um seletor que o Saker não publica no estado. Abra a aba Terminal ao vivo para ver o que está na tela ou responda no PC. Se a pergunta já foi respondida, o cartão some sozinho na próxima atualização.
- **A imagem não anexou:** confira se o arquivo é JPG, PNG, WebP, GIF ou BMP e tente uma imagem menor. Se o cartão de pergunta estiver aberto, responda primeiro; o botão de anexar volta a ficar disponível depois.
- **Colar imagem não encontrou a foto ou pediu permissão:** copie a imagem de novo no aplicativo de origem e toque em Colar imagem; se o navegador pedir permissão de área de transferência, permita. Se o aparelho não expuser fotos da área de transferência para o navegador, use o botão de imagem e escolha a foto na galeria.
