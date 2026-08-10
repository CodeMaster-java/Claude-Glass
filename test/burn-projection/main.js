// Tests burnProjection() (renderer/pet.js) against the real page, the same
// way test/smoke does — it's a plain top-level function in a classic
// (non-module) script, so it's reachable as window.burnProjection there.
//
// Covers: no signal yet (idle, no session, fresh reset) all return null
// instead of a garbage ETA; a fast pace projects an overflow before reset;
// a slow pace doesn't; and the not-connected (estimated) path is
// self-consistent using only local numbers.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')

const ROOT = path.join(__dirname, '..', '..')

const results = []
const check = (name, pass) => results.push(`${pass ? 'PASS  ' : 'FALHOU'}  ${name}`)

function usage(overrides) {
  return {
    active: true,
    tokensPerMin: 10000,
    session: { active: true, tokens: 300000, pct: 30, resetMs: 3 * 3600000 },
    today: { tokens: 0 },
    ...overrides,
  }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: true,
    opacity: 0,
    webPreferences: {
      preload: path.join(ROOT, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  await win.loadFile(path.join(ROOT, 'renderer', 'index.html'))
  const call = (d, liveOn, sessPct, sessReset) =>
    win.webContents.executeJavaScript(
      `window.burnProjection(${JSON.stringify(d)}, ${liveOn}, ${sessPct}, ${sessReset === null ? 'null' : sessReset})`,
      true,
    )

  check('parado (active=false) nao projeta nada', (await call(usage({ active: false }), true, 30, 3 * 3600000)) === null)
  check('sem sessao ativa nao projeta nada', (await call(usage({ session: { active: false, tokens: 0, pct: 0, resetMs: null } }), true, 0, null)) === null)
  check('sessao recem-resetada (0%) nao projeta nada', (await call(usage({ session: { active: true, tokens: 0, pct: 0, resetMs: 5 * 3600000 } }), true, 0, 5 * 3600000)) === null)

  // 30% gasto com 300k tokens -> 10k tokens/%; faltam 70% = 700k tokens.
  // A 10k tok/min isso demora 70min, bem menos que as 3h (180min) pro reset.
  const fast = await call(usage(), true, 30, 3 * 3600000)
  check('ritmo rapido projeta estouro antes do reset', fast && fast.willOverflow === true)

  // mesmo cenario, mas 500 tok/min: 700k/500 = 1400min, bem mais que as 3h pro reset
  const slow = await call(usage({ tokensPerMin: 500 }), true, 30, 3 * 3600000)
  check('ritmo lento nao projeta estouro', slow && slow.willOverflow === false)

  // modo nao-conectado: usa so numeros locais (session.pct em vez do real %)
  const est = await call(usage({ session: { active: true, tokens: 300000, pct: 30, resetMs: 3 * 3600000 } }), false, 0, null)
  check('modo estimado (sem login) tambem projeta usando numeros locais', est && est.willOverflow === true)

  console.log('\n' + results.join('\n'))
  const failed = results.filter((r) => r.startsWith('FALHOU')).length
  console.log(`\n${results.length - failed}/${results.length} passaram`)
  app.exit(failed ? 1 : 0)
})
