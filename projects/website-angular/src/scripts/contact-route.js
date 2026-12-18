/**
 * The help-desk message a reader can send from a search that found nothing.
 *
 * One of two ways a message reaches the help desk. This route came first,
 * while ContentService's /contact was Java's and took only an hCaptcha token;
 * content-node's /contact, which replaced it, takes a Turnstile token instead
 * of hCaptcha's (as `cf-turnstile-response`, among Java's form fields,
 * answering in Java's envelope). The search page's form posts here, as JSON; the ORCID "let us
 * know" form reads the sitekey from GET /contact here and posts its message to
 * ContentService's /contact. Here the reader proves they are a person with
 * Cloudflare Turnstile, as for the site's other checks, and the message is
 * handed on: to Amazon SES, signed by the host's or container's
 * role, when CONTACT_SES_REGION names a region; otherwise to the local mail
 * transfer agent, sendmail. The site's image has no sendmail, so a deployment
 * served by the image sends through SES (spec 032 T031).
 *
 *   GET  /contact  -> 200 { sitekey }, or 503 when this deployment cannot send.
 *   POST /contact  { contactName?, mailAddress, subject, message, token }
 *                  -> 200 { sent: true }
 *                     400 a field is missing or malformed
 *                     403 the Turnstile token was refused
 *                     429 too many messages from this address (Retry-After)
 *                     502 the mail could not be handed on
 *                     503 this deployment cannot send
 *
 * Every message is checked: unlike the answer gate there is no switch to turn
 * it off, since an unchecked form that sends mail is a relay for spam.
 *
 * Where mail goes and whom it is from are settings, not code: CONTACT_TO and
 * CONTACT_FROM, and CONTACT_SES_REGION for the way it goes. Without the first
 * two, with a region that is no region, or without Turnstile's keys, the route
 * says it cannot send rather than sending unchecked or nowhere.
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const express = require('express');
const gate = require('./human-gate.js');
const { clientKey, makeLimiter } = require('./search-answer-proxy.js');

// The same rule the form's field uses.
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const MAX = { contactName: 100, mailAddress: 254, subject: 200, message: 10_000 };

/** Few messages per sender: a reader writes once, a script writes many. */
const contactLimiter = makeLimiter(
  [
    { windowMs: 60_000, max: 3 },
    { windowMs: 3_600_000, max: 10 },
  ],
  { windowMs: 3_600_000, max: 200 }
);

/** An AWS region's name: us-east-1, eu-west-2 and the like (as content-node's). */
const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;

function settings(env = process.env) {
  return {
    to: (env.CONTACT_TO || '').trim(),
    from: (env.CONTACT_FROM || '').trim(),
    sesRegion: (env.CONTACT_SES_REGION || '').trim(),
  };
}

function canSend(env = process.env) {
  const { to, from, sesRegion } = settings(env);
  if (sesRegion && !REGION.test(sesRegion)) return false;
  return Boolean(to && from && gate.TURNSTILE_SITEKEY && gate.TURNSTILE_CONFIGURED);
}

/** A header value with no way to start another header. */
function oneLine(value) {
  return String(value)
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

/**
 * RFC 2047, for a subject that is not plain ASCII: encoded words short enough
 * that even the first, after "Subject: ", keeps to 78 characters, folded onto
 * lines of their own, never splitting a character.
 */
function encodeHeader(value) {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const words = [];
  let chunk = '';
  for (const char of value) {
    if (Buffer.byteLength(chunk + char, 'utf8') > 42) {
      words.push(chunk);
      chunk = '';
    }
    chunk += char;
  }
  if (chunk) words.push(chunk);
  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`)
    .join('\n ');
}

const hex = (byte) => `=${byte.toString(16).toUpperCase().padStart(2, '0')}`;

/**
 * Quoted-printable (RFC 2045), so a long paragraph is not broken by the MTA at
 * 998 characters: lines soft-wrapped at 76, anything but printable ASCII
 * escaped.
 */
function quotedPrintable(text) {
  return text
    .split('\n')
    .map((line) => {
      const bytes = [...Buffer.from(line, 'utf8')];
      let encoded = bytes
        .map((byte, index) => {
          const last = index === bytes.length - 1;
          const printable = byte >= 33 && byte <= 126 && byte !== 61;
          // White space is kept, except at a line's end, where transit strips it.
          const space = (byte === 32 || byte === 9) && !last;
          return printable || space ? String.fromCharCode(byte) : hex(byte);
        })
        .join('');
      const out = [];
      while (encoded.length > 76) {
        // Never cut an escape in two.
        let cut = 75;
        const escape = encoded.lastIndexOf('=', cut - 1);
        if (escape > cut - 3) cut = escape;
        out.push(`${encoded.slice(0, cut)}=`);
        encoded = encoded.slice(cut);
      }
      out.push(encoded);
      return out.join('\n');
    })
    .join('\n');
}

/** The whole message, headers and body, as the MTA reads it. */
function compose({ to, from, contactName, mailAddress, subject, message }) {
  return [
    `From: Reactome website <${from}>`,
    `To: ${to}`,
    `Reply-To: ${mailAddress}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    quotedPrintable(
      [
        message.replace(/\r\n?/g, '\n'),
        '',
        '--',
        `Sent from the website's search page by ${contactName ? `${contactName} <${mailAddress}>` : mailAddress}.`,
      ].join('\n')
    ),
    '',
  ].join('\n');
}

