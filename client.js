/**
 * Browser half of dsh-md-zh-translate.
 *
 * Adds one action to the document preview's header row: "中文", which appears
 * only for Markdown files and opens a right-Sidebar tab showing the document
 * translated into Chinese. The tab reads the file and requests translations
 * through the two Host routes this package serves, then renders the result with
 * a small Markdown renderer that never injects HTML.
 */
window.__ModuleLoader__.load({
  id: 'dsh-md-zh-translate',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace these dictionaries occupy. */
    const NS = 'mdZhTranslate'
    /** This implementation's identity in the tab system, and the body's slot key. */
    const TAB_ID = 'dsh-md-zh-translate/tab'
    /** The tab kind the header action opens. */
    const TAB_KIND = 'markdown-zh'
    /** The header-action cell. */
    const ACTION_ID = 'md-zh-translate'
    const SOURCE_ENDPOINT = 'dsh-md-zh-translate/source'
    const TRANSLATE_ENDPOINT = 'dsh-md-zh-translate/translate'
    const TARGET_LANGUAGE = 'zh'
    /** UTF-16 characters per translation request; a long document becomes several sequential requests. */
    const CHUNK_CHARS = 2400
    /** Deadline for one Host request, so a stalled answer cannot strand the tab. */
    const REQUEST_TIMEOUT_MS = 60000
    /** Longest line handed to the inline parser; longer lines are clipped to keep rendering linear. */
    const MAX_INLINE_CHARS = 4000
    /** Deepest nested blockquote rendered; deeper content renders as text instead of recursing. */
    const MAX_QUOTE_DEPTH = 12
    /** Longest source rendered when the file is already Chinese; the rest is reported as truncated. */
    const MAX_PLAIN_CHARS = 200000
    const MARKDOWN_SUFFIXES = ['.md', '.markdown', '.mdown', '.mkd', '.mdwn', '.mdx']
    const FILE_PREFIX = 'dsh-resource://file/'

    const en = {
      actionLabel: '中文',
      actionAria: 'Translate this Markdown document into Chinese (the text is sent to the configured translation service)',
      tabTitle: 'Chinese translation',
      tabTitleNamed: 'Chinese · {name}',
      reading: 'Reading the document…',
      translating: 'Translating {done}/{total}…',
      translatedBy: 'Translated by {provider}. Machine translation, for reference only.',
      retry: 'Retry',
      retryAll: 'Retry from start',
      retranslate: 'Translate again',
      emptyFile: 'This file is empty.',
      alreadyChinese: 'This document already looks Chinese, so nothing was sent for translation.',
      truncated: 'The rest of this file is not shown here.',
      stop: 'Stop',
      cancelled: 'Translation stopped.',
      missingPath: 'This tab carries no file path.',
      readFailed: 'Could not read the file: {message}',
      translateFailed: 'Translation failed: {message}',
      partialFailed: 'Translation stopped: {message}',
      unknownFailure: 'unknown failure',
      errNotFound: 'The file is no longer there.',
      errNotFile: 'This path is not a regular file.',
      errTooLarge: 'This file is larger than the translation size limit.',
      errNoFs: 'This Host mounts no filesystem service.',
      errNoService: 'This profile enables no translation service.',
      errForbidden: 'The request was refused.',
      errCancelled: 'The request was cancelled.',
      errInvalid: 'The request was not understood.',
      imageFallback: '[image]',
      imageNamed: '[image: {alt}]',
    }

    const zh = {
      actionLabel: '中文',
      actionAria: '将此 Markdown 文档翻译为中文（正文会发送到已配置的翻译服务）',
      tabTitle: '中文翻译',
      tabTitleNamed: '中文 · {name}',
      reading: '正在读取文档…',
      translating: '正在翻译 {done}/{total}…',
      translatedBy: '由 {provider} 翻译，机翻结果仅供参考。',
      retry: '重试',
      retryAll: '从头重试',
      retranslate: '重新翻译',
      emptyFile: '文件为空。',
      alreadyChinese: '这份文档看起来已是中文，未发送翻译请求。',
      truncated: '文件其余部分未在此显示。',
      stop: '停止',
      cancelled: '已停止翻译。',
      missingPath: '此标签页没有文件路径。',
      readFailed: '读取文件失败：{message}',
      translateFailed: '翻译失败：{message}',
      partialFailed: '翻译中断：{message}',
      unknownFailure: '未知错误',
      errNotFound: '文件已不存在。',
      errNotFile: '该路径不是普通文件。',
      errTooLarge: '文件超过翻译大小上限。',
      errNoFs: '主机没有挂载文件系统服务。',
      errNoService: '当前配置未启用翻译服务。',
      errForbidden: '请求被拒绝。',
      errCancelled: '请求已取消。',
      errInvalid: '请求无法识别。',
      imageFallback: '[图片]',
      imageNamed: '[图片：{alt}]',
    }

    // ---------------------------------------------------------------- paths

    /**
     * Component-encode one address segment, keeping `:` for Windows drives.
     * @param segment - one path or id segment.
     * @returns the encoded segment.
     */
    function encodeSegment(segment) {
      return encodeURIComponent(segment).replace(/%3A/gi, ':')
    }

    /**
     * Build the `dsh-resource://file/session/…` address of one file.
     * @param sessionId - the Session whose workspace resolves the path.
     * @param path - absolute or workspace-relative path.
     * @returns the address.
     */
    function sessionFileAddress(sessionId, path) {
      const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      const encoded = normalized.split('/').map(encodeSegment).join('/')
      return `${FILE_PREFIX}session/${encodeSegment(sessionId)}/${encoded}`
    }

    /**
     * Read a `file` address back into its scope and path.
     * @param address - a `dsh-resource://file/…` address.
     * @returns the parts, or undefined for anything else.
     */
    function parseFileAddress(address) {
      if (typeof address !== 'string' || !address.startsWith(FILE_PREFIX)) return undefined
      const end = address.search(/[?#]/)
      const body = address.slice(FILE_PREFIX.length, end === -1 ? undefined : end)
      const segments = body.split('/')
      const scope = segments.shift()
      try {
        if (scope === 'session') {
          const id = segments.shift()
          if (id === undefined || id === '' || segments.length === 0) return undefined
          const path = segments.map(decodeURIComponent).join('/')
          // A workspace-root address names a directory, which this tab cannot translate.
          if (path === '') return undefined
          return { scope, sessionId: decodeURIComponent(id), path }
        }
        if (scope === 'absolute') {
          const unc = segments[0] === '' && segments.length > 1
          const decoded = (unc ? segments.slice(1) : segments).map(decodeURIComponent)
          if (decoded.length === 0 || decoded[0] === '') return undefined
          if (unc) return { scope, path: `//${decoded.join('/')}` }
          return { scope, path: /^[A-Za-z]:$/.test(decoded[0]) ? decoded.join('/') : `/${decoded.join('/')}` }
        }
      } catch {
        return undefined
      }
      return undefined
    }

    /**
     * The final path component.
     * @param path - any file path.
     * @returns the file name.
     */
    function fileNameOf(path) {
      const normalized = String(path).replace(/\\/g, '/')
      const index = normalized.lastIndexOf('/')
      return index === -1 ? normalized : normalized.slice(index + 1)
    }

    /**
     * The directory part, with its trailing `/`.
     * @param path - any file path.
     * @returns the directory, or an empty string.
     */
    function directoryOf(path) {
      const normalized = String(path).replace(/\\/g, '/')
      const index = normalized.lastIndexOf('/')
      return index === -1 ? '' : normalized.slice(0, index + 1)
    }

    /**
     * Whether a path names a Markdown document.
     * @param path - a file path.
     * @returns true for the Markdown suffixes this action handles.
     */
    function isMarkdownPath(path) {
      const name = fileNameOf(path).toLowerCase()
      return MARKDOWN_SUFFIXES.some(suffix => name.endsWith(suffix))
    }

    // ----------------------------------------------------------------- http

    /**
     * Resolve one plugin route against the page's own base, so a deployment
     * prefix or the Desktop shell's own origin keeps working.
     * @param path - plugin-relative route path.
     * @returns the absolute URL.
     */
    function endpointUrl(path) {
      return new URL(path, document.baseURI).href
    }

    /**
     * Describe a thrown fetch or Host failure for display.
     * @param error - anything thrown.
     * @returns a short message.
     */
    function messageOf(error) {
      if (error === null || typeof error !== 'object') return String(error)
      const message = typeof error.message === 'string' ? error.message : ''
      return message === '' ? 'unknown failure' : message
    }

    /** Host failure codes with a localized sentence of their own. */
    const ERROR_KEYS = {
      FILE_NOT_FOUND: 'errNotFound',
      NOT_A_FILE: 'errNotFile',
      FILE_TOO_LARGE: 'errTooLarge',
      FS_UNAVAILABLE: 'errNoFs',
      TRANSLATION_UNAVAILABLE: 'errNoService',
      FORBIDDEN: 'errForbidden',
      CANCELLED: 'errCancelled',
      INVALID_REQUEST: 'errInvalid',
      METHOD_NOT_ALLOWED: 'errInvalid',
    }

    /**
     * Turn a failure into a bare reason the caller can wrap in its own sentence.
     * @param translate - namespace-bound translate.
     * @param error - anything thrown.
     * @returns the localized sentence for a known code, else the Host's own text.
     */
    function errorText(translate, error) {
      const code = error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
      const key = code === '' ? undefined : ERROR_KEYS[code]
      if (key !== undefined) return translate(key)
      const message = messageOf(error)
      return message === 'unknown failure' ? translate('unknownFailure') : message
    }

    /**
     * POST one JSON body to a plugin route and unwrap its JSON answer.
     *
     * A stalled Host answer must not strand the tab, so every request has its
     * own deadline; the caller's signal still cancels first, and cancellation
     * stays distinguishable from a timeout.
     * @param path - plugin-relative route path.
     * @param body - request body.
     * @param signal - cancellation.
     * @returns the parsed success payload.
     */
    async function postJson(path, body, signal) {
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, REQUEST_TIMEOUT_MS)
      const relay = () => controller.abort()
      if (signal !== undefined) {
        if (signal.aborted) controller.abort()
        else signal.addEventListener('abort', relay)
      }
      try {
        const response = await fetch(endpointUrl(path), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        let payload
        try {
          payload = await response.json()
        } catch {
          payload = undefined
        }
        if (payload === undefined) throw new Error(`HTTP ${response.status}`)
        if (!response.ok || payload.ok !== true) {
          const code = typeof payload.code === 'string' ? payload.code : ''
          const message = typeof payload.message === 'string' && payload.message !== '' ? payload.message : `HTTP ${response.status}`
          const error = new Error(message)
          error.code = code
          throw error
        }
        return payload
      } catch (error) {
        if (timedOut) throw new Error(`no answer within ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s`)
        throw error
      } finally {
        clearTimeout(timer)
        if (signal !== undefined) signal.removeEventListener('abort', relay)
      }
    }

    // ------------------------------------------------------------- markdown

    /** One inline token; named groups keep the alternatives readable. */
    const INLINE_PATTERN = /(`[^`\n]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*\n]+\*|_[^_\n]+_|~~[^~]+~~|!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|<https?:\/\/[^>\s]+>)/g

    /**
     * Resolve one Markdown image destination into a URL the page can load.
     * @param base - the page base URI.
     * @param documentPath - absolute path of the document being read.
     * @param destination - authored destination, possibly encoded.
     * @returns the image URL, or undefined when the destination is not local and not remote.
     */
    function imageUrl(base, documentPath, destination) {
      const suffix = destination.search(/[?#]/)
      let path
      try {
        path = decodeURIComponent(suffix === -1 ? destination : destination.slice(0, suffix))
      } catch {
        return undefined
      }
      if (path === '') return undefined
      if (/^https?:\/\//i.test(path)) return path
      if (/^[A-Za-z][A-Za-z\d+.-]*:/i.test(path) && !/^[A-Za-z]:[\\/]/.test(path)) return undefined
      if (!/^(?:[A-Za-z]:[\\/]|\/)/.test(path)) {
        if (documentPath === undefined) return undefined
        path = directoryOf(documentPath) + path
      }
      if (!/^(?:[A-Za-z]:[\\/]|\/)/.test(path)) return undefined
      try {
        return new URL(`api/file?path=${encodeURIComponent(path)}`, base).href
      } catch {
        return undefined
      }
    }

    /**
     * Whether a link destination may be handed to a click in this page.
     *
     * A document is untrusted input: a `javascript:` or `data:` destination must
     * not become a live link in the application's own origin. Only ordinary web
     * schemes and relative destinations qualify.
     * @param href - the authored destination.
     * @returns the destination when it is safe, otherwise undefined.
     */
    function safeHref(href) {
      const value = href.trim()
      if (value === '') return undefined
      const scheme = /^([A-Za-z][A-Za-z\d+.-]*):/.exec(value)
      if (scheme === null) return value
      const name = scheme[1].toLowerCase()
      if (name === 'http' || name === 'https' || name === 'mailto') return value
      // A Windows drive letter is a path, not a URL scheme.
      if (/^[A-Za-z]:[\\/]/.test(value)) return undefined
      return undefined
    }

    /**
     * Render one inline token.
     * @param token - the matched token.
     * @param key - React key.
     * @param context - image resolution context.
     * @returns a React node.
     */
    function renderInlineToken(token, key, context) {
      const first = token[0]
      if (first === '`') return h('code', { key, className: 'mdzt-inline-code' }, token.slice(1, -1))
      if (token.startsWith('**') || token.startsWith('__')) return h('strong', { key }, token.slice(2, -2))
      if (token.startsWith('~~')) return h('del', { key }, token.slice(2, -2))
      if (first === '*' || first === '_') return h('em', { key }, token.slice(1, -1))
      if (token.startsWith('![')) {
        const split = token.indexOf('](')
        const alt = token.slice(2, split)
        const url = imageUrl(context.base, context.documentPath, token.slice(split + 2, -1))
        const label = context.labels === undefined
          ? (alt === '' ? '[image]' : `[image: ${alt}]`)
          : context.labels.image(alt)
        if (url === undefined) return h('span', { key, className: 'mdzt-image-alt' }, label)
        return h('img', { key, className: 'mdzt-image', src: url, alt })
      }
      if (first === '[') {
        const split = token.indexOf('](')
        const label = token.slice(1, split)
        const href = safeHref(token.slice(split + 2, -1))
        if (href === undefined) return h('span', { key, className: 'mdzt-link-quiet' }, label)
        return h('a', { key, className: 'mdzt-link', href, target: '_blank', rel: 'noreferrer noopener' }, label)
      }
      const href = safeHref(token.slice(1, -1))
      if (href === undefined) return h('span', { key, className: 'mdzt-link-quiet' }, token)
      return h('a', { key, className: 'mdzt-link', href, target: '_blank', rel: 'noreferrer noopener' }, href)
    }

    /**
     * Render one line of inline Markdown.
     * @param text - the line.
     * @param prefix - key prefix.
     * @param context - image resolution context.
     * @returns React children.
     */
    function renderInline(text, prefix, context) {
      const input = text.length > MAX_INLINE_CHARS ? `${text.slice(0, MAX_INLINE_CHARS)}…` : text
      const pattern = new RegExp(INLINE_PATTERN.source, 'g')
      const nodes = []
      let cursor = 0
      let index = 0
      let match = pattern.exec(input)
      while (match !== null) {
        if (match.index > cursor) nodes.push(input.slice(cursor, match.index))
        nodes.push(renderInlineToken(match[0], `${prefix}-${index}`, context))
        index += 1
        cursor = match.index + match[0].length
        match = pattern.exec(input)
      }
      if (cursor < input.length) nodes.push(input.slice(cursor))
      return nodes
    }

    const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([^`~]*)$/
    const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
    const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/
    const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
    const QUOTE = /^\s{0,3}>\s?/

    /**
     * Split one table row into trimmed cells.
     * @param line - the row.
     * @returns the cells.
     */
    function splitRow(line) {
      let trimmed = line.trim()
      if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
      if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
      return trimmed.split('|').map(cell => cell.trim())
    }

    /**
     * Whether a line is a table's separator row.
     * @param line - the candidate line.
     * @returns true when the line only holds dashes, colons and pipes.
     */
    function isSeparatorRow(line) {
      return line.includes('|') && line.includes('-') && /^[\s:|-]+$/.test(line)
    }

    /**
     * Build one nested list from parsed items.
     * @param items - items with indent, ordered and text.
     * @param context - image resolution context.
     * @param seed - key prefix.
     * @returns the list element.
     */
    function buildList(items, context, seed) {
      // A reduce rather than Math.min(...spread): a runaway list must not overflow the stack.
      const minimum = items.reduce((lowest, item) => (item.indent < lowest ? item.indent : lowest), Number.POSITIVE_INFINITY)
      const ordered = items.some(item => item.ordered)
      const nodes = []
      let index = 0
      let key = 0
      while (index < items.length) {
        const item = items[index]
        index += 1
        const deeper = []
        while (index < items.length && items[index].indent > minimum) {
          deeper.push(items[index])
          index += 1
        }
        nodes.push(h('li', { key: `${seed}-li${key}`, className: 'mdzt-li' },
          renderInline(item.text.join(' '), `${seed}-li${key}-t`, context),
          deeper.length === 0 ? null : buildList(deeper, context, `${seed}-n${key}`)))
        key += 1
      }
      return h(ordered ? 'ol' : 'ul', { key: seed, className: 'mdzt-list' }, nodes)
    }

    /**
     * Read a run of list items starting at one line.
     * @param lines - all document lines.
     * @param start - index of the first item line.
     * @param context - image resolution context.
     * @param seed - key prefix.
     * @returns the list element and the next line index.
     */
    function readList(lines, start, context, seed) {
      const items = []
      let index = start
      while (index < lines.length) {
        const match = LIST_ITEM.exec(lines[index])
        if (match !== null) {
          items.push({ indent: match[1].length, ordered: /^\d/.test(match[2]), text: [match[3]] })
          index += 1
          continue
        }
        if (lines[index].trim() === '') {
          if (index + 1 < lines.length && LIST_ITEM.test(lines[index + 1])) {
            index += 1
            continue
          }
          break
        }
        if (items.length > 0 && /^\s{2,}\S/.test(lines[index])) {
          items[items.length - 1].text.push(lines[index].trim())
          index += 1
          continue
        }
        break
      }
      return { element: items.length === 0 ? null : buildList(items, context, seed), next: index }
    }

    /**
     * Render Markdown into React elements. Formatting only: HTML is never
     * interpreted, so authored markup stays visible text.
     * @param text - Markdown source.
     * @param context - image resolution context and key seed.
     * @returns React elements.
     */
    function renderBlocks(text, context) {
      const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let key = 0
      const nextKey = () => `${context.seed}-b${key++}`
      let index = 0
      while (index < lines.length) {
        const line = lines[index]
        if (line.trim() === '') {
          index += 1
          continue
        }
        const fence = FENCE.exec(line)
        if (fence !== null) {
          const marker = fence[1][0]
          const language = fence[2].trim()
          const code = []
          index += 1
          while (index < lines.length) {
            const candidate = lines[index]
            const closing = candidate.trim()
            if (closing !== '' && closing[0] === marker && /^[`~]{3,}\s*$/.test(closing)) {
              index += 1
              break
            }
            code.push(candidate)
            index += 1
          }
          blocks.push(h('pre', { key: nextKey(), className: 'mdzt-pre' },
            language === '' ? null : h('span', { className: 'mdzt-lang' }, language),
            h('code', { className: 'mdzt-code' }, code.join('\n'))))
          continue
        }
        const heading = HEADING.exec(line)
        if (heading !== null) {
          const level = heading[1].length
          blocks.push(h(`h${level}`, { key: nextKey(), className: `mdzt-heading mdzt-h${level}` },
            renderInline(heading[2], nextKey(), context)))
          index += 1
          continue
        }
        if (RULE.test(line)) {
          blocks.push(h('hr', { key: nextKey(), className: 'mdzt-rule' }))
          index += 1
          continue
        }
        if (line.includes('|') && index + 1 < lines.length && isSeparatorRow(lines[index + 1])) {
          const header = splitRow(line)
          const rows = []
          let next = index + 2
          while (next < lines.length && lines[next].trim() !== '' && lines[next].includes('|')) {
            rows.push(splitRow(lines[next]))
            next += 1
          }
          blocks.push(h('div', { key: nextKey(), className: 'mdzt-table-wrap' },
            h('table', { className: 'mdzt-table' },
              h('thead', null, h('tr', null, header.map((cell, cellIndex) =>
                h('th', { key: `th${cellIndex}` }, renderInline(cell, `${context.seed}-th${cellIndex}`, context))))),
              rows.length === 0 ? null : h('tbody', null, rows.map((row, rowIndex) =>
                h('tr', { key: `tr${rowIndex}` }, row.map((cell, cellIndex) =>
                  h('td', { key: `td${cellIndex}` }, renderInline(cell, `${context.seed}-td${rowIndex}-${cellIndex}`, context)))))))))
          index = next
          continue
        }
        if (QUOTE.test(line)) {
          const quoted = []
          while (index < lines.length && QUOTE.test(lines[index])) {
            quoted.push(lines[index].replace(QUOTE, ''))
            index += 1
          }
          const depth = typeof context.depth === 'number' ? context.depth : 0
          // Cap nesting: a document of two thousand `>` characters must not recurse that deep.
          const inner = depth >= MAX_QUOTE_DEPTH
            ? [h('p', { key: `${context.seed}-q${key}`, className: 'mdzt-p' }, renderInline(quoted.join('\n').replace(/^\s*>\s?/gm, ''), `${context.seed}-q${key}`, context))]
            : renderBlocks(quoted.join('\n'), { ...context, depth: depth + 1, seed: `${context.seed}-q${key}` })
          blocks.push(h('blockquote', { key: nextKey(), className: 'mdzt-quote' }, inner))
          continue
        }
        if (LIST_ITEM.test(line)) {
          const parsed = readList(lines, index, context, `${context.seed}-l${key}`)
          if (parsed.element !== null) blocks.push(parsed.element)
          index = parsed.next
          continue
        }
        const paragraph = [line]
        index += 1
        while (index < lines.length) {
          const candidate = lines[index]
          if (candidate.trim() === '') break
          if (FENCE.test(candidate) || HEADING.test(candidate) || RULE.test(candidate) || LIST_ITEM.test(candidate) || QUOTE.test(candidate)) break
          if (candidate.includes('|') && index + 1 < lines.length && isSeparatorRow(lines[index + 1])) break
          paragraph.push(candidate)
          index += 1
        }
        blocks.push(h('p', { key: nextKey(), className: 'mdzt-p' }, renderInline(paragraph.join('\n'), nextKey(), context)))
      }
      return blocks
    }

    /**
     * Whether prose in this block is worth sending: at least two letters survive
     * once Markdown syntax, code spans and links are removed.
     * @param text - one Markdown block.
     * @returns true when the block holds translatable prose.
     */
    function hasProse(text) {
      const stripped = text
        .replace(/`[^`]*`/g, ' ')
        .replace(/<[^>]*>/g, ' ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[#>*_~|=-]/g, ' ')
      return /\p{L}{2,}/u.test(stripped)
    }

    /**
     * Hide the spans a translator would rewrite: it turns backtick code spans
     * into quotation marks and ASCII parentheses into full-width ones, which
     * breaks links and code. Each span becomes an uppercase token, which
     * survives translation unchanged, and a link keeps its label in brackets so
     * the label is still translated.
     * @param text - one fragment of Markdown.
     * @returns the masked text and the function that puts the spans back.
     */
    function maskSpecials(text) {
      const store = []
      const hold = (value) => {
        const token = `ZXQ${store.length}QXZ`
        store.push(value)
        return token
      }
      const masked = text
        .replace(/`[^`\n]*`/g, hold)
        .replace(/!\[[^\]\n]*\]\([^)\s]*\)/g, hold)
        .replace(/\[([^\]\n]*)\]\(([^)\s]*)\)/g, (match, label, destination) => `[${label}][${hold(destination)}]`)
        .replace(/<[^>\n]{1,200}>/g, hold)
      return {
        masked,
        restore: translated => restoreSpecials(translated, store),
      }
    }

    /**
     * Put masked spans back into a translation.
     * @param translated - the translated Markdown.
     * @param store - spans in masking order.
     * @returns the restored Markdown.
     */
    function restoreSpecials(translated, store) {
      return translated
        .replace(/\[([^\]\n]*)\]\s*\[ZXQ(\d+)QXZ\]/g, (match, label, index) => {
          const destination = store[Number(index)]
          return destination === undefined ? match : `[${label}](${destination})`
        })
        .replace(/ZXQ(\d+)QXZ/g, (match, index) => {
          const original = store[Number(index)]
          return original === undefined ? match : original
        })
    }

    /**
     * Split one oversized block at paragraph, line, sentence or space boundaries.
     * @param text - the block.
     * @param limit - maximum characters per piece.
     * @returns the pieces.
     */
    function splitLong(text, limit) {
      if (text.length <= limit) return [text]
      const parts = []
      let rest = text
      while (rest.length > limit) {
        const window = rest.slice(0, limit)
        let cut = window.lastIndexOf('\n\n')
        if (cut < limit * 0.4) cut = window.lastIndexOf('\n')
        if (cut < limit * 0.4) cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('。'), window.lastIndexOf('！'), window.lastIndexOf('？'))
        if (cut < limit * 0.4) cut = window.lastIndexOf(' ')
        if (cut < limit * 0.4) cut = limit - 1
        parts.push(rest.slice(0, cut + 1))
        rest = rest.slice(cut + 1)
      }
      if (rest !== '') parts.push(rest)
      return parts
    }

    /**
     * Split a document into request-sized pieces that keep Markdown structure:
     * prose is grouped, and fenced code, rules and frontmatter pass through
     * untouched.
     * @param source - the whole document.
     * @param limit - maximum characters per translated request.
     * @returns pieces with their translation flags.
     */
    function splitMarkdown(source, limit) {
      const lines = source.replace(/\r\n?/g, '\n').split('\n')
      const blocks = []
      let index = 0
      if (lines.length > 0 && /^---\s*$/.test(lines[0])) {
        let end = -1
        for (let scan = 1; scan < lines.length; scan += 1) {
          if (/^(?:---|\.\.\.)\s*$/.test(lines[scan])) {
            end = scan
            break
          }
        }
        // Only a key/value block is frontmatter; a bare rule followed by another
        // rule later in the file must not swallow the text between them.
        if (end !== -1 && lines.slice(1, end).some(entry => /^[A-Za-z0-9_-]+\s*:/.test(entry))) {
          blocks.push({ text: lines.slice(0, end + 1).join('\n'), translate: false, raw: true })
          index = end + 1
        }
      }
      let paragraph = []
      const flush = () => {
        if (paragraph.length === 0) return
        const text = paragraph.join('\n')
        paragraph = []
        if (text.trim() === '') return
        blocks.push({ text, translate: hasProse(text), raw: false })
      }
      while (index < lines.length) {
        const line = lines[index]
        if (line.trim() === '') {
          flush()
          index += 1
          continue
        }
        const fence = /^\s{0,3}([`~]{3,})/.exec(line)
        if (fence !== null) {
          flush()
          const marker = fence[1][0]
          const code = [line]
          index += 1
          while (index < lines.length) {
            const candidate = lines[index]
            code.push(candidate)
            index += 1
            const closing = candidate.trim()
            if (closing !== '' && closing[0] === marker && /^[`~]{3,}\s*$/.test(closing)) break
          }
          blocks.push({ text: code.join('\n'), translate: false, raw: false })
          continue
        }
        paragraph.push(line)
        index += 1
      }
      flush()
      const chunks = []
      let pending = []
      let size = 0
      const emit = () => {
        if (pending.length === 0) return
        chunks.push({ text: pending.join('\n\n'), translate: true, raw: false })
        pending = []
        size = 0
      }
      for (const block of blocks) {
        if (block.raw || !block.translate) {
          emit()
          chunks.push(block)
          continue
        }
        if (block.text.length > limit) {
          emit()
          for (const piece of splitLong(block.text, limit)) {
            chunks.push({ text: piece, translate: true, raw: false })
          }
          continue
        }
        if (size > 0 && size + 2 + block.text.length > limit) emit()
        pending.push(block.text)
        size += (size === 0 ? 0 : 2) + block.text.length
      }
      emit()
      return chunks
    }

    /**
     * Whether the document is already mostly Chinese; such a file needs no request.
     * Code is excluded because English identifiers would otherwise outvote the prose.
     * @param text - the whole document.
     * @returns true when CJK characters dominate the prose letters.
     */
    function looksChinese(text) {
      const prose = text
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/`[^`]*`/g, ' ')
      const sample = prose.length > 8000 ? prose.slice(0, 8000) : prose
      const latin = (sample.match(/[A-Za-z]/g) ?? []).length
      const han = (sample.match(/[\u3400-\u9FFF\uF900-\uFAFF]/g) ?? []).length
      return han > 0 && han >= latin * 1.5
    }

    // ---------------------------------------------------------------- styles

    const STYLES = `
