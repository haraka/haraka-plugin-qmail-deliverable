import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { Address } from '@haraka/email-address'
import * as fixtures from '@haraka/test-fixtures'

const { makeConnection, makePlugin } = fixtures

const smtp_ini = { main: {}, headers: {} }

function _set_up() {
  this.plugin = makePlugin('qmail-deliverable', { register: false })
  this.connection = makeConnection({ withTxn: true })
}

function _set_up_cfg() {
  this.plugin = makePlugin('qmail-deliverable', { register: false })
  this.connection = makeConnection({ withTxn: true })

  this.plugin.register()
}

function _set_up_no_txn() {
  this.plugin = makePlugin('qmail-deliverable', { register: false })
  this.connection = makeConnection()
  // intentionally no init_transaction() — simulates a remote disconnect
}

function _set_up_cfg_no_txn() {
  this.plugin = makePlugin('qmail-deliverable', { register: false })
  this.connection = makeConnection()
  // intentionally no init_transaction() — simulates a remote disconnect
  this.plugin.register()
}

describe('load_qmd_ini', function () {
  beforeEach(_set_up)

  it('loads config', function () {
    this.plugin.load_qmd_ini()
    assert.ok(this.plugin.cfg.main.check_mail_from)
  })
})

describe('register', function () {
  beforeEach(_set_up)

  it('loads the config', function () {
    this.plugin.register()
    assert.ok(this.plugin.cfg.main.check_mail_from)
  })

  it('registers the mail hook', function () {
    this.plugin.register()
    assert.deepEqual(this.plugin.hooks.mail, ['check_mail_from'])
  })
})

describe('get_host', function () {
  beforeEach(_set_up)

  it('gets default host', function () {
    this.plugin.cfg = { main: { host: undefined } }
    assert.equal(this.plugin.get_host('example.com'), '127.0.0.1')
  })

  it('gets main host', function () {
    this.plugin.cfg = { main: { host: '127.1.1.1' } }
    assert.equal(this.plugin.get_host('example.com'), '127.1.1.1')
  })

  it('gets per-domain host', function () {
    this.plugin.cfg = {
      main: { host: '127.1.1.1' },
      'example.com': { host: '127.2.2.2' },
    }
    assert.equal(this.plugin.get_host('example.com'), '127.2.2.2')
  })
})

describe('get_next_hop', function () {
  beforeEach(_set_up)

  it('prefers explicit per-domain next_hop', function () {
    this.plugin.cfg = {
      main: { host: '127.0.0.1', next_hop: 'smtp://main-hop' },
      'example.com': { next_hop: 'lmtp://domain-hop' },
    }
    assert.equal(this.plugin.get_next_hop('example.com', 'smtp_forward'), 'lmtp://domain-hop')
  })

  it('falls back to lmtp host URI when queue is lmtp', function () {
    this.plugin.cfg = {
      main: { host: '127.9.9.9' },
    }
    assert.equal(this.plugin.get_next_hop('example.com', 'lmtp'), 'lmtp://127.9.9.9')
  })
})

describe('get_queue', function () {
  beforeEach(_set_up)

  it('gets main queue', function () {
    this.plugin.cfg = { main: { queue: 'outbound' } }
    assert.equal(this.plugin.get_queue('example.com'), 'outbound')
  })

  it('gets per-domain queue', function () {
    this.plugin.cfg = {
      main: { queue: 'outbound' },
      'example.com': { queue: 'lmtp' },
    }
    assert.equal(this.plugin.get_queue('example.com'), 'lmtp')
  })
})

describe('get_port', function () {
  beforeEach(_set_up)

  it('gets default port', function () {
    this.plugin.cfg = { main: { port: undefined } }
    assert.equal(this.plugin.get_port('example.com'), 8998)
  })

  it('gets per-domain port', function () {
    this.plugin.cfg = {
      main: { port: 8998 },
      'example.com': { port: 19000 },
    }
    assert.equal(this.plugin.get_port('example.com'), 19000)
  })
})

