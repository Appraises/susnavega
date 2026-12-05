# Hospedagem do FLUXSUS (Render ou Railway)

A aplicação roda como servidor Node comum (`npm start`) com PostgreSQL. O banco é preparado na
inicialização: tabelas criadas com `IF NOT EXISTS` e contas de demonstração cadastradas uma única vez.

Variáveis usadas na hospedagem:

| Variável | Valor | Por quê |
|---|---|---|
| `DATABASE_URL` | conexão do PostgreSQL da plataforma | banco da aplicação |
| `ENDERECO` | `0.0.0.0` | a plataforma precisa alcançar o processo |
| `PORT` | definida pela plataforma | usada quando `PORTA` não existe |
| `CONFIAR_PROXY` | `true` | o HTTPS termina no proxy; sem isso, a checagem de origem recusa o login |
| `COOKIE_SEGURO` | `true` | cookie de sessão só em HTTPS |

## Render (recomendado: já existe `render.yaml`)

1. Em https://dashboard.render.com, escolha **New > Blueprint** e conecte o repositório `Appraises/susnavega`.
2. Confirme a criação de `fluxsus-banco` (PostgreSQL) e `fluxsus` (serviço web), ambos no plano gratuito.
3. Ao final do deploy, abra a URL `https://fluxsus-....onrender.com`.

Limites do plano gratuito: o serviço web dorme após 15 minutos sem acesso (o primeiro acesso leva cerca
de 1 minuto) e o PostgreSQL gratuito expira 30 dias após a criação. Para a apresentação, abra a URL
alguns minutos antes.

## Railway

Em produção: https://fluxsus-production.up.railway.app (publica a `main` a cada merge).

1. Em https://railway.com, crie um projeto com **Deploy from GitHub repo** e escolha `Appraises/susnavega`.
   O Railway lê o `render.yaml` e cria sozinho os serviços `fluxsus-banco` (PostgreSQL) e `fluxsus` (aplicação),
   com as variáveis do arquivo.
2. Corrija duas variáveis no serviço `fluxsus`, em **Variables**, antes do primeiro acesso:

   | Variável | Valor no Railway | Por quê |
   |---|---|---|
   | `ENDERECO` | `::` | o healthcheck do Railway chega por IPv6; `0.0.0.0` só aceita IPv4 e o deploy falha com "connection refused" |
   | `DATABASE_URL` | `postgresql://${{fluxsus-banco.POSTGRES_USER}}:${{fluxsus-banco.POSTGRES_PASSWORD}}@${{fluxsus-banco.RAILWAY_PRIVATE_DOMAIN}}:5432/${{fluxsus-banco.POSTGRES_DB}}` | a importação do `render.yaml` deixa a `DATABASE_URL` do banco apontando para ela mesma, e a referência chega vazia |

   `CONFIAR_PROXY=true` e `COOKIE_SEGURO=true` já vêm do `render.yaml`.
3. Clique em **Deploy** no aviso de mudanças pendentes. Use **Deploy**, não **Redeploy**: o Redeploy repete a
   configuração do deploy anterior e não pega as variáveis novas.
4. O domínio público aparece no serviço `fluxsus`; se não aparecer, gere em **Settings > Networking**.

Sinais de cada problema nos logs do deploy (aba **Deploy**):

- `Falha ao iniciar: Configure DATABASE_URL`: a `DATABASE_URL` está vazia; confira o passo 2 e clique no olho da
  variável, que deve mostrar um endereço `postgresql://...`.
- `healthcheck failed ... connection refused`: o `ENDERECO` não é `::`.
- Login devolve 403: falta `CONFIAR_PROXY=true`.

Se o projeto for criado sem o `render.yaml` (banco adicionado por **Database > PostgreSQL**), cadastre
`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `ENDERECO=::`, `CONFIAR_PROXY=true` e `COOKIE_SEGURO=true`.

O Railway oferece crédito de avaliação; depois, cobra pelo uso.

## Contas de demonstração

As mesmas do ambiente local (senha `123456`), todas com dados sintéticos. A URL pública deixa essas
contas acessíveis a qualquer pessoa com o link; não cadastre dados reais.
