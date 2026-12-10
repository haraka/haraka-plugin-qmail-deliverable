// validate an email address is local, using qmail-deliverabled

let outbound

export function register() {
  this.load_qmd_ini()

  if (process.env.HARAKA) {
    // permit testing outside of Haraka
    outbound = this.haraka_require('outbound')
  } else {
    outbound = undefined
  }

  if (this.cfg.main.check_mail_from) {
    this.register_hook('mail', 'check_mail_from')
  }
}

export function load_qmd_ini() {
  this.cfg = this.config.get(
    'qmail-deliverable.ini',
    {
      booleans: ['+main.check_mail_from', '*.check_mail_from'],
    },
    () => {
      this.load_qmd_ini()
    },
  )
}

export async function check_mail_from(next, connection, params) {
  if (!this.cfg.main.check_mail_from) return next()

  const sender = params[0]
  if (!sender?.address) {
    // likely an IP with relaying permission
    results(connection).add(this, { skip: 'mail_from.null', emit: true })
    return next()
  }
  if (!sender.host) {
    results(connection).add(this, { skip: 'mail_from.no_domain' })
    return next()
  }

  let qmd_r
  try {
    qmd_r = await this.get_qmd_response(connection, sender)
  } catch (err) {
    results(connection).add(this, { err: err.message })
    return next(DENYSOFT, err?.message ? err.message : String(err))
  }

  if (!qmd_r) {
    results(connection).add(this, { err: 'mail_from.qmd_unavailable' })
    return next()
  }

  if (qmd_r[0] === OK) {
    results(connection).add(this, { pass: `mail_from.${qmd_r[1]}` })
    const domain = sender.host.toLowerCase()
    if (connection.transaction?.notes) connection.transaction.notes.local_sender = domain
    return next()
  }

  if (qmd_r[0] === undefined) {
    results(connection).add(this, { err: `mail_from.${qmd_r[1]}` })
    return next()
  }

  results(connection).add(this, { msg: `mail_from.${qmd_r[1]}` })
  next(CONT, `mail_from.${qmd_r[1]}`)
}

// any RCPT is acceptable for txns with relaying privileges, including
// after errors or for non-local recipients
function relay(plugin, connection) {
  const txn = connection.transaction
  if (!txn) return []

  results(connection).add(plugin, {
    pass: `relaying${txn.notes?.local_sender ? ' local sender' : ''}`,
  })
  txn.notes?.set('queue.wants', 'outbound')
  return [OK]
}

export async function hook_rcpt(next, connection, params) {
  const rcpt = params[0]
  let qmd_res
  try {
    qmd_res = await this.get_qmd_response(connection, rcpt)
    if (!qmd_res) throw new Error('rcpt.qmd_unavailable')
  } catch (err) {
    if (connection.relaying) return next(...relay(this, connection))
    results(connection).add(this, { err: err.message })
    return next(DENYSOFT, 'error validating email address')
  }
  next(...this.do_qmd_response(qmd_res, connection, rcpt))
}

/**
 * Records a recipient's qmail-deliverabled answer and picks its queue.
 * @param {[number | undefined, string]} qmd_res from decode_qmd_response
 * @param {any} connection
 * @param {any} rcpt an Address
 * @returns {[] | [number] | [number, string]} the arguments for the rcpt hook's next()
 */
export function do_qmd_response(qmd_res, connection, rcpt) {
  const txn = connection.transaction
  if (!txn) return []

  const [r_code, dst_type] = qmd_res

  if (r_code === undefined) {
    if (connection.relaying) return relay(this, connection)
    results(connection).add(this, { err: `rcpt.${dst_type}` })
    return []
  }

  if (r_code !== OK) {
    if (connection.relaying) return relay(this, connection)
    // no need to DENY[SOFT] for invalid addresses. If no rcpt_to.* plugin
    // returns OK, then the address is not accepted.
    results(connection).add(this, { msg: `rcpt.${dst_type}` })
    return [CONT, dst_type]
  }

  const domain = rcpt?.host?.toLowerCase()

  if (domain && txn?.notes) txn.notes.local_recipient = domain
  results(connection).add(this, { pass: `rcpt.${dst_type}` })

  let queue = this.get_queue(domain)
  let next_hop = this.get_next_hop(domain, queue)

  if (dst_type === 'vpopmail dir' && next_hop) {
    if (/^lmtp/.test(next_hop)) queue = 'lmtp'
    next_hop = this.get_next_hop(domain, queue)
  }

  if (this.is_split(txn, queue, next_hop)) {
    if (this.get_split(domain) === 'defer') {
      if (connection.relaying) return relay(this, connection)
      return [DENYSOFT, 'Split transaction, retry soon']
    }
    results(connection).add(this, { msg: `split queue.wants=outbound`, emit: true })
    txn.notes.set('queue.wants', 'outbound')
    delete txn.notes?.queue?.next_hop
  } else {
    if (!txn.notes.get('queue.wants')) {
      results(connection).add(this, {
        msg: `queue.wants=${queue}, next_hop=${next_hop}`,
        emit: true,
      })
      txn.notes.set('queue.wants', queue)
      txn.notes.set('queue.next_hop', next_hop)
    }
  }

  return [OK]
}