describe('do_qmd_response', function () {
  beforeEach(_set_up_cfg)
  const rcpt = new Address('<user@example.com>')

  it('queue=undefined, dir', async function () {
    this.plugin.cfg = {
      main: { host: '1.2.3.4' },
    }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), undefined)
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('queue=undefined, alias', async function () {
    this.plugin.cfg = {
      main: { host: '1.2.3.4' },
    }
    this.plugin.do_qmd_response([OK, 'vpopmail alias'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), undefined)
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('example.com: queue=undefined, dir', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.4' }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), undefined)
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('example.com: queue=undefined, forward', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.4' }
    this.plugin.do_qmd_response([OK, 'vpopmail forward'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), undefined)
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('example.com: queue=smtp_forward', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.4', queue: 'smtp_forward' }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'smtp_forward')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('example.com: next_hop=lmtp sets LMTP', async function () {
    this.plugin.cfg.main.queue = 'smtp_forward'
    this.plugin.cfg['example.com'] = {
      host: '1.2.3.4',
      next_hop: 'lmtp://5.6.7.8',
    }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'lmtp')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'lmtp://5.6.7.8')
  })

  it('example.com: next_hop=lmtp + alias = smtp_forward', async function () {
    this.plugin.cfg.main.queue = 'smtp_forward'
    this.plugin.cfg['example.com'] = {
      host: '1.2.3.4',
      next_hop: 'lmtp://5.6.7.8',
    }
    this.plugin.do_qmd_response([OK, 'vpopmail alias'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'smtp_forward')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'lmtp://5.6.7.8')
  })

  it('example.com: queue=smtp_forward sets queue.wants & queue.next_hop', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.4', queue: 'smtp_forward' }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'smtp_forward')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'smtp://1.2.3.4')
  })

  it('example.com: queue=lmtp sets queue.wants & queue.next_hop', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'lmtp')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'lmtp://1.2.3.5')
  })

  it('example.com: split txn, 1st recipient', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.rcpt_to.push(new Address('matt@other-domain.com'))

    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'lmtp')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), 'lmtp://1.2.3.5')
  })

  it('example.com: split txn, different next_hop', async function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.rcpt_to.push(rcpt, new Address('matt@other-domain.com'))
    this.connection.transaction.notes.set('queue.next_hop', 'smtp://2.3.4.5')

    this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'outbound')
    assert.equal(this.connection.transaction.notes.get('queue.next_hop'), undefined)
  })

  it('returns no result when qmd response code is undefined and not relaying', async function () {
    const [code, msg] = this.plugin.do_qmd_response([undefined, 'unknown'], this.connection, rcpt)
    assert.equal(code, undefined)
    assert.equal(msg, undefined)
  })

  it('returns CONT when qmd response is non-OK and not relaying', async function () {
    const [code, msg] = this.plugin.do_qmd_response([DENY, 'not local'], this.connection, rcpt)
    assert.equal(code, CONT)
    assert.equal(msg, 'not local')
  })

  it('returns DENYSOFT on split defer policy', async function () {
    this.plugin.cfg['example.com'] = {
      host: '1.2.3.5',
      queue: 'lmtp',
      split: 'defer',
    }
    this.connection.transaction.rcpt_to.push(rcpt, new Address('matt@other-domain.com'))
    this.connection.transaction.notes.set('queue.next_hop', 'smtp://2.3.4.5')

    const [code, msg] = this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(code, DENYSOFT)
    assert.equal(msg, 'Split transaction, retry soon')
  })

  it('a domain without split follows split=defer in [main]', async function () {
    this.plugin.cfg.main.split = 'defer'
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.rcpt_to.push(rcpt, new Address('matt@other-domain.com'))
    this.connection.transaction.notes.set('queue.next_hop', 'smtp://2.3.4.5')

    const [code, msg] = this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(code, DENYSOFT)
    assert.equal(msg, 'Split transaction, retry soon')
  })

  it('a domain split overrides split=defer in [main]', async function () {
    this.plugin.cfg.main.split = 'defer'
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp', split: 'outbound' }
    this.connection.transaction.rcpt_to.push(rcpt, new Address('matt@other-domain.com'))
    this.connection.transaction.notes.set('queue.next_hop', 'smtp://2.3.4.5')

    const [code] = this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(code, OK)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'outbound')
  })
})

