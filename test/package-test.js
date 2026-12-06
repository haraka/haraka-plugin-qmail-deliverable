import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { describe, it } from 'node:test'

const require = createRequire(import.meta.url)

describe('package entry', () => {
  it('import() exposes the plugin', async () => {
    const plugin = await import('haraka-plugin-qmail-deliverable')
    assert.equal(typeof plugin.register, 'function')
    assert.equal(typeof plugin.decode_qmd_response, 'function')
  })

  it('require() returns the same module, as plugin loaders do', async () => {
    const plugin = require('haraka-plugin-qmail-deliverable')
    const esm = await import('haraka-plugin-qmail-deliverable')
    assert.equal(plugin.decode_qmd_response, esm.decode_qmd_response)
  })

  it('rejects deep imports', async () => {
    await assert.rejects(import('haraka-plugin-qmail-deliverable/config/qmail-deliverable.ini'), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    })
  })
})
