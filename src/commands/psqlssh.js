import {Command, Args, Flags} from '@oclif/core'
import {execFileSync} from 'node:child_process'
import net from 'node:net'
import {Client} from 'ssh2'

function getToken() {
  if (process.env.HEROKU_API_KEY) return process.env.HEROKU_API_KEY
  return execFileSync('heroku', ['auth:token'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    shell: process.platform === 'win32',
  }).trim()
}

export default class PsqlSsh extends Command {
  static description = 'Apre un tunnel SSH locale verso un DB Postgres in Private Space'

  static args = {
    database: Args.string({description: 'prefisso config var del DB (default: DATABASE)', required: false}),
  }

  static flags = {
    app: Flags.string({char: 'a', required: true, description: 'app'}),
    localPort: Flags.integer({char: 'p', default: 50000, description: 'porta locale'}),
    keepAlive: Flags.boolean({char: 'k', description: 'non chiudere il tunnel quando un client si disconnette'}),
    'print-url': Flags.boolean({description: 'stampa anche la password nell\'URL'}),
  }

  async run() {
    const {args, flags} = await this.parse(PsqlSsh)
    const prefix = (args.database || 'DATABASE').toUpperCase().replace(/_URL$/, '')

    const token = getToken()
    const headers = {
      Accept: 'application/vnd.heroku+json; version=3',
      Authorization: `Bearer ${token}`,
    }
    const api = async (host, path) => {
      const r = await fetch(`https://${host}${path}`, {headers})
      if (!r.ok) this.error(`${host}${path}: ${r.status} ${r.statusText}`)
      return r.json()
    }
    const app = encodeURIComponent(flags.app)

    const config = await api('api.heroku.com', `/apps/${app}/config-vars`)
    const dbUrl = config[`${prefix}_URL`]
    if (!dbUrl) this.error(`Config var ${prefix}_URL non trovata`)

    // 1. DB Shield: bastion nelle config vars
    let key = config[`${prefix}_BASTION_KEY`]
    let bastions = (config[`${prefix}_BASTIONS`] || '').split(',').filter(Boolean)

    // 2. DB Private non-Shield: bastion dalla Data API
    if (!key || bastions.length === 0) {
      const attachments = await api('api.heroku.com', `/apps/${app}/addon-attachments`)
      const att = attachments.find(a => a.name === prefix)
      if (!att) {
        this.error(`Attachment ${prefix} non trovato. Disponibili: ${attachments.map(a => a.name).join(', ')}`)
      }
      const dataHost = process.env.HEROKU_DATA_HOST || 'postgres-api.heroku.com'
      const b = await api(dataHost, `/client/v11/databases/${att.addon.id}/bastion`)
      const pick = re => Object.entries(b).find(([k, v]) => re.test(k) && !/rekey/i.test(k) && typeof v === 'string')?.[1]
      key = pick(/key/i)
      bastions = (pick(/host|bastions/i) || '').split(',').filter(Boolean)
      if (!key || bastions.length === 0) {
        this.error(`Risposta inattesa dal bastion endpoint. Campi ricevuti: ${Object.keys(b).join(', ')}`)
      }
    }

    const db = new URL(dbUrl)
    const dbHost = db.hostname
    const dbPort = Number(db.port || 5432)
    const bastionHost = bastions[Math.floor(Math.random() * bastions.length)]

    const ssh = new Client()
    await new Promise((resolve, reject) => {
      ssh.once('ready', resolve)
      ssh.once('error', reject)
      ssh.connect({
        host: bastionHost,
        port: 22,
        username: 'bastion',
        privateKey: key,
        keepaliveInterval: 30000,
        readyTimeout: 20000,
      })
    })

    const server = net.createServer(client => {
      ssh.forwardOut('127.0.0.1', client.remotePort || 0, dbHost, dbPort, (err, stream) => {
        if (err) {
          this.warn(`Inoltro fallito: ${err.message}`)
          return client.destroy()
        }
        client.pipe(stream).pipe(client)
        const close = () => { client.destroy(); stream.destroy() }
        client.on('error', close)
        stream.on('error', close)
        client.on('close', () => {
          stream.destroy()
          if (!flags.keepAlive) shutdown()
        })
      })
    })

    const shutdown = () => { server.close(); ssh.end(); process.exit(0) }
    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
    ssh.on('error', e => { this.warn(`SSH: ${e.message}`); shutdown() })
    ssh.on('close', shutdown)

    server.listen(flags.localPort, '127.0.0.1', () => {
      const pwd = flags['print-url'] ? `:${db.password}` : ''
      this.log(`postgres://${db.username}${pwd}@localhost:${flags.localPort}${db.pathname}`)
      if (!flags['print-url']) this.log('(password omessa: usa PGPASSWORD o --print-url)')
    })
  }
}