describe('get_qmd_response', function () {
  beforeEach(function () {
    _set_up.call(this)
    this.plugin.cfg = { main: {} }
    this.plugin.originalFetch = this.plugin.fetch
  })

  afterEach(function () {
    this.plugin.fetch = this.plugin.originalFetch
  })

  const respond = (status, body, extra = {}) => ({
    ok: status === 200,
    status,
    headers: new Headers(),
    text: async () => body,
    ...extra,
  })

  for (const body of ['', '  ', 'abc', '-1', '1.5']) {
    it(`returns undefined for the body ${JSON.stringify(body)}`, async function () {
      this.plugin.fetch = async () => respond(200, body)
      assert.equal(
        await this.plugin.get_qmd_response(this.connection, new Address('<u@example.com>')),
        undefined,
      )
    })
  }

  it('returns undefined for an address without a domain', async function () {
    this.plugin.fetch = async () => assert.fail('no lookup expected')
    assert.equal(
      await this.plugin.get_qmd_response(this.connection, new Address('<postmaster>')),
      undefined,
    )
  })

  it('cancels the body of an error response', async function () {
    let cancelled = false
    this.plugin.fetch = async () =>
      respond(500, '', {
        body: {
          cancel: async () => {
            cancelled = true
          },
        },
      })
    assert.equal(
      await this.plugin.get_qmd_response(this.connection, new Address('<u@example.com>')),
      undefined,
    )
    assert.equal(cancelled, true)
  })

  for (const timeout of [0, -5]) {
    it(`uses the default timeout for timeout=${timeout}`, async function () {
      this.plugin.cfg.main.timeout = timeout
      const original = AbortSignal.timeout
      let ms
      AbortSignal.timeout = (n) => {
        ms = n
        return original(n)
      }
      try {
        this.plugin.fetch = async () => respond(200, '241')
        await this.plugin.get_qmd_response(this.connection, new Address('<u@example.com>'))
      } finally {
        AbortSignal.timeout = original
      }
      assert.equal(ms, 27000)
    })
  }

  it('resolves a decoded response', async function () {
    this.plugin.fetch = async (resource, options) => {
      assert.equal(resource, 'http://127.0.0.1:8998/qd1/deliverable?user%40example.com')
      assert.equal(options.method, 'GET')
      assert.equal(options.headers?.Connection, 'close')

      return {
        ok: true,
        status: 200,
        headers: {
          entries() {
            return [['content-type', 'text/plain']]
          },
        },
        text: async () => '241',
      }
    }

    const result = await this.plugin.get_qmd_response(
      this.connection,
      new Address('<user@example.com>'),
    )

    assert.deepEqual(result, [OK, 'normal delivery'])
  })

  it('rejects on fetch error', async function () {
    this.plugin.fetch = async () => {
      throw new Error('connect failed')
    }

    const res = await this.plugin.get_qmd_response(
      this.connection,
      new Address('<user@example.com>'),
    )
    assert.equal(res, undefined)
  })

  it('passes AbortSignal.timeout to fetch using configured timeout', async function () {
    this.plugin.cfg = { main: { timeout: 10 } }

    let capturedSignal
    this.plugin.fetch = async (resource, options) => {
      capturedSignal = options.signal
      return {
        ok: true,
        status: 200,
        headers: {
          entries() {
            return []
          },
        },
        text: async () => '241',
      }
    }

    await this.plugin.get_qmd_response(this.connection, new Address('<user@example.com>'))
    assert.ok(capturedSignal instanceof AbortSignal)
  })

  it('returns undefined on timeout (AbortError)', async function () {
    this.plugin.fetch = async () => {
      const err = new DOMException('The operation was aborted', 'AbortError')
      throw err
    }

    const res = await this.plugin.get_qmd_response(
      this.connection,
      new Address('<user@example.com>'),
    )
    assert.equal(res, undefined)
  })

  it('recovers after QMD disconnects following the first response', async function () {
    // Regression test: QMD closes the connection after responding (Connection: close).
    // A subsequent fetch must not inherit any broken state — it should succeed on
    // a fresh call and return undefined on the disconnected one.
    let callCount = 0
    const successResponse = () => ({
      ok: true,
      status: 200,
      headers: { entries: () => [] },
      text: async () => '241', // 0xf1 = normal delivery
    })

    this.plugin.fetch = async () => {
      callCount++
      if (callCount === 1) return successResponse() // auto-verify succeeds
      if (callCount === 2) throw new Error('ECONNRESET') // QMD drops connection
      return successResponse() // reconnect succeeds
    }

    const addr = new Address('<user@example.com>')

    // 1st call — simulates the auto-verification (check_mail_from)
    const res1 = await this.plugin.get_qmd_response(this.connection, addr)
    assert.deepEqual(res1, [OK, 'normal delivery'])

    // 2nd call — QMD closes the connection (Connection: close side-effect)
    const res2 = await this.plugin.get_qmd_response(this.connection, addr)
    assert.equal(res2, undefined)

    // 3rd call — fresh connection; must work as if nothing happened
    const res3 = await this.plugin.get_qmd_response(this.connection, addr)
    assert.deepEqual(res3, [OK, 'normal delivery'])

    assert.equal(callCount, 3)
  })
})

