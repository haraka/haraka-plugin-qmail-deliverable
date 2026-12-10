# haraka-plugin-qmail-deliverable

[![Test][ci-img]][ci-url] [![Cover][cov-img]][cov-url] [![Qlty][qlty-img]][qlty-url]

A client for checking the deliverability of an email address against the [qmail-deliverabled](http://search.cpan.org/dist/Qmail-Deliverable/) daemon.

On incoming messages (relaying=false), validate the RCPT TO address.

## Configuration

The host and port that qmail-deliverabled is listening on can be set in `config/qmail-deliverable.ini`

- `host` (Default: localhost)
- `port` (Default: 8998)
- `check_mail_from`= (Default: true)

When `check_mail_from` is enabled, the MAIL FROM address is checked for deliverability. If the sender is verified as local, `transaction.notes.local_sender` is set to the sender's **domain** (e.g. `example.com`). The presence of that note (truthy) is the "deliverable" signal; the value itself is the matching domain, which lets downstream code drive per-domain routing decisions.

### Fine control of MX routing

MX routing for individual domains can be set by defining `queue` and `next_hop`.

- `queue`: a queue plugin (smtp_forward, qmail-queue, lmtp), or lmtp. When `queue=lmtp`, if qmail-deliverable reports that the destination address is a mailbox (ie, not email list, forward, alias, etc.), then this plugin will configure the next_hop to be `lmtp://$host/` and will set up that route (via the outbound `route` hook, or `get_mx()` on a Haraka without it) so that outbound delivers the message to the mailbox via LMTP.

- `next_hop`: a URL. Examples: `smtp://mx.example.com` and `lmtp://int.mx.example.com:24`. This plugin uses next_hop to direct messages to local mailboxes via LMTP. If the LMTP server (dovecot, in my case) is not the same host that is running qmail-deliverabled, set next_hop accordingly.

- `split`: what to do when the recipients of one message have different destinations (eg, an alias delivered by smtp_forward and a mailbox delivered by LMTP). By default, the message is handed to outbound, which delivers it to the MX of each recipient domain. With `split=defer`, the recipient that would split the message is deferred, and the sender retries it in a message of its own. A domain without its own `split` uses the one in [main].

## Per-domain Configuration

Domains can have their own configuration. The defaults are the same, so only the differences
needs to be declared. Example:

```ini
[example.com]
host=192.168.0.1

[example2.com]
host=192.168.0.2
```

You can also configure per-domain `queue` and `next_hop` settings to steer delivery. Example:

```ini
[example.com]
# deliver to a remote LMTP server
queue=lmtp
next_hop=lmtp://192.168.0.10:24

[example2.com]
# send via an outbound relay
queue=smtp_forward
next_hop=smtp://mx-backend.example.com:25
```

<!-- leave these buried at the bottom of the document -->

[ci-img]: https://github.com/haraka/haraka-plugin-qmail-deliverable/actions/workflows/ci.yml/badge.svg
[ci-url]: https://github.com/haraka/haraka-plugin-qmail-deliverable/actions/workflows/ci.yml
[cov-img]: https://codecov.io/github/haraka/haraka-plugin-qmail-deliverable/coverage.svg
[cov-url]: https://codecov.io/github/haraka/haraka-plugin-qmail-deliverable
[qlty-img]: https://qlty.sh/gh/haraka/projects/haraka-plugin-qmail-deliverable/maintainability.svg
[qlty-url]: https://qlty.sh/gh/haraka/projects/haraka-plugin-qmail-deliverable
