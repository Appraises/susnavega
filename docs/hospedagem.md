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

1. Em https://railway.com, crie um projeto com **Deploy from GitHub repo** e escolha `Appraises/susnavega`.
2. No mesmo projeto, adicione **Database > PostgreSQL**.
3. No serviço da aplicação, em **Variables**, cadastre:
   `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `ENDERECO=0.0.0.0`, `CONFIAR_PROXY=true`, `COOKIE_SEGURO=true`.
4. Em **Settings > Networking**, gere um domínio público.

O Railway oferece crédito de avaliação; depois, cobra pelo uso.

## Contas de demonstração

As mesmas do ambiente local (senha `123456`), todas com dados sintéticos. A URL pública deixa essas
contas acessíveis a qualquer pessoa com o link; não cadastre dados reais.