/**
 * Hands a composed message to sendmail. `-t` takes the recipients from the
 * headers, `-i` keeps a line of a lone "." from ending the message early.
 */
function sendmail(raw, from, sendmailPath = '/usr/sbin/sendmail', timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(sendmailPath, ['-t', '-i', '-f', from], {
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    let stderr = '';
    const fail = (error) => {
      clearTimeout(timer);
      reject(error);
    };
    // A sendmail that never finishes must not hold the request, or the child.
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`sendmail did not finish in ${timeoutMs} ms`));
    }, timeoutMs);
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', fail);
    child.on('close', (code) => {
      clearTimeout(timer);
      // Sent only when it was also all read: a sendmail that exits 0 before
      // reading the whole message has not sent it, and whether its EPIPE or
      // its exit is heard first is a race.
      if (code !== 0) reject(new Error(`sendmail exited ${code}: ${stderr.trim()}`));
      else if (!child.stdin.writableFinished)
        reject(new Error('sendmail exited before reading the whole message'));
      else resolve();
    });
    // Unheard, a sendmail that exits before reading all of this (EPIPE) would
    // be an uncaught error, and take the whole server down with it.
    child.stdin.on('error', fail);
    child.stdin.end(raw);
  });
}

/** A message to SES gets this long in all before the route gives up on it. */
const SES_SEND_TIMEOUT_MS = 15_000;

/**
 * One attempt, never retried: an answer that comes late may still have been
 * sent, and a retry would send the message twice. Exported so a spec holds it.
 */
function sesClientConfig(region) {
  return {
    region,
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 5_000, requestTimeout: 10_000 },
  };
}

/** One SES client per region, kept: its credentials are cached between messages. */
const sesClients = new Map();
function sesClientFor(region) {
  let client = sesClients.get(region);
  if (!client) {
    // Loaded only when wanted: a deployment that sends through sendmail never
    // needs the SDK.
    const { SESv2Client } = require('@aws-sdk/client-sesv2');
    // One attempt, never retried: an answer that comes late may still have
    // been sent, and a retry would send the message twice. Credentials are
    // the SDK's default chain's: the instance's role, on the host or in a
    // container on its network.
    client = new SESv2Client(sesClientConfig(region));
    sesClients.set(region, client);
  }
  return client;
}

/**
 * Hands a composed message to Amazon SES (SendEmail, v2) as it is: the same
 * headers and body sendmail is given, its lines ended CRLF as SMTP carries
 * them. `from` is the sending identity, as sendmail's `-f`; the recipients
 * are CONTACT_TO's addresses, those of the message's To header, as
 * sendmail's `-t` reads them.
 */