describe('check_mail_from', function () {
  beforeEach(_set_up_cfg)

  it('skips a sender without a domain', async function () {
    this.plugin.get_qmd_response = async () => assert.fail('no lookup expected')
    const args = await new Promise((resolve) =>
      this.plugin.check_mail_from((...a) => resolve(a), this.connection, [
        new Address('<postmaster>'),
      ]),
    )
    assert.deepEqual(args, [])
    assert.deepEqual(this.connection.transaction.results.get(this.plugin).skip, [
      'mail_from.no_domain',
    ])
  })

  it('skips when check_mail_from is disabled', async function () {
    this.plugin.cfg.main.check_mail_from = false

    let called = false
    this.plugin.get_qmd_response = async () => {
      called = true
      return [OK, 'normal delivery']
    }

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(called, false)
    assert.equal(nextCode, undefined)
  })

  it('accepts and marks local sender when qmd returns OK', async function () {
    this.plugin.get_qmd_response = async () => [OK, 'normal delivery']

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, undefined)
    assert.equal(this.connection.transaction.notes.local_sender, 'example.com')
  })

  it('calls next() without DENY when qmd is unavailable (returns undefined)', async function () {
    this.plugin.get_qmd_response = async () => undefined

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, undefined)
  })

  it('skips with null result when MAIL FROM has no address', async function () {
    let called = false
    this.plugin.get_qmd_response = async () => {
      called = true
    }

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<>')],
    )

    assert.equal(called, false)
    assert.equal(nextCode, undefined)
  })

  it('calls next() when qmd decode returns [undefined, reason]', async function () {
    this.plugin.get_qmd_response = async () => [undefined, 'unknown rv(ab)']

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, undefined)
  })

  it('calls next(CONT) when qmd returns a non-OK denial code', async function () {
    this.plugin.get_qmd_response = async () => [DENY, 'not local']

    let nextCode
    let nextMsg
    await this.plugin.check_mail_from(
      (code, msg) => {
        nextCode = code
        nextMsg = msg
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, CONT)
    assert.match(nextMsg, /not local/)
  })

  it('calls next(DENYSOFT) when get_qmd_response throws', async function () {
    this.plugin.get_qmd_response = async () => {
      throw new Error('unexpected failure')
    }

    let nextCode
    let nextMsg
    await this.plugin.check_mail_from(
      (code, msg) => {
        nextCode = code
        nextMsg = msg
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, DENYSOFT)
    assert.equal(nextMsg, 'unexpected failure')
  })
})

