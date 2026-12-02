# Caderno

Aplicativo de finanças pessoais em português, com cadastro individual. Cada conta tem seus próprios lançamentos, saldo, gráficos e consultas. O frontend original é servido pelo Express. O backend Node.js grava contas, sessões e lançamentos no MySQL.

## Atualizar uma instalação existente

Ao iniciar, o Caderno cria as tabelas ausentes e atualiza a coluna de conta dos lançamentos antigos, preservando seus valores. O usuário MySQL precisa das permissões CREATE e ALTER para essa atualização. Para antecipar a migração, execute `npm run db:init` com as mesmas variáveis de conexão.

Se você usa o phpMyAdmin, importe `db/schema.sql` no banco existente e execute `ALTER TABLE entries MODIFY account VARCHAR(64) NOT NULL;` na aba SQL. Em seguida, publique o código da branch `main`.

## Publicar na Hostinger Cloud Professional

### 1. Criar o banco de dados

1. No hPanel, abra **Sites → Gerenciar → Bancos de dados → Gerenciamento**. Crie um banco MySQL e um usuário exclusivos para o Caderno. Escolha uma senha forte e guarde o nome completo do banco e do usuário, incluindo o prefixo atribuído pelo hPanel.
2. Abra o **phpMyAdmin** do banco recém-criado. Selecione o banco na coluna esquerda e escolha **Importar**. Dentro do ZIP, extraia somente o arquivo `db/schema.sql` para selecioná-lo no importador. Confirme a execução e confira se foram criadas as tabelas `users`, `sessions`, `password_resets`, `entries`, `accounts` e `rate_limits`. O script pode ser reaplicado para criar tabelas ausentes.
3. Use `127.0.0.1` e a porta `3306` para o banco no mesmo plano. Se o painel indicar outros dados de conexão, use os valores fornecidos para o seu banco.

[Conectar MySQL a um aplicativo Node.js na Hostinger](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/)

### 2. Enviar o ZIP como aplicativo Node.js

1. Em **Sites → Criar site**, escolha **Aplicativo Web / Node.js**. Selecione o domínio ou subdomínio dedicado ao Caderno. Em **Enviar arquivos**, selecione `caderno.zip` inteiro. O `package.json` está na raiz do ZIP.
2. Revise as configurações detectadas. Se solicitado, escolha **Express**, **Node.js 22.x ou 24.x**, gerenciador **npm**, diretório raiz `./` e arquivo de entrada `server.js`. Se houver campos para os comandos, use `npm run build` e `npm start`. O frontend é estático e fica em `public/`. A hospedagem fornece a porta de execução.
3. Em **Variáveis de ambiente**, adicione as chaves abaixo. Você também pode usar `.env.example` como modelo para preencher um arquivo local e importá-lo nas configurações do hPanel. Mantenha o arquivo preenchido apenas em local privado.

| Variável | Valor |
| --- | --- |
| `NODE_ENV` | `production` |
| `APP_ORIGIN` | Origem HTTPS do domínio que os usuários vão abrir, por exemplo `https://financas.example.com`, sem caminho |
| `DB_HOST`, `DB_PORT` | `127.0.0.1`, `3306` para o banco local ao plano |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Nome completo do banco, usuário e senha criados no hPanel |
| `SMTP_HOST`, `SMTP_PORT` | Servidor e porta do seu e-mail transacional. A porta 587 usa STARTTLS e a 465 usa TLS direto |
| `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | Login, senha e endereço remetente autorizado pelo provedor SMTP |
| `OPENAI_API_KEY` | Opcional. Habilita o modelo para interpretar perguntas |
| `OPENAI_MODEL` | Opcional. O padrão é `gpt-4.1-mini` |

4. Clique em **Implantar**. Confira o log e abra o domínio com HTTPS. Configure o redirecionamento HTTP → HTTPS e use apenas o domínio indicado em `APP_ORIGIN`. Se trocar o domínio ou as variáveis, reimplante o app.
5. Crie uma conta de teste, entre, salve um lançamento e confirme que ele reaparece após sair e entrar. Teste **Esqueci minha senha** em uma caixa de e-mail que você controla. Verifique se o link chega, abre no domínio correto e permite entrar com a nova senha.

[Publicar aplicativos Node.js na Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) · [Configurar variáveis de ambiente](https://www.hostinger.com/support/how-to-add-environment-variables-during-node-js-application-deployment/)

## Rodar localmente

1. Instale Node.js 22 ou 24 e crie um banco MySQL vazio com usuário próprio.
2. Copie `.env.example` para `.env` e preencha as credenciais do banco. Use `NODE_ENV=development` e `APP_ORIGIN=http://localhost:3000`. Para testar somente os outros fluxos, deixe a configuração SMTP em branco.
3. Rode:

   ```sh
   npm ci
   npm run db:init
   npm run build
   npm start
   ```

4. Abra `http://localhost:3000`. Em um MySQL de teste com `caching_sha2_password` que exija a chave RSA, defina `DB_RSA_PUBLIC_KEY_FILE` com o caminho da chave pública confiável desse servidor. O padrão do driver evita recuperar automaticamente uma chave de um servidor não autenticado.

## Conta, dados e chat

- Senhas recebem hash scrypt com salt individual. A sessão usa um token aleatório de sete dias, com hash no banco e cookie `HttpOnly`, `SameSite=Lax` e `Secure` em produção. Sair revoga a sessão atual. Redefinir a senha revoga todas as sessões da conta.
- A recuperação exige SMTP em produção. O link vale 30 minutos, funciona uma vez e transporta o token no fragmento da URL. Limites de tentativa ficam no MySQL. O app usa o IP da conexão por padrão. Caso o proxy local sobrescreva com segurança o cabeçalho `X-Forwarded-For`, `TRUST_PROXY=loopback` permite limitar pelo IP informado pelo proxy local. Se o proxy não fornecer IP confiável, as tentativas podem compartilhar um limite.
- Os lançamentos têm chave composta por conta e identificador, além de uma chave estrangeira para a conta. As rotas financeiras autorizam a sessão no servidor e incluem o dono derivado da sessão nas consultas, edições e exclusões. O chat usa a mesma consulta isolada.
- Com uma chave OpenAI, o texto da pergunta é enviado para interpretação. O aplicativo mantém os lançamentos e o cálculo dos valores no servidor. Oriente os usuários a omitir informações pessoais do texto. Sem chave ou quando o provedor falha, as perguntas compatíveis são interpretadas localmente. A indicação de modo aparece no chat.
- O recurso de voz usa o reconhecimento do navegador em português. Use HTTPS em produção, conceda permissão ao microfone e revise o lançamento sugerido antes de salvar. A disponibilidade e o processamento da fala dependem do navegador.
- A versão anterior armazenava lançamentos no navegador. Eles continuam no armazenamento da versão anterior e contas novas começam vazias. Registre novamente os lançamentos que desejar levar para a conta online.

## Testar

Crie um banco de teste dedicado com nome terminado em `_test`. Exporte `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` e `DB_NAME` para o shell apontando para esse banco. Rode `npm run db:init` com essas variáveis e então `npm test`. O teste usa MySQL real e substitui o envio SMTP e a chamada ao modelo por respostas de teste. Ele cria duas contas temporárias, testa persistência após reiniciar, cookies, invalidação da sessão, recuperação, rotas autenticadas e tenta consultar, alterar e excluir dados da outra conta com o identificador correto.

A confirmação do e-mail de recuperação e do domínio HTTPS no ambiente final faz parte do teste de implantação no hPanel.
