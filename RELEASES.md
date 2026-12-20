# Saker 0.1.1

Atualização do Saker IDE para Windows x64 com Saker Mobile integrado e atualização automática pelo GitHub Releases.

## Nesta versão

- **Saker Mobile integrado ao Saker**: novo botão **Mobile** na barra lateral que abre uma janela com QR code, link para copiar, estado do Saker e do túnel, iniciar/parar e gerar novo código. Não é mais necessário usar o `.bat` para conectar o celular; o atalho continua disponível como alternativa.
- **Saker Pocket no celular**: converse com os agentes, acompanhe a conversa completa no estilo do desktop (pensamentos, comandos e saídas de ferramentas, tabelas, blocos de código e subagentes), veja o estado ao vivo e carregue mensagens antigas.
- **Anexos e voz no celular**: envie fotos da galeria ou da câmera, cole imagens da área de transferência, escreva uma legenda ou envie só a imagem, remova anexos antes do envio e dite mensagens por voz usando o microfone do celular.
- **Perguntas e permissões**: responda aos cartões de permissão e pergunta do agente direto pelo celular, incluindo múltipla escolha e várias perguntas em sequência.
- **Apagar mensagem no celular**: remova da conversa do Saker Pocket uma mensagem já enviada (inclusive prints), com a escolha guardada no PC. A mensagem continua no histórico do agente/terminal, como o próprio app avisa.
- **Atualização automática**: o Saker instalado consulta as releases públicas do GitHub (`FelipeCattoSilva/Saker`), baixa o instalador com progresso, confere o SHA-256 e permite aplicar com **Ajustes → Sobre o Saker → Reiniciar e instalar**, que executa o instalador em modo silencioso e reabre o Saker. A consulta também tem fallback para o feed Atom quando a API do GitHub limita requisições.
- O instalador agora inclui os recursos do Saker Mobile (`saker-pocket`) e o app usa uma pasta de dados própria para o compartilhamento integrado.

## Instalação

Baixe `saker-windows-setup.exe` nos assets da release e execute no Windows x64.

- Tamanho: **210.168.190 bytes** (aproximadamente 200 MiB).
- SHA-256: `63411b0bb76610ab54008ed21efa0e4d750f6d2fbbf3acfec221047210c17261`.
- O arquivo `.sha256` também acompanha a release.

## Validação

Build gerada em 20/12/2026. A checagem de tipos passou nos projetos node, web, cli e mobile; a build completa do `electron-vite`, as verificações do CLI, pacote web/mobile, recursos empacotados e o instalador NSIS foram concluídos. Testes ocultos com Electron em perfil isolado confirmaram o botão **Mobile**, o diálogo **Saker Mobile** com servidor e QuickTunnel reais, QR code, copiar link, parar e o status do atualizador via IPC.

## Observações

- O instalador não tem assinatura digital do Saker.
- A instalação automática só funciona no Saker instalado; no modo de desenvolvimento o app permite verificar e baixar, mas recusa substituir a build local.
- Para uma nova versão ser encontrada pelo atualizador, publique uma release pública, estável e com tag semântica maior (por exemplo `v0.1.2`), anexando `saker-windows-setup.exe` e `saker-windows-setup.exe.sha256`.
- O ditado por voz do celular usa o reconhecimento do navegador e envia o texto transcrito, não um arquivo de áudio.
- A memória do Brain depende das instruções/integrações ativadas; não há garantia de captura automática de toda conversa em qualquer CLI.

A licença MIT e os avisos de autoria do projeto original foram preservados.

# Saker 0.1.0

Primeira distribuição privada do Saker IDE para Windows de 64 bits.

## Nesta versão

- Interface com identidade visual do Saker e organização de projetos.
- Terminais para trabalhar com agentes de IA.
- Saker Brain com notas persistentes, grafo de arquivos e referências.
- Exportação/importação compacta do Brain entre computadores.
- Gerenciamento de provedores compatíveis e visualização do saldo de uso.
- Ditado por voz para o terminal/campo ativo, após configurar o microfone e um modelo compatível.
- Código-fonte organizado e atalhos para desenvolvimento e build local.

## Instalação

Baixe `saker-windows-setup.exe` nos assets da release e execute no Windows x64.

- Tamanho: **195.034.148 bytes** (aproximadamente 186 MiB).
- SHA-256: `dd44983bd7233e0624db6db9b9e2306a8cf19f44b9014fe98329b84b22f61514`.
- O arquivo `.sha256` também acompanha a release.

## Validação

Build gerada em 17/11/2026. Checagens de tipos, compilação, verificações do CLI, pacote web/mobile, ConPTY, daemon e plugins concluídas. A verificação do conteúdo compactado do instalador passou. A instalação em outro Windows ainda exige teste manual.

## Observações

- O instalador não tem assinatura digital do Saker.
- O repositório e esta release são privados; o download pelo GitHub exige acesso ao repositório.
- A build local não inclui o template opcional de implantação de servidor remoto via SSH (`orcad-template`).
- As novas versões são instaladas manualmente; o atualizador automático não está configurado para este repositório privado.
- A memória do Brain depende das instruções/integrações ativadas; não há garantia de captura automática de toda conversa em qualquer CLI.

A licença MIT e os avisos de autoria do projeto original foram preservados.
