import * as qmd from 'haraka-plugin-qmail-deliverable'

const response: Promise<[number | undefined, string] | undefined> = qmd.get_qmd_response({}, {})
const decoded: [number | undefined, string] = qmd.decode_qmd_response({}, 'f1')
const split: boolean = qmd.is_split({}, 'lmtp', 'lmtp://127.0.0.1')

const hooks: Array<(...args: any[]) => unknown> = [
  qmd.register,
  qmd.check_mail_from,
  qmd.hook_rcpt,
  qmd.hook_queue,
  qmd.hook_get_mx,
]

// @ts-expect-error hexnum is a string
qmd.decode_qmd_response({}, 0xf1)

export { response, decoded, split, hooks }
