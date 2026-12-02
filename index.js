/**
 * Host half of dsh-md-zh-translate.
 *
 * Two exact POST routes carry the work the browser half cannot do itself:
 *
 * - `POST /dsh-md-zh-translate/source` reads one document through the Host
 *   filesystem, so a relative or absolute path resolves and decodes the same
 *   way every other Host read does.
 * - `POST /dsh-md-zh-translate/translate` translates one fragment through
 *   `ctx.translator`, the Host's machine-translation service. The provider is
 *   whatever that service is configured with (Bing by default); the plugin adds
 *   no provider of its own and makes no other network request.
 *
 * Both answer JSON: `{ ok: true, ... }` or `{ ok: false, code, message }`, so
 * the browser half can show a reason instead of a bare status code. The routes
 * are request handlers rather than resources because a resource route only
 * answers GET/HEAD and never reads a request body.
 */

/** The browser carrier is the only hard dependency: without it there is no page to serve. */
export const inject = ['webServer']

const SOURCE_PATH = '/dsh-md-zh-translate/source'
const TRANSLATE_PATH = '/dsh-md-zh-translate/translate'
/** Refuse documents past this size instead of buffering them in the Host process. */
const MAX_SOURCE_BYTES = 4 * 1024 * 1024
/** Cap for one JSON request body; a translation fragment is far smaller. */
const MAX_BODY_BYTES = 1024 * 1024
/** Providers the translator service accepts; anything else falls back to the configured one. */
const PROVIDERS = ['google', 'bing', 'deepseek-account', 'deepseek-official']

/**
 * Send one JSON response.
 * @param response - the server response.
 * @param status - HTTP status.
 * @param value - JSON body.
 */
function sendJson(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  response.end(body)
}

/**
 * One failed response.
 * @param response - the server response.
 * @param status - HTTP status.
 * @param code - stable machine-readable reason.
 * @param message - text the page may show.
 */
function fail(response, status, code, message) {
  sendJson(response, status, { ok: false, code, message })
}

/**
 * Collect and parse a JSON request body.
 * @param request - the incoming request.
 * @returns the parsed object.
 */
function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        request.destroy()
        reject(new Error('request body is too large'))
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(parsed !== null && typeof parsed === 'object' ? parsed : {})
      } catch (error) {
        reject(error)
      }
    })
    request.on('error', reject)
  })
}

/**
 * Describe a failure without exposing the submitted text.
 * @param error - anything thrown by a Host service.
 * @returns `code: message` when both exist.
 */
function messageOf(error) {
  if (error === null || typeof error !== 'object') return String(error)
  const code = typeof error.code === 'string' ? error.code : ''
  const message = typeof error.message === 'string' ? error.message : ''
  return [code, message].filter(part => part !== '').join(': ') || 'unknown failure'
}

/**
 * Split text into request-sized pieces at natural boundaries, keeping every
 * separator inside the piece it precedes, so joining the translations returns
 * the original spacing.
 * @param text - the fragment to split.
 * @param limit - maximum UTF-16 code units per piece.
 * @returns the pieces in order.
 */
function splitForLimit(text, limit) {
  if (text.length <= limit) return [text]
  const parts = []
  let rest = text
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    let cut = window.lastIndexOf('\n\n')
    if (cut < limit * 0.4) cut = window.lastIndexOf('\n')
    if (cut < limit * 0.4) cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('\u3002'), window.lastIndexOf('\uff01'), window.lastIndexOf('\uff1f'))
    if (cut < limit * 0.4) cut = window.lastIndexOf(' ')
    if (cut < limit * 0.4) cut = limit - 1
    parts.push(rest.slice(0, cut + 1))
    rest = rest.slice(cut + 1)
  }
  if (rest !== '') parts.push(rest)
  return parts
}

/**
 * Whether a request comes from our own page rather than a foreign web origin.
 *
 * A browser always sends `Origin` for a POST, so requiring it to match the Host
 * header (or to be the Desktop shell's own scheme) keeps another site from
 * reading local files through this route; command-line callers send no Origin
 * and are local clients by definition. The response is JSON, so a foreign origin
 * would also fail CORS, but the request itself must not run.
 * @param request - the incoming request.
 * @returns true when the request may proceed.
 */