.mdzt-page { display: flex; flex: 1 1 auto; flex-direction: column; box-sizing: border-box; height: 100%; min-height: 0; min-width: 0; color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family, inherit); }
.mdzt-bar { display: flex; flex: 0 0 auto; gap: 8px; align-items: center; justify-content: space-between; box-sizing: border-box; min-height: 38px; padding: 6px 12px 6px 16px; border-bottom: 0.5px solid var(--dsw-alias-border-l1); }
.mdzt-status { overflow: hidden; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; white-space: nowrap; text-overflow: ellipsis; }
.mdzt-tool { flex: none; height: 24px; padding: 0 10px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-family: inherit; white-space: nowrap; background: transparent; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm, 6px); cursor: pointer; }
@media (hover: hover) { .mdzt-tool:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); } }
.mdzt-action { display: inline-flex; flex: none; align-items: center; justify-content: center; height: 24px; padding: 0 8px; color: var(--dsw-alias-label-primary); font-size: 12px; font-family: inherit; line-height: 1; white-space: nowrap; background: transparent; border: 0.5px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-l2)); border-radius: var(--dsw-radius-sm, 8px); cursor: pointer; }
@media (hover: hover) { .mdzt-action:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.mdzt-action:focus-visible, .mdzt-tool:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.mdzt-issue { flex: 0 0 auto; margin: 0; padding: 8px 16px; color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.6; background: var(--dsw-alias-bg-layer-2); border-bottom: 0.5px solid var(--dsw-alias-border-l1); }
.mdzt-notice { margin: 16px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.mdzt-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
.mdzt-doc { box-sizing: border-box; padding: 10px 12px 40px; font-size: var(--dsh-content-font-size, 14px); line-height: 1.7; white-space: pre-wrap; word-break: break-word; }
.mdzt-part { display: contents; }
.mdzt-p { margin: 0 0 12px; }
.mdzt-h { margin: 20px 0 10px; font-weight: 700; line-height: 1.4; }
.mdzt-h1 { padding-bottom: 6px; font-size: 21px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.mdzt-h2 { font-size: 19px; }
.mdzt-h3 { font-size: 18px; }
.mdzt-h4, .mdzt-h5, .mdzt-h6 { font-size: 14px; font-weight: 600; }
.mdzt-rule { margin: 18px 0; border: none; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.mdzt-list { margin: 0 0 12px; padding-left: 22px; }
.mdzt-li { margin: 2px 0; }
.mdzt-quote { margin: 0 0 12px; padding: 2px 0 2px 12px; color: var(--dsw-alias-label-secondary); border-left: 2px solid var(--dsw-alias-border-l2); }
.mdzt-pre { position: relative; margin: 0 0 12px; padding: 10px 12px; overflow: auto; font-size: 11px; line-height: 1.6; white-space: pre; background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-2)); border-radius: var(--dsw-radius-md, 12px); }
.mdzt-lang { display: block; margin-bottom: 6px; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.mdzt-code { font-family: var(--ds-font-family-code, ui-monospace, monospace); }
.mdzt-inline-code { padding: 1px 4px; font-family: var(--ds-font-family-code, ui-monospace, monospace); font-size: 0.92em; background: var(--dsw-alias-markdown-inline-code, var(--dsw-alias-bg-layer-2)); border-radius: 4px; }
.mdzt-link { color: var(--dsw-alias-brand-primary); text-decoration: none; }
.mdzt-link-quiet { color: var(--dsw-alias-label-primary); }
.mdzt-link:hover { text-decoration: underline; }
.mdzt-image { display: block; max-width: 100%; height: auto; margin: 8px 0; border-radius: var(--dsw-radius-md, 12px); }
.mdzt-image-alt { color: var(--dsw-alias-label-secondary); }
.mdzt-table-wrap { margin: 0 0 12px; overflow: auto; }
.mdzt-table { border-collapse: collapse; font-size: 13px; }
.mdzt-table th, .mdzt-table td { padding: 6px 10px; text-align: left; vertical-align: top; border: 0.5px solid var(--dsw-alias-border-l2); }
.mdzt-table th { font-weight: 600; background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-2)); }
.mdzt-empty { display: flex; flex: 1 1 auto; flex-direction: column; gap: 14px; align-items: center; justify-content: center; box-sizing: border-box; height: 100%; min-height: 0; padding: 12px 20px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6; text-align: center; white-space: normal; }
.mdzt-empty-message { margin: 0; }
.mdzt-empty-error { color: var(--dsw-alias-state-error-primary); }
`

    /**
     * The document body of one translation tab.
     * @param text - Markdown source.
     * @param path - absolute source path, for images and links.
     * @param seed - key prefix.
     * @param translate - namespace-bound translate, for the fallback labels.
     * @returns rendered React elements.
     */
    function renderDocument(text, path, seed, translate) {
      const labels = typeof translate === 'function'
        ? { image: alt => translate(alt === '' ? 'imageFallback' : 'imageNamed', { alt }) }
        : undefined
      return renderBlocks(text, { base: document.baseURI, documentPath: path, seed, labels })
    }

    /**
     * One rendered chunk, memoized so growing a translation does not re-render
     * the chunks already on screen.
     * @param props - chunk text, its raw flag, the document path and the translate function.
     * @returns the chunk's elements.
     */
    const PartView = React.memo(function PartView(props) {
      if (props.raw === true) {
        return h('pre', { className: 'mdzt-pre' }, h('code', { className: 'mdzt-code' }, props.text))
      }
      return h('div', { className: 'mdzt-part' }, renderDocument(props.text, props.path, props.seed, props.translate))
    })

    // ----------------------------------------------------------- components

    /**
     * The header action shown for a Markdown document.
     * @param services - bound locale, services and logger.
     * @returns the action component.
     */
    function createAction(services) {
      return function MarkdownZhAction(props) {
        const translate = typeof props.t === 'function' ? props.t : services.t
        const absolutePath = typeof props.absolutePath === 'string' ? props.absolutePath : ''
        const sessionId = typeof props.sessionId === 'string' ? props.sessionId : ''
        if (absolutePath === '' || sessionId === '' || !isMarkdownPath(absolutePath)) return null
        const open = () => {
          const sidebarRight = services.sidebarRight()
          if (sidebarRight === undefined) {
            services.log.warn('md-zh-translate: the right Sidebar controller is unavailable')
            return
          }
          try {
            sidebarRight.openResource(sessionFileAddress(sessionId, absolutePath), {
              kind: TAB_KIND,
            })
          } catch (error) {
            services.log.warn('md-zh-translate: could not open the translation tab', error)
          }
        }
        return h(React.Fragment, null,
          h('button', {
            type: 'button',
            className: 'mdzt-action',
            title: translate('actionAria'),
            'aria-label': translate('actionAria'),
            'data-mdzh-translate-action': '',
            onClick: open,
          }, translate('actionLabel')),
          h('style', null, STYLES))
      }
    }

    /**
     * The translation tab body.
     * @param services - bound locale, services and logger.
     * @returns the body component.
     */
    function createBody(services) {
      return function MarkdownZhBody(props) {
        const translate = typeof props.t === 'function' ? props.t : services.t
        const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : undefined
        const tab = tabInfo === undefined ? undefined : tabInfo.tab
        const tabSignal = tab === undefined ? undefined : tab.signal
        const parsed = tab === undefined ? undefined : parseFileAddress(tab.contentId)
        const ready = tab !== undefined
        const path = parsed === undefined ? undefined : parsed.path
        const ownerSession = typeof props.sessionId === 'string' ? props.sessionId : ''
        const session = parsed === undefined || parsed.scope !== 'session' ? ownerSession : parsed.sessionId
        const [attempt, setAttempt] = React.useState(0)
        const control = React.useRef(null)
        /** Set when the reader asks to translate a document the detector thinks is already Chinese. */
        const forceRef = React.useRef(false)
        const [state, setState] = React.useState({
          phase: 'reading', parts: [], done: 0, total: 0, provider: null, message: '', source: '', truncated: false, retryable: true,
        })

        React.useEffect(() => {
          // Tab information arrives before the tab's body in every observed
          // order, but a restored pane can render one frame early; that is "not
          // ready yet", not a broken address.
          if (!ready) return undefined
          if (path === undefined) {
            setState({ phase: 'error', parts: [], done: 0, total: 0, provider: null, message: translate('missingPath'), source: '', truncated: false, retryable: false })
            return undefined
          }
          if (tabSignal !== undefined && tabSignal.aborted) return undefined
          const forced = forceRef.current
          forceRef.current = false
          const abort = new AbortController()
          control.current = () => abort.abort()
          let cancelled = false
          const commit = (next) => {
            if (!cancelled) setState(current => ({ ...current, ...next }))
          }
          const watch = () => abort.abort()
          if (tabSignal !== undefined) tabSignal.addEventListener('abort', watch)
          const run = async () => {
            setState({ phase: 'reading', parts: [], done: 0, total: 0, provider: null, message: '', source: '', truncated: false, retryable: true })
            let source
            try {
              const payload = await postJson(SOURCE_ENDPOINT, { path }, abort.signal)
              source = typeof payload.text === 'string' ? payload.text : ''
            } catch (error) {
              commit({ phase: 'error', message: translate('readFailed', { message: errorText(translate, error) }) })
              return
            }
            if (cancelled) return
            if (source.trim() === '') {
              commit({ phase: 'empty' })
              return
            }
            if (!forced && looksChinese(source)) {
              const truncated = source.length > MAX_PLAIN_CHARS
              commit({ phase: 'original', source: truncated ? source.slice(0, MAX_PLAIN_CHARS) : source, truncated })
              return
            }
            const chunks = splitMarkdown(source, CHUNK_CHARS)
            const total = chunks.filter(chunk => chunk.translate).length
            const parts = []
            let done = 0
            let provider = null
            if (total > 0) setState({ phase: 'translating', parts: [], done: 0, total, provider: null, message: '', source: '', truncated: false, retryable: true })
            for (const chunk of chunks) {
              if (cancelled || abort.signal.aborted) return
              let text = chunk.text
              if (chunk.translate) {
                const hidden = maskSpecials(chunk.text)
                try {
                  const payload = await postJson(TRANSLATE_ENDPOINT, {
                    text: hidden.masked,
                    targetLanguage: TARGET_LANGUAGE,
                    ...(session === '' ? {} : { sessionId: session }),
                  }, abort.signal)
                  if (typeof payload.text === 'string' && payload.text.trim() !== '') {
                    const restored = hidden.restore(payload.text)
                    // A provider that reshapes a mask token would leak it; keep the
                    // original fragment instead of showing an internal placeholder.
                    if (!/ZXQ\d+QXZ/.test(restored)) {
                      text = restored
                      if (typeof payload.provider === 'string') provider = payload.provider
                    }
                  }
                } catch (error) {
                  if (cancelled || abort.signal.aborted) return
                  commit({
                    phase: 'error',
                    message: translate(done === 0 ? 'translateFailed' : 'partialFailed', { message: errorText(translate, error) }),
                  })
                  return
                }
                done += 1
              }
              parts.push({ text, raw: chunk.raw })
              commit({ phase: 'translating', parts: parts.slice(), done, total, provider })
            }
            commit({ phase: 'done', done, total, provider, parts: parts.slice() })
          }
          void run().catch((error) => {
            commit({ phase: 'error', message: translate('readFailed', { message: errorText(translate, error) }) })
          })
          return () => {
            cancelled = true
            abort.abort()
            control.current = null
            if (tabSignal !== undefined) tabSignal.removeEventListener('abort', watch)
          }
        }, [ready, path, session, tabSignal, attempt])

        const running = state.phase === 'reading' || state.phase === 'translating'
        const hasParts = state.parts.length > 0
        const retry = (force) => {
          if (force === true) forceRef.current = true
          setAttempt(value => value + 1)
        }
        const stop = () => {
          if (control.current !== null) control.current()
          setState(current => (current.phase === 'reading' || current.phase === 'translating')
            ? { ...current, phase: 'error', message: translate('cancelled') }
            : current)
        }
        const status = (() => {
          if (state.phase === 'reading') return translate('reading')
          if (state.phase === 'translating') return translate('translating', { done: state.done, total: state.total })
          if (state.phase === 'done') {
            return state.provider === null ? '' : translate('translatedBy', { provider: providerLabel(state.provider) })
          }
          if (state.phase === 'original') return translate('alreadyChinese')
          return ''
        })()
        const retryable = state.retryable !== false
          && (state.phase === 'error' || state.phase === 'done' || state.phase === 'original' || state.phase === 'empty')
        const retryLabel = state.phase === 'empty'
          ? translate('retry')
          : state.phase === 'original' || hasParts
            ? translate('retryAll')
            : translate('retry')
        const body = (() => {
          if (state.phase === 'original') {
            return h('div', { className: 'mdzt-doc' },
              renderDocument(state.source, path, 'original', translate),
              state.truncated ? h('p', { className: 'mdzt-notice' }, translate('truncated')) : null)
          }
          if (!hasParts) {
            if (running) return h('div', { className: 'mdzt-empty' }, h('p', { className: 'mdzt-empty-message' }, status))
            if (state.phase === 'empty') return h('div', { className: 'mdzt-empty' }, h('p', { className: 'mdzt-empty-message' }, translate('emptyFile')))
            if (state.phase === 'error') {
              return h('div', { className: 'mdzt-empty' },
                h('p', { className: 'mdzt-empty-message mdzt-empty-error', role: 'alert' }, state.message),
                state.retryable === false ? null : h('button', {
                  type: 'button', className: 'mdzt-tool', onClick: () => retry(false),
                }, translate('retry')))
            }
            return null
          }
          return h('div', { className: 'mdzt-doc' }, state.parts.map((part, index) => h(PartView, {
            key: `part-${index}`,
            text: part.text,
            raw: part.raw,
            path,
            seed: `part-${index}`,
            translate,
          })))
        })()
        const barAction = running
          ? h('button', { type: 'button', className: 'mdzt-tool', onClick: stop }, translate('stop'))
          : retryable && !(state.phase === 'error' && !hasParts)
            ? h('button', {
              type: 'button',
              className: 'mdzt-tool',
              onClick: () => retry(state.phase === 'original'),
            }, retryLabel)
            : null

        return h('div', { className: 'mdzt-page', 'data-mdzh-translate-tab': '' },
          h('style', null, STYLES),
          h('div', { className: 'mdzt-bar' },
            h('span', { className: 'mdzt-status', role: 'status', 'aria-live': 'polite' }, running && !hasParts ? '' : status),
            barAction),
          state.phase === 'error' && hasParts ? h('p', { className: 'mdzt-issue', role: 'alert' }, state.message) : null,
          h('div', { className: 'mdzt-scroll' }, body))
      }
    }

    /**
     * Human label for one translator provider id.
     * @param provider - provider id reported by the Host.
     * @returns the label to display.
     */
    function providerLabel(provider) {
      if (provider === 'bing') return 'Bing'
      if (provider === 'google') return 'Google'
      if (provider === 'deepseek-account') return 'DeepSeek'
      if (provider === 'deepseek-official') return 'DeepSeek'
      return provider
    }

    // --------------------------------------------------------------- plugin

    return {
      inject: ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs'],
      apply(ctx) {
        const locale = ctx.get('locale')
        const slots = ctx.get('slots')
        const tabs = ctx.get('sidebarRightTabs')
        if (locale === undefined || slots === undefined) {
          console.warn('md-zh-translate: the locale or slot service is unavailable')
          return
        }
        const disposeDictionaries = locale.register(NS, { en, zh })
        ctx.effect(() => disposeDictionaries, 'md-zh-translate: dictionaries')
        const t = locale.bind(NS)
        const services = { t, sidebarRight: () => ctx.get('sidebarRight'), log: console }
        if (tabs !== undefined) {
          const definition = {
            id: TAB_ID,
            kind: TAB_KIND,
            // The translation lives in this body's state; keep it mounted through
            // tab switches, pane moves and a collapsed column, so a finished
            // translation is not thrown away and re-sent.
            keepMounted: true,
            title: (address) => {
              const parsed = parseFileAddress(address)
              const name = parsed === undefined ? '' : fileNameOf(parsed.path)
              return name === '' ? t('tabTitle') : t('tabTitleNamed', { name })
            },
          }
          ctx.effect(() => tabs.register(definition), 'md-zh-translate: tab type')
        }
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS,
        }, createBody(services))), 'md-zh-translate: tab body')
        ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({
          name: 'sidebar.right.tab.document.actions', id: ACTION_ID, order: 20, locale: NS,
        }, createAction(services))), 'md-zh-translate: header action')
      },
    }
  },
})