async function sesSend(raw, from, to, client, timeoutMs = SES_SEND_TIMEOUT_MS) {
  const { SendEmailCommand } = require('@aws-sdk/client-sesv2');
  const recipients = to
    .split(',')
    .map((address) => address.trim())
    .filter(Boolean);
  await client.send(
    new SendEmailCommand({
      FromEmailAddress: from,
      Destination: { ToAddresses: recipients },
      Content: { Raw: { Data: Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8') } },
    }),
    { abortSignal: AbortSignal.timeout(timeoutMs) }
  );
}

/** What was sent, checked and trimmed; or the reason it cannot be sent. */
function readMessage(body) {
  const field = (name) => (typeof body?.[name] === 'string' ? body[name] : '');
  const contactName = oneLine(field('contactName'));
  const mailAddress = field('mailAddress').trim();
  // Cut, not refused: the search page writes this subject itself, read-only,
  // from the query, so a reader with a long query could otherwise never send.
  // By code point, so a character outside the BMP is never split in two.
  const subject = Array.from(oneLine(field('subject')))
    .slice(0, MAX.subject)
    .join('')
    .trimEnd();
  const message = field('message');
  const token = field('token');
  if (!mailAddress || mailAddress.length > MAX.mailAddress || !EMAIL.test(mailAddress)) {
    return { error: 'A valid email address is required' };
  }
  if (!message.trim()) return { error: 'A message is required' };
  if (message.length > MAX.message) return { error: 'The message is too long' };
  if (contactName.length > MAX.contactName) return { error: 'The name is too long' };
  if (!token) return { error: 'Verification is required' };
  return {
    contactName,
    mailAddress,
    subject: subject || 'Message from the Reactome website',
    message,
    token,
  };
}

function mountContactRoute(
  app,
  {
    route = '/contact',
    verify = (token, remoteip) => gate.verifyCaptcha(token, fetch, remoteip),
    // How a message is handed on; by default as the settings say (deliver).
    send,
    sesClient = sesClientFor,
    sendmailPath = '/usr/sbin/sendmail',
    env = process.env,
  } = {}
) {
  const deliver = (raw, from, to) => {
    if (send) return send(raw, from, to);
    const { sesRegion } = settings(env);
    return sesRegion
      ? sesSend(raw, from, to, sesClient(sesRegion))
      : sendmail(raw, from, sendmailPath);
  };

  // Ready only if the message has somewhere to go: SES, a stand-in, or a
  // sendmail that is there. Without it (the site's image has none) the form is
  // not offered, rather than each reader solving the check to be told 502.
  const ready = () => {
    if (!canSend(env)) return false;
    if (send || settings(env).sesRegion) return true;
    try {
      fs.accessSync(sendmailPath, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };

  app.get(route, (_req, res) => {
    if (!ready()) {
      res.status(503).json({ detail: 'Messages cannot be sent from this deployment' });
      return;
    }
    res.json({ sitekey: gate.TURNSTILE_SITEKEY });
  });

  // Room for MAX.message in any script: 10,000 characters at up to 4 bytes of
  // UTF-8 each, and the other fields. 16kb refused a long CJK message before
  // its length was ever checked.
  app.post(route, express.json({ limit: '64kb' }), async (req, res) => {
    if (!ready()) {
      res.status(503).json({ detail: 'Messages cannot be sent from this deployment' });
      return;
    }
    const read = readMessage(req.body);
    if (read.error) {
      res.status(400).json({ detail: read.error });
      return;
    }
    const key = clientKey(req);
    const wait = contactLimiter.reserve(key);
    if (wait) {
      res.set('Retry-After', String(wait)).status(429).json({ detail: 'Too many messages' });
      return;
    }
    // Added to the shared total only once checked: a refused token spends
    // only its sender's budget, so unverified calls cannot use up the total
    // and close the form for everyone.
    const verified = await verify(read.token, net.isIP(key) ? key : '');
    if (verified) contactLimiter.countShared();
    if (!verified) {
      res.status(403).json({ detail: 'Verification failed' });
      return;
    }
    const { to, from } = settings(env);
    try {
      await deliver(compose({ ...read, to, from }), from, to);
    } catch (error) {
      console.error('Contact message could not be handed on', error);
      res.status(502).json({ detail: 'The message could not be sent' });
      return;
    }
    res.json({ sent: true });
  });

  // A body that cannot be read -- not JSON, or past the limit -- answered in
  // the route's own shape. Express's default handler sent an HTML page with
  // the stack trace in it.
  app.use(route, (error, _req, res, next) => {
    if (res.headersSent || !error?.type?.startsWith?.('entity.')) return next(error);
    const tooLarge = error.type === 'entity.too.large';
    res
      .status(tooLarge ? 413 : 400)
      .json({ detail: tooLarge ? 'The message is too long' : 'The message could not be read' });
  });
}

module.exports = {
  mountContactRoute,
  compose,
  readMessage,
  sendmail,
  sesClientConfig,
  sesSend,
  SES_SEND_TIMEOUT_MS,
  // Test-only: the counters are process-wide, so a spec needs to start clean.
  __resetLimits: () => contactLimiter.reset(),
};