describe('hook_rcpt', function () {
  beforeEach(_set_up_cfg)

  it('passes qmd response to do_qmd_response', async function () {
    const rcpt = new Address('<user@example.com>')
    this.plugin.get_qmd_response = async () => [OK, 'normal delivery']

    let called = false
    this.plugin.do_qmd_response = (qmd_res, connection, addr) => {
      called = true
      assert.deepEqual(qmd_res, [OK, 'normal delivery'])
      assert.equal(addr.address, rcpt.address)
      return [OK]
    }

    let args
    await this.plugin.hook_rcpt((...a) => (args = a), this.connection, [rcpt])
    assert.equal(called, true)
    assert.deepEqual(args, [OK])
  })

  it('returns DENYSOFT when not relaying and qmd lookup fails', async function () {
    this.connection.relaying = false
    this.plugin.get_qmd_response = async () => {
      throw new Error('connect failed')
    }

    let nextCode
    let nextMsg
    await this.plugin.hook_rcpt(
      (code, msg) => {
        nextCode = code
        nextMsg = msg
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, DENYSOFT)
    assert.equal(nextMsg, 'error validating email address')
  })

  it('records qmd_unavailable when qmd gives no answer', async function () {
    this.connection.relaying = false
    this.plugin.get_qmd_response = async () => undefined

    let nextCode
    await this.plugin.hook_rcpt(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, DENYSOFT)
    assert.deepEqual(this.connection.transaction.results.get(this.plugin).err, [
      'rcpt.qmd_unavailable',
    ])
  })

  it('permits relaying when qmd lookup fails', async function () {
    this.connection.relaying = true
    this.plugin.get_qmd_response = async () => {
      throw new Error('connect failed')
    }

    let nextCode
    await this.plugin.hook_rcpt(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, OK)
    assert.equal(this.connection.transaction.notes.get('queue.wants'), 'outbound')
  })
})

describe('decode_qmd_response', function () {
  beforeEach(_set_up)

  it('11', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '11')
    assert.equal(DENYSOFT, r[0])
  })
  it('12', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '12')
    assert.equal(OK, r[0])
  })
  it('13', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '13')
    assert.equal(OK, r[0])
  })
  it('14', function () {
    this.connection.transaction = {
      mail_from: new Address('<matt@example.com>'),
    }
    let r = this.plugin.decode_qmd_response(this.connection, '14')
    assert.equal(OK, r[0])

    this.connection.transaction.mail_from = new Address('<>')
    r = this.plugin.decode_qmd_response(this.connection, '14')
    assert.equal(DENY, r[0])
  })
  it('21', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '21')
    assert.equal(DENYSOFT, r[0])
  })
  it('22', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '22')
    assert.equal(DENYSOFT, r[0])
  })
  it('2f', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '2f')
    assert.equal(DENYSOFT, r[0])
  })
  it('f1', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f1')
    assert.equal(OK, r[0])
  })
  it('f2', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f2')
    assert.equal(OK, r[0])
  })
  it('f3', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f3')
    assert.equal(OK, r[0])
  })
  it('f4', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f4')
    assert.equal(OK, r[0])
  })
  it('f5', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f5')
    assert.equal(OK, r[0])
  })
  it('f6', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'f6')
    assert.equal(OK, r[0])
  })
  it('fe', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'fe')
    assert.equal(DENYSOFT, r[0])
  })
  it('ff', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'ff')
    assert.equal(DENY, r[0])
  })
  it('0', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '0')
    assert.equal(DENY, r[0])
    assert.equal('not deliverable', r[1])
  })
  it('blah', function () {
    const r = this.plugin.decode_qmd_response(this.connection, 'blah')
    assert.equal(undefined, r[0])
  })
})

