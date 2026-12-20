# Publicar uma atualização do Saker

Repositório privado: https://github.com/FelipeCattoSilva/Saker

## 1. Editar e testar

Trabalhe na pasta `Desktop\Saker`. Abra `Iniciar Saker Dev.bat`, teste suas alterações e feche a instância de desenvolvimento antes de gerar a versão de distribuição.

## 2. Gerar o instalador

Atualize a versão em `package.json` quando for lançar uma nova versão (por exemplo, de `0.1.0` para `0.1.1`). Mantenha as versões relacionadas e lockfiles consistentes se alterar dependências.

Execute `Gerar Instalador Saker.bat`. O resultado será `dist/saker-windows-setup.exe`. Instale e teste a versão em um Windows de teste antes de compartilhar.

Gere um checksum atualizado no PowerShell:

```powershell
$installerHash = (Get-FileHash -LiteralPath .\dist\saker-windows-setup.exe -Algorithm SHA256).Hash.ToLowerInvariant()
"$installerHash  saker-windows-setup.exe" | Set-Content -LiteralPath .\dist\saker-windows-setup.exe.sha256 -Encoding ascii
```

Não reutilize o checksum de uma build anterior.

## 3. Enviar o código

Confira os arquivos antes de adicioná-los. No exemplo, troque `README.md` pelos arquivos que você revisou. Credenciais, `.env`, perfis e backups do Brain ficam fora do commit.

```powershell
git status
git diff
git add -- README.md
git commit -m "Preparar versão 0.1.1"
git push origin main
```

Siga também os checks do projeto em `AGENTS.md`. O instalador e as dependências ficam fora do Git, conforme `.gitignore`.

## 4. Criar a release

1. Abra https://github.com/FelipeCattoSilva/Saker/releases/new.
2. Crie uma tag nova, por exemplo `v0.1.1`, apontando para o commit correto da branch `main`.
3. Escreva as mudanças da versão.
4. Anexe `dist/saker-windows-setup.exe` e o checksum `.sha256` atualizado.
5. Publique a release. Ela precisa ficar pública, não como rascunho e não marcada como pré-release, para o atualizador automático encontrá-la.

Se já distribuiu o instalador, crie uma nova versão com uma nova tag.

## Atualização automática pelo GitHub

O Saker instalado consulta as releases públicas de `FelipeCattoSilva/Saker` cerca de 12 segundos depois de abrir e a cada 6 horas. O fluxo também pode ser disparado manualmente em **Ajustes → Sobre o Saker → Verificar atualizações**. A consulta usa a API do GitHub e, se ela recusar por limite de requisições, cai automaticamente para o feed Atom público das releases.

- A tag precisa ser uma versão semântica maior que a versão atual, por exemplo `v0.1.1` para quem está na `0.1.0`, e a release não pode estar marcada como pré-release.
- A release precisa ter os anexos `saker-windows-setup.exe` e `saker-windows-setup.exe.sha256`. Sem o `.sha256`, o Saker recusa instalar o arquivo.
- Quando encontra uma versão nova em uma verificação automática, o Saker baixa o instalador em segundo plano, confere o SHA-256 e guarda o arquivo na pasta de dados do usuário em `saker-updates/<versão>/`.
- Em **Ajustes → Sobre o Saker**, o botão **Reiniciar e instalar** fecha o Saker, executa o instalador em modo silencioso (`--updated /S`), verifica o código de saída e abre o Saker de novo.
- O botão **Verificar atualizações** faz a checagem manual e mostra **Baixar atualização** antes de baixar. Se o repositório voltar a ser privado, defina `SAKER_GITHUB_TOKEN` no ambiente do app para autenticar as consultas e downloads; hoje o repositório é público e não precisa de token.
- No modo de desenvolvimento (`Iniciar Saker Dev.bat`), a checagem e o download podem ser testados, mas a instalação automática é recusada para não substituir uma build de desenvolvimento. Para testar a instalação de verdade, use o Saker instalado pelo `saker-windows-setup.exe`.

## Compartilhar com amigos

Quem tiver acesso ao repositório pode baixar a release e também consultar o código-fonte. Para compartilhar somente o aplicativo, envie o `.exe` diretamente ou por um canal de distribuição separado.

Os amigos que já estiverem com uma versão instalada recebem as próximas releases publicadas por esse mesmo fluxo de atualização automática, desde que o instalador e o `.sha256` estejam anexados à release.