function admitted(request) {
  const origin = request.headers.origin
  if (origin === undefined) return true
  if (origin.startsWith('dsh-app://')) return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

/**
 * Register the two routes that serve the translation tab.
 * @param ctx - Host context carrying the web server.
 */
export function apply(ctx) {
  /**
   * Read one document by path.
   * @param request - `{ path }`.
   * @param response - the server response.
   */
  const readSource = async (request, response) => {
    if (!admitted(request)) {
      fail(response, 403, 'FORBIDDEN', 'This route is only available to the DeepSeek Harness page.')
      return
    }
    if (request.method !== 'POST') {
      fail(response, 405, 'METHOD_NOT_ALLOWED', 'Use POST with a JSON body.')
      return
    }
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      fail(response, 400, 'INVALID_REQUEST', messageOf(error))
      return
    }
    const path = typeof body.path === 'string' ? body.path.trim() : ''
    if (path === '') {
      fail(response, 400, 'INVALID_REQUEST', 'path must be a non-empty string.')
      return
    }
    const fs = ctx.get('fs')
    if (fs === undefined) {
      fail(response, 503, 'FS_UNAVAILABLE', 'This Host mounts no filesystem service.')
      return
    }
    try {
      const target = await fs.resolve(path)
      const info = await fs.stat(target)
      if (info === undefined) {
        fail(response, 404, 'FILE_NOT_FOUND', `No file at ${path}.`)
        return
      }
      if (info.type !== 'file') {
        fail(response, 400, 'NOT_A_FILE', `${path} is not a regular file.`)
        return
      }
      const size = typeof info.size === 'number' ? info.size : undefined
      if (size !== undefined && size > MAX_SOURCE_BYTES) {
        fail(response, 413, 'FILE_TOO_LARGE', `This file is larger than the ${Math.round(MAX_SOURCE_BYTES / 1024 / 1024)} MiB translation limit.`)
        return
      }
      const text = await fs.readText(target)
      sendJson(response, 200, { ok: true, text })
    } catch (error) {
      fail(response, 400, 'READ_FAILED', messageOf(error))
    }
  }

  /**
   * Translate one fragment through the translation service.
   * @param request - `{ text, targetLanguage?, sourceLanguage?, provider?, sessionId? }`.
   * @param response - the server response.
   */
  const translate = async (request, response) => {
    if (!admitted(request)) {
      fail(response, 403, 'FORBIDDEN', 'This route is only available to the DeepSeek Harness page.')
      return
    }
    if (request.method !== 'POST') {
      fail(response, 405, 'METHOD_NOT_ALLOWED', 'Use POST with a JSON body.')
      return
    }
    let body
    try {
      body = await readJsonBody(request)
    } catch (error) {
      fail(response, 400, 'INVALID_REQUEST', messageOf(error))
      return
    }
    const text = typeof body.text === 'string' ? body.text : ''
    if (text.trim() === '') {
      sendJson(response, 200, { ok: true, text: '', provider: null })
      return
    }
    const translator = ctx.get('translator')
    if (translator === undefined) {
      fail(response, 503, 'TRANSLATION_UNAVAILABLE', 'This Host mounts no translation service. Enable the translator plugin in this profile.')
      return
    }
    const targetLanguage = typeof body.targetLanguage === 'string' && body.targetLanguage !== '' ? body.targetLanguage : 'zh'
    const sourceLanguage = typeof body.sourceLanguage === 'string' && body.sourceLanguage !== '' ? body.sourceLanguage : undefined
    const provider = PROVIDERS.includes(body.provider) ? body.provider : undefined
    const sessionId = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
    const reported = Number.isFinite(translator.maxTextChars) ? translator.maxTextChars : 4000
    const limit = Math.max(200, reported - 120)
    const abort = new AbortController()
    let finished = false
    response.on('close', () => {
      if (!finished) abort.abort()
    })
    const reply = (status, value) => {
      finished = true
      sendJson(response, status, value)
    }
    try {
      let usedProvider = null
      const translated = []
      for (const piece of splitForLimit(text, limit)) {
        const spec = translator.resolve({
          text: piece,
          targetLanguage,
          ...(sourceLanguage === undefined ? {} : { sourceLanguage }),
          ...(provider === undefined ? {} : { provider }),
          ...(sessionId === undefined ? {} : { sessionId }),
        })
        usedProvider = spec.provider
        translated.push(await translator.translate(spec, abort.signal))
      }
      reply(200, { ok: true, text: translated.join(''), provider: usedProvider })
    } catch (error) {
      if (abort.signal.aborted) {
        reply(499, { ok: false, code: 'CANCELLED', message: 'The page cancelled this request.' })
        return
      }
      reply(502, { ok: false, code: 'TRANSLATION_FAILED', message: messageOf(error) })
    }
  }

  /**
   * Route one request to its handler.
   * @param handler - the route body.
   * @returns the route handler.
   */
  const route = handler => (request, response) => {
    handler(request, response).catch((error) => {
      if (response.writableEnded) return
      fail(response, 500, 'HANDLER_FAILED', messageOf(error))
    })
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: SOURCE_PATH, handler: route(readSource),
  }), 'md-zh-translate: source route')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: TRANSLATE_PATH, handler: route(translate),
  }), 'md-zh-translate: translate route')
}