/**
 * @param {any} txn
 * @param {string | undefined} queue
 * @param {string} next_hop
 * @returns {boolean} this recipient's destination differs from an earlier one's
 */
export function is_split(txn, queue, next_hop) {
  if (txn.rcpt_to.length > 1) {
    const qw = txn.notes.get('queue.wants')
    if (qw && qw !== queue) return true

    const qnh = txn.notes.get('queue.next_hop')
    if (qnh && qnh !== next_hop) return true
  }

  return false // identical destinations
}

/**
 * @param {string} domain
 * @param {string | undefined} queue
 * @returns {string} the next_hop URI for domain
 */
export function get_next_hop(domain, queue) {
  const hop = this.cfg[domain]?.next_hop || this.cfg.main.next_hop
  if (hop) return hop
  return `${queue === 'lmtp' ? 'lmtp' : 'smtp'}://${this.get_host(domain)}`
}

/**
 * @param {string} domain
 * @returns {string | undefined} lmtp, outbound, smtp_forward, or qmail-queue
 */
export function get_queue(domain) {
  return this.cfg[domain]?.queue || this.cfg.main.queue
}

/**
 * @param {string} domain
 * @returns {string | undefined}
 */
export function get_split(domain) {
  return this.cfg[domain]?.split || this.cfg.main.split
}

/**
 * @param {string} domain
 * @returns {string} the qmail-deliverabled host for domain
 */
export function get_host(domain) {
  return this.cfg[domain]?.host || this.cfg.main.host || '127.0.0.1'
}

/**
 * @param {string} domain
 * @returns {number} the qmail-deliverabled port for domain
 */
export function get_port(domain) {
  return this.cfg[domain]?.port || this.cfg.main.port || 8998
}

/**
 * Asks qmail-deliverabled whether addr is deliverable.
 * @param {any} connection
 * @param {any} addr an Address
 * @returns {Promise<[number | undefined, string] | undefined>} undefined when qmd can't be reached or answers badly
 */
export async function get_qmd_response(connection, addr) {
  if (!addr?.host) return
  const domain = addr.host.toLowerCase()
  const email = addr.address

  const fetch_url = `http://${this.get_host(domain)}:${this.get_port(domain)}/qd1/deliverable?${encodeURIComponent(email)}`

  connection.logdebug(this, `checking ${email}`)
  const fetch_impl = this.fetch || globalThis.fetch
  if (!fetch_impl) throw new Error('fetch is unavailable')

  // AbortSignal.timeout(0) aborts at once, so 0 can't mean "no timeout"
  const seconds = this.cfg[domain]?.timeout ?? this.cfg.main.timeout
  const timeout = (seconds > 0 ? seconds : 27) * 1000

  let response
  try {
    response = await fetch_impl(fetch_url, {
      method: 'GET',
      headers: { Connection: 'close' },
      signal: AbortSignal.timeout(timeout),
    })
  } catch (err) {
    connection.logerror(this, `error fetching qmd for ${email}: ${err}`)
    return
  }

  const headers = response.headers?.entries
    ? Object.fromEntries(response.headers.entries())
    : response.headers
  connection.logprotocol(this, `STATUS: ${response.status}`)
  connection.logprotocol(this, `HEADERS: ${JSON.stringify(headers)}`)

  if (!response.ok) {
    connection.logerror(this, `qmd returned HTTP ${response.status} for ${email}`)
    // an unread body holds its socket until garbage collection
    await response.body?.cancel?.().catch(() => {})
    return
  }

  const body = await response.text()
  connection.logprotocol(this, `BODY: ${body}`)

  const answer = String(body ?? '').trim()
  if (!/^\d+$/.test(answer)) {
    connection.logerror(this, `qmd returned invalid body for ${email}: ${body}`)
    return
  }

  return this.decode_qmd_response(connection, Number(answer).toString(16))
}