describe('is_split', function () {
  beforeEach(_set_up_cfg)

  it('returns false for a single recipient', function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.rcpt_to.push(new Address('<matt@example.com>'))
    assert.equal(this.plugin.is_split(this.connection.transaction, 'lmtp', 'smtp://1.2.3.5'), false)
  })

  it('returns false for two recipients with same next hop', function () {
    this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.rcpt_to.push(
      new Address('<1@example.com>'),
      new Address('<2@example.com>'),
    )
    assert.equal(this.plugin.is_split(this.connection.transaction, 'lmtp', 'smtp://1.2.3.5'), false)
  })

  it('returns true for two recipients with different queue.wants', function () {
    this.connection.transaction.notes.set('queue.wants', 'outbound')
    this.connection.transaction.notes.set('queue.next_hop', 'smtp//1.2.3.5')
    this.connection.transaction.rcpt_to.push(
      new Address('<1@example.com>'),
      new Address('<2@test-example.com>'),
    )
    assert.equal(this.plugin.is_split(this.connection.transaction, 'lmtp', 'smtp://1.2.3.5'), true)
  })

  it('returns true for two recipients with different next hops', function () {
    // this.plugin.cfg['example.com'] = { host: '1.2.3.5', queue: 'lmtp' }
    this.connection.transaction.notes.set('queue.wants', 'outbound')
    this.connection.transaction.notes.set('queue.next_hop', 'smtp//1.2.3.5')
    this.connection.transaction.rcpt_to.push(
      new Address('<1@example.com>'),
      new Address('<2@test-example.com>'),
    )
    assert.equal(
      this.plugin.is_split(this.connection.transaction, 'outbound', 'smtp://1.2.3.6'),
      true,
    )
  })
})

describe('hook_get_mx', function () {
  beforeEach(_set_up_cfg)

  it('returns nothing unless queue.wants=lmtp', async function () {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }

    await new Promise((resolve) => {
      this.plugin.hook_get_mx(
        (code, msg) => {
          assert.equal(code, undefined)
          assert.equal(msg, undefined)
          resolve()
        },
        hmail,
        'example.com',
      )
    })
  })

  it('returns MX when queue.wants=lmtp', async function () {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }
    hmail.todo.notes.set('queue.wants', 'lmtp')

    await new Promise((resolve) => {
      this.plugin.hook_get_mx(
        (code, mx) => {
          assert.equal(code, OK)
          assert.deepEqual(mx, {
            exchange: '127.0.0.1',
            port: 24,
            priority: 0,
            using_lmtp: true,
          })
          resolve()
        },
        hmail,
        'example.com',
      )
    })
  })

  it('falls back to the default MX for an invalid next_hop', async function () {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }
    hmail.todo.notes.set('queue.wants', 'lmtp')
    hmail.todo.notes.set('queue.next_hop', 'lmtp://user:secret@[10.0.0.5]:24')
    const logged = []
    this.plugin.logerror = (msg) => logged.push(msg)

    const [code, mx] = await new Promise((resolve) =>
      this.plugin.hook_get_mx((...a) => resolve(a), hmail, 'example.com'),
    )
    assert.equal(code, OK)
    assert.equal(mx.port, 24)
    assert.equal(mx.exchange, '127.0.0.1')
    assert.deepEqual(logged, ['invalid next_hop URL: lmtp://***@[10.0.0.5]:24'])
  })

  it('MX steered by queue.next_hop', async function () {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }
    hmail.todo.notes.set('queue.wants', 'lmtp')
    hmail.todo.notes.set('queue.next_hop', 'lmtp://127.1.1.1:23')

    await new Promise((resolve) => {
      this.plugin.hook_get_mx(
        (code, mx) => {
          assert.equal(code, OK)
          assert.deepEqual(mx, {
            exchange: '127.1.1.1',
            port: 23,
            priority: 0,
            using_lmtp: true,
          })
          resolve()
        },
        hmail,
        'example.com',
      )
    })
  })

  it('MX parses host and port from queue.next_hop with credentials', async function () {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }
    hmail.todo.notes.set('queue.wants', 'lmtp')
    hmail.todo.notes.set('queue.next_hop', 'lmtp://user:pass@127.1.1.1:23')

    await new Promise((resolve) => {
      this.plugin.hook_get_mx(
        (code, mx) => {
          assert.equal(code, OK)
          assert.deepEqual(mx, {
            auth_pass: 'pass',
            auth_type: 'plain',
            auth_user: 'user',
            exchange: '127.1.1.1',
            port: 23,
            priority: 0,
            using_lmtp: true,
          })
          resolve()
        },
        hmail,
        'example.com',
      )
    })
  })
})

