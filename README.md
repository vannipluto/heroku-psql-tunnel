# heroku-psql-tunnel

Plug-in per la Heroku CLI che apre un tunnel SSH locale verso un database
Heroku Postgres in un **Private Space**, passando dal bastion di Heroku.
Non serve aggiungere il proprio IP alle whitelist del network Heroku, quindi
il database non viene esposto.

Il plug-in non lancia `psql`: apre il tunnel e resta in ascolto su
`localhost`, così ci si può collegare con `psql` o con un qualsiasi client
grafico (DBeaver, pgAdmin, ecc.).

> Versione 2.x: riscrittura per la Heroku CLI attuale (oclif). Sostituisce il
> vecchio plug-in 1.x, che usava il formato legacy e non veniva più caricato.

## Requisiti

- Heroku CLI recente (testato con `heroku/11.15.0`, Node 22 incluso nella CLI)
- Login attivo: `heroku auth:whoami`
- Accesso all'app Heroku che ha il database collegato
- Un client Postgres (`psql` o grafico) per usare il tunnel
- Node.js 18+ solo per sviluppare/installare le dipendenze in locale

## Installazione

Se è installata la vecchia versione, rimuoverla:

```bash
heroku plugins:uninstall heroku-psql-tunnel
```

Installazione dal repository (sostituire l'URL con quello reale):

```bash
heroku plugins:install https://github.com/vannipluto/heroku-psql-tunnel.git
```

Per sviluppo locale:

```bash
git clone https://github.com/vannipluto/heroku-psql-tunnel.git
cd heroku-psql-tunnel
npm install
heroku plugins:link .
```

Verifica:

```bash
heroku plugins
heroku psqlssh --help
```

## Utilizzo

```bash
heroku psqlssh -a NOME_APP [DATABASE] [-p PORTA] [-k] [--print-url]
```

| Parametro | Descrizione |
|---|---|
| `-a, --app` | App Heroku (obbligatorio) |
| `DATABASE` | Nome dell'attachment / prefisso della config var, es. `DATABASE` o `HEROKU_POSTGRESQL_BRONZE`. Il suffisso `_URL` è opzionale. Default: `DATABASE` |
| `-p, --localPort` | Porta locale del tunnel. Default: `50000` |
| `-k, --keepAlive` | Non chiude il tunnel quando un client si disconnette |
| `--print-url` | Stampa anche la password nell'URL di connessione |

Esempio:

```bash
heroku psqlssh -a mia-app HEROKU_POSTGRESQL_BRONZE -p 50001 -k
```

Il comando stampa un URL del tipo `postgres://utente@localhost:50001/nomedb` e
resta in ascolto. In un **altro terminale**:

```bash
psql "host=localhost port=50001 dbname=NOMEDB user=UTENTE sslmode=require"
```

La password si può passare con la variabile `PGPASSWORD` (su PowerShell:
`$env:PGPASSWORD = "..."`). Per chiudere il tunnel premere `Ctrl+C`.

## Come funziona

1. Legge le config vars dell'app tramite la Platform API (token della CLI,
   oppure `HEROKU_API_KEY` se impostata) e ricava host, porta e credenziali
   del database da `<NOME>_URL`.
2. Recupera host e chiave del bastion:
   - DB **Shield**: dalle config vars `<NOME>_BASTIONS` e `<NOME>_BASTION_KEY`;
   - DB **Private non-Shield**: dalla Data API di Heroku
     (`GET /client/v11/databases/:id/bastion`, host `postgres-api.heroku.com`,
     sovrascrivibile con `HEROKU_DATA_HOST`).
3. Apre una connessione SSH verso il bastion (utente `bastion`) e inoltra una
   porta locale verso host e porta del database.

La chiave del bastion resta in memoria: non viene scritta su disco.

## Sicurezza

- Il tunnel ascolta solo su `127.0.0.1`.
- La password **non** viene stampata di default; usare `PGPASSWORD`, oppure
  `--print-url` consapevoli che finirà nel terminale (attenzione a screen
  sharing e log).
- Limite noto: la host key del bastion **non viene verificata**. Se serve,
  si può aggiungere un `hostVerifier` in `src/commands/psqlssh.js`.
- Non committare mai password, token o chiavi nel repository.

## Limiti e punti fragili

- Per i DB Private non-Shield il plug-in dipende da un **endpoint interno e
  non documentato** della Data API di Heroku. Se Heroku lo modifica, il
  plug-in smette di funzionare: è il primo posto da controllare in caso di
  problemi.
- Il nome `DATABASE` deve coincidere con il nome dell'attachment sull'app. Se
  l'attachment ha un nome diverso dal prefisso della config var, il comando
  risponde "Attachment ... non trovato" e elenca quelli disponibili.
- I DB Shield sono supportati solo tramite le config vars del bastion; non
  testato su questo tipo di DB.

## Risoluzione problemi

| Messaggio | Causa probabile |
|---|---|
| `psqlssh is not a heroku command` | Plug-in non installato o non caricato: controllare `heroku plugins`; reinstallare/rilinkare |
| `Config var ..._URL non trovata` | Nome del database errato: controllare `heroku config -a APP` |
| `Attachment ... non trovato` | Il nome passato non coincide con un attachment dell'app (l'errore elenca quelli disponibili) |
| `Risposta inattesa dal bastion endpoint. Campi ricevuti: ...` | La Data API ha cambiato formato: aprire una issue con l'elenco dei campi (senza valori) |
| `Heroku API: 401/403` | Login scaduto o permessi insufficienti sull'app: `heroku login` |
| Errori SSH | Rete aziendale che blocca la porta 22 verso il bastion, oppure bastion non raggiungibile |

Il warning `heroku-psql-tunnel is a linked ESM module and cannot be
auto-transpiled` compare con `plugins:link` ed è innocuo.

## Licenza

MIT