/**
 * @param {any} connection
 * @param {string} hexnum qmail-deliverabled's answer, in hex
 * @returns {[number | undefined, string]} a Haraka return code and a description
 */
export function decode_qmd_response(connection, hexnum) {
  connection.logprotocol(this, `HEXRV: ${hexnum}`)

  switch (hexnum) {
    case '11':
      return [DENYSOFT, 'permission failure']
    case '12':
      return [OK, 'qmail-command in dot-qmail']
    case '13':
      return [OK, 'bouncesaying with program']
    case '14': {
      const from = connection.transaction?.mail_from?.address
      if (!from || from === '<>') {
        return [DENY, 'mailing lists do not accept null senders']
      }
      return [OK, 'ezmlm list']
    }
    case '21':
      return [DENYSOFT, 'Temporarily undeliverable: group/world writable']
    case '22':
      return [DENYSOFT, 'Temporarily undeliverable: sticky home directory']
    case '2f':
      return [DENYSOFT, 'error communicating with qmail-deliverabled.']
    case 'f1':
      return [OK, 'normal delivery']
    case 'f2':
      return [OK, 'vpopmail dir']
    case 'f3':
      return [OK, 'vpopmail alias']
    case 'f4':
      return [OK, 'vpopmail catchall']
    case 'f5':
      return [OK, 'vpopmail vuser']
    case 'f6':
      return [OK, 'vpopmail qmail-ext']
    case 'fe':
      return [DENYSOFT, 'SHOULD NOT HAPPEN']
    case 'ff':
      return [DENY, 'not local']
    case '0':
      return [DENY, 'not deliverable']
    default:
      return [undefined, `unknown rv(${hexnum})`]
  }
}

export function hook_queue(next, connection) {
  if (!connection.transaction) return next()
  const qw = connection.transaction.notes.get('queue.wants')
  switch (qw) {
    case 'lmtp':
    case 'outbound':
      if (!outbound?.send_trans_email) {
        this.logerror('outbound is unavailable')
        return next(DENYSOFT, 'outbound is unavailable')
      }

      this.logdebug(`routing to outbound: queue.wants=${qw}`)
      outbound.send_trans_email(connection.transaction, next)
      break
    default:
      next() // do nothing
  }
}

/**
 * @param {any} hmail
 * @param {string} domain
 * @returns {object | undefined} the LMTP MX for mail this plugin queued with queue.wants=lmtp
 */
export function lmtp_mx(hmail, domain) {
  if (hmail.todo.notes.get('queue.wants') !== 'lmtp') return

  const mx = {
    using_lmtp: true,
    priority: 0,
    port: 24,
    exchange: this.get_host(domain.toLowerCase()),
  }

  const nh = hmail.todo.notes.get('queue.next_hop')
  let dest
  try {
    dest = nh ? new URL(nh) : undefined
  } catch {
    this.logerror(`invalid next_hop URL: ${String(nh).replace(/^([^@/]*\/\/)?[^@]*@/, '$1***@')}`)
  }
  if (dest) {
    if (dest.hostname) mx.exchange = dest.hostname
    if (dest.port) mx.port = Number(dest.port)
    if (dest.username || dest.password) {
      mx.auth_type = 'plain'
      mx.auth_user = decodeURIComponent(dest.username)
      mx.auth_pass = decodeURIComponent(dest.password)
    }
  }

  this.logdebug(`lmtp ${mx.exchange}:${mx.port}`)
  return mx
}

/**
 * On a Haraka with the outbound route hook, asked on every delivery attempt before get_mx.
 * @param {(code?: number, changes?: object) => void} next
 * @param {any} hmail
 * @param {{ domain: string }} route
 */
export function hook_route(next, hmail, route) {
  const mx = this.lmtp_mx(hmail, route.domain)
  if (!mx) return next()
  next(OK, { relay: mx })
}

/**
 * For a Haraka without the route hook.
 * @param {(code?: number, mx?: object) => void} next
 * @param {any} hmail
 * @param {string} domain
 */
export function hook_get_mx(next, hmail, domain) {
  if (hmail.route) return next() // hook_route already answered
  const mx = this.lmtp_mx(hmail, domain)
  if (!mx) return next()
  next(OK, mx)
}

function results(connection) {
  return connection.transaction ? connection.transaction.results : connection.results
}