describe('hook_route', function () {
  beforeEach(_set_up_cfg)

  const make_hmail = (notes = {}) => {
    const hmail = new fixtures.transaction.createTransaction(null, smtp_ini)
    hmail.todo = { notes: hmail.notes }
    for (const [key, value] of Object.entries(notes)) hmail.todo.notes.set(key, value)
    return hmail
  }

  it('leaves mail without queue.wants=lmtp to get_mx', async function () {
    const rc = await new Promise((resolve) =>
      this.plugin.hook_route(resolve, make_hmail(), { domain: 'example.com' }),
    )
    assert.equal(rc, undefined)
  })

  it('relays queue.wants=lmtp mail to its next_hop', async function () {
    const hmail = make_hmail({
      'queue.wants': 'lmtp',
      'queue.next_hop': 'lmtp://user:pass@127.1.1.1:23',
    })
    const [code, changes] = await new Promise((resolve) =>
      this.plugin.hook_route((...a) => resolve(a), hmail, { domain: 'example.com' }),
    )
    assert.equal(code, OK)
    assert.deepEqual(changes.relay, {
      auth_pass: 'pass',
      auth_type: 'plain',
      auth_user: 'user',
      exchange: '127.1.1.1',
      port: 23,
      priority: 0,
      using_lmtp: true,
    })
  })

  it('logs no credentials', async function () {
    const hmail = make_hmail({
      'queue.wants': 'lmtp',
      'queue.next_hop': 'lmtp://user:s3cret@127.1.1.1:23',
    })
    const logged = []
    this.plugin.logdebug = (msg) => logged.push(msg)
    await new Promise((resolve) =>
      this.plugin.hook_route(resolve, hmail, { domain: 'example.com' }),
    )
    assert.ok(!JSON.stringify(logged).includes('s3cret'))
  })

  it('get_mx leaves the domain to hook_route when core has the hook', async function () {
    const hmail = make_hmail({ 'queue.wants': 'lmtp' })
    hmail.route = { domain: 'example.com' }
    const rc = await new Promise((resolve) =>
      this.plugin.hook_get_mx(resolve, hmail, 'example.com'),
    )
    assert.equal(rc, undefined)
  })
})

describe('hook_queue (no transaction)', function () {
  beforeEach(function () {
    _set_up_no_txn.call(this)
    delete process.env.HARAKA
    this.plugin.register()
  })
  afterEach(function () {
    delete process.env.HARAKA
  })

  it('returns next() without crashing when transaction is absent', function () {
    let nextCalled = false
    let nextCode
    this.plugin.hook_queue((code) => {
      nextCalled = true
      nextCode = code
    }, this.connection)
    assert.equal(nextCalled, true)
    assert.equal(nextCode, undefined)
  })
})

