// Regression test for incremental .jsonl parsing (usage.js).
//
// usage.js used to re-read and re-parse an ENTIRE session log every time its
// mtime changed, even though .jsonl logs only ever grow by appending. On a
// real ~35MB session log that meant ~120ms of synchronous main-process
// blocking on every 4s poll tick while the session stayed active — see the
// perf investigation that led to this fix. This checks both correctness
// (newly appended lines get counted) and that only the appended bytes are
// re-read from disk, not the whole file.
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')

// isolate CLAUDE_CONFIG_DIR so this never touches the real ~/.claude
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-usage-test-'))
process.env.CLAUDE_CONFIG_DIR = tmp
const { getUsage } = require(path.join(ROOT, 'usage.js'))

const projectDir = path.join(tmp, 'projects', 'fake-project')
fs.mkdirSync(projectDir, { recursive: true })
const logFile = path.join(projectDir, 'session.jsonl')

function line(id) {
  return JSON.stringify({
    type: 'assistant',
    timestamp: new Date().toISOString(),
    message: { id, model: 'claude-sonnet-5', usage: { input_tokens: 100, output_tokens: 0 } },
    requestId: id,
  })
}

// activeThresholdMs: -1 keeps `active` always false, so getUsage() never
// calls detectActivity() (which does its own unrelated tail read of the
// newest file) — that would otherwise pollute the byte-count check below.
const config = { plan: 'max5x', activeThresholdMs: -1, sleepThresholdMs: 300000 }
const results = []
const check = (name, pass) => results.push(`${pass ? 'PASS  ' : 'FALHOU'}  ${name}`)

fs.writeFileSync(logFile, [line('a'), line('b'), line('c')].join('\n') + '\n')
const first = getUsage(config)
check('parse inicial soma os tokens certos (300)', first.monthTokens === 300)

// simulates Claude Code appending new turns to a session that's still open
fs.appendFileSync(logFile, [line('d'), line('e')].join('\n') + '\n')

const fullSize = fs.statSync(logFile).size
let bytesRead = 0
const origReadSync = fs.readSync
fs.readSync = function (...args) {
  const n = origReadSync.apply(fs, args)
  bytesRead += n
  return n
}
const second = getUsage(config)
fs.readSync = origReadSync

check('parse incremental soma os tokens novos tambem (500 no total)', second.monthTokens === 500)
check(
  `so releu o que foi acrescentado, nao o arquivo inteiro (${bytesRead}B lidos de ${fullSize}B)`,
  bytesRead > 0 && bytesRead < fullSize,
)

console.log(results.join('\n'))
fs.rmSync(tmp, { recursive: true, force: true })

if (results.some((r) => r.startsWith('FALHOU'))) process.exit(1)
console.log(`\n${results.length}/${results.length} passaram`)
