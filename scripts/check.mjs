#!/usr/bin/env node
/**
 * Repository checks that need no dependencies.
 *
 * The web client identifies a plugin bundle by its package name, and the bundle
 * patch inserts a Loader row by that same name; a mismatch produces a plugin
 * that installs but never appears in the UI. These checks catch that class of
 * mistake, plus a broken manifest, an unreadable locale file, a missing icon,
 * and a `files` list that would ship an incomplete package.
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

/**
 * Record one check.
 * @param {boolean} condition - whether the check passed.
 * @param {string} message - what failed.
 */
function check(condition, message) {
  if (!condition) failures.push(message)
}

/**
 * Read and parse one JSON file.
 * @param {string} path - file path relative to the repository root.
 * @returns the parsed value, or undefined when it cannot be read.
 */
function readJson(path) {
  try {
    return JSON.parse(readFileSync(join(root, path), 'utf8'))
  } catch (error) {
    failures.push(`${path}: ${error.message}`)
    return undefined
  }
}

/**
 * Expand the small glob subset the `files` list uses.
 * @param {string} entry - a file path or a `*` pattern in its last segment.
 * @returns matching paths relative to the repository root.
 */
function expand(entry) {
  if (!entry.includes('*')) return existsSync(join(root, entry)) ? [entry] : []
  const slash = entry.lastIndexOf('/')
  const directory = slash === -1 ? '' : entry.slice(0, slash)
  const pattern = slash === -1 ? entry : entry.slice(slash + 1)
  const absolute = join(root, directory)
  if (!existsSync(absolute)) return []
  const matcher = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
  return readdirSync(absolute)
    .filter(name => matcher.test(name))
    .map(name => (directory === '' ? name : `${directory}/${name}`))
}

const manifest = readJson('package.json')
if (manifest !== undefined) {
  const name = manifest.name
  check(typeof name === 'string' && name !== '', 'package.json: name is missing')
  check(typeof manifest.version === 'string' && /^\d+\.\d+\.\d+/.test(manifest.version), 'package.json: version is not semver')
  check(manifest.private !== true, 'package.json: private must not be true')
  check(manifest.type === 'module', 'package.json: type must be "module"')
  check(typeof manifest.license === 'string', 'package.json: license is missing')
  check(typeof manifest.repository?.url === 'string', 'package.json: repository.url is missing')
  check(typeof manifest.engines?.dsh === 'string' && manifest.engines.dsh.trim() !== '', 'package.json: engines.dsh is missing')
  check(manifest.dsh?.manifestVersion === 1, 'package.json: dsh.manifestVersion should be 1')
  check(manifest.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json: dsh.bundle.patch should be ./cordis.patch.yml')
  check(manifest.dsh?.client?.platform === 'web', 'package.json: dsh.client.platform should be web')
  check(Array.isArray(manifest.dsh?.client?.inject) && manifest.dsh.client.inject.length > 0, 'package.json: dsh.client.inject is missing')
  check(Array.isArray(manifest.files) && manifest.files.length > 0, 'package.json: files is missing')

  // Every `files` entry must resolve, and every runtime file must be listed.
  if (Array.isArray(manifest.files)) {
    for (const entry of manifest.files) check(expand(entry).length > 0, `package.json: files entry "${entry}" matches nothing`)
    const covered = new Set((Array.isArray(manifest.files) ? manifest.files : []).flatMap(expand))
    for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg']) {
      check(covered.has(required), `package.json: files does not ship ${required}`)
    }
    check([...covered].some(path => path.startsWith('locale/') && path.endsWith('.json')), 'package.json: files does not ship locale JSON')
  }

  // The browser bundle registers a lazy factory whose id equals the package name.
  const client = readFileSync(join(root, 'client.js'), 'utf8')
  check(client.includes(`id: '${name}'`), `client.js: __ModuleLoader__ id must equal the package name "${name}"`)
  check(client.includes('factory(require)'), 'client.js: no lazy-CJS factory')

  // The bundle patch inserts the Host row under the package name.
  const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
  check(patch.includes(`name: ${name}`), `cordis.patch.yml: the inserted row name must be "${name}"`)
  check(/^\s*-\s*id:\s*\S+/m.test(patch), 'cordis.patch.yml: no row id')

  // Display metadata and the icon are read without activating the plugin.
  for (const file of readdirSync(join(root, 'locale'))) {
    if (!file.endsWith('.json')) continue
    const locale = readJson(`locale/${file}`)
    if (locale === undefined) continue
    check(typeof locale.meta?.title === 'string' && locale.meta.title !== '', `locale/${file}: meta.title is missing`)
    check(typeof locale.meta?.description === 'string' && locale.meta.description !== '', `locale/${file}: meta.description is missing`)
  }
  const icon = statSync(join(root, 'icon.svg'))
  check(icon.size <= 256 * 1024, 'icon.svg: larger than 256 KiB')
  check(readFileSync(join(root, 'icon.svg'), 'utf8').trimStart().startsWith('<svg'), 'icon.svg: not an SVG document')
}

if (failures.length > 0) {
  console.error(`✗ ${failures.length} check(s) failed`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exitCode = 1
} else {
  console.log('✓ package.json, cordis.patch.yml, client.js, locale and icon all check out')
}