describe('hook_queue', function () {
  beforeEach(function () {
    _set_up.call(this)
    delete process.env.HARAKA
    this.plugin.register()
  })
  afterEach(function () {
    delete process.env.HARAKA
  })

  it('does nothing for non-outbound queue values', function () {
    this.connection.transaction.notes.set('queue.wants', 'smtp_forward')

    let nextCalled = false
    this.plugin.hook_queue(() => {
      nextCalled = true
    }, this.connection)

    assert.equal(nextCalled, true)
  })

  it('routes to outbound sender for lmtp queue', function () {
    process.env.HARAKA = '1'
    this.plugin.haraka_require = (mod) => {
      assert.equal(mod, 'outbound')
      return {
        send_trans_email: (txn, next) => {
          assert.equal(txn, this.connection.transaction)
          next(OK)
        },
      }
    }
    this.plugin.register()

    this.connection.transaction.notes.set('queue.wants', 'lmtp')
    let nextCode
    this.plugin.hook_queue((code) => {
      nextCode = code
    }, this.connection)

    assert.equal(nextCode, OK)
  })

  it('returns DENYSOFT when outbound is unavailable', function () {
    this.connection.transaction.notes.set('queue.wants', 'lmtp')

    let nextCode
    let nextMsg
    this.plugin.hook_queue((code, msg) => {
      nextCode = code
      nextMsg = msg
    }, this.connection)

    assert.equal(nextCode, DENYSOFT)
    assert.equal(nextMsg, 'outbound is unavailable')
  })
})

describe('do_qmd_response (no transaction)', function () {
  beforeEach(_set_up_cfg_no_txn)
  const rcpt = new Address('<user@example.com>')

  it('returns no result when the transaction is absent', async function () {
    const [code, msg] = this.plugin.do_qmd_response([OK, 'vpopmail dir'], this.connection, rcpt)
    assert.equal(code, undefined)
    assert.equal(msg, undefined)
  })
})

describe('decode_qmd_response (no transaction)', function () {
  beforeEach(_set_up_no_txn)

  it('14: returns DENY for null sender when transaction is absent', function () {
    const r = this.plugin.decode_qmd_response(this.connection, '14')
    assert.equal(r[0], DENY)
    assert.equal(r[1], 'mailing lists do not accept null senders')
  })
})

describe('check_mail_from (no transaction)', function () {
  beforeEach(_set_up_cfg_no_txn)

  it('handles missing transaction gracefully when qmd returns OK', async function () {
    this.plugin.get_qmd_response = async () => [OK, 'normal delivery']

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, undefined)
  })

  it('calls next() without DENY when qmd is unavailable', async function () {
    this.plugin.get_qmd_response = async () => undefined

    let nextCode
    await this.plugin.check_mail_from(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, undefined)
  })
})

describe('hook_rcpt (no transaction)', function () {
  beforeEach(_set_up_cfg_no_txn)

  it('calls next() without crashing when qmd returns OK', async function () {
    this.plugin.get_qmd_response = async () => [OK, 'normal delivery']

    let nextCode
    await this.plugin.hook_rcpt(
      (code) => {
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    // do_qmd_response returns next() with no args when transaction is absent
    assert.equal(nextCode, undefined)
  })

  it('returns DENYSOFT when qmd lookup fails and not relaying', async function () {
    this.connection.relaying = false
    this.plugin.get_qmd_response = async () => {
      throw new Error('connect failed')
    }

    let nextCode
    let nextMsg
    await this.plugin.hook_rcpt(
      (code, msg) => {
        nextCode = code
        nextMsg = msg
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    assert.equal(nextCode, DENYSOFT)
    assert.equal(nextMsg, 'error validating email address')
  })

  it('calls next() without crashing when relaying and transaction is absent', async function () {
    this.connection.relaying = true
    this.plugin.get_qmd_response = async () => {
      throw new Error('connect failed')
    }

    let nextCalled = false
    let nextCode
    await this.plugin.hook_rcpt(
      (code) => {
        nextCalled = true
        nextCode = code
      },
      this.connection,
      [new Address('<user@example.com>')],
    )

    // do_relaying returns next() with no args when transaction is absent
    assert.equal(nextCalled, true)
    assert.equal(nextCode, undefined)
  })
})
