const { spawn } = require('child_process')
const http = require('http')
const path = require('path')
const electronPath = require('electron')
const viteBin = path.join(__dirname, '..', 'node_modules', 'vite', 'bin', 'vite.js')

const root = path.join(__dirname, '..')
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173'

function pingServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume()
      resolve(true)
    })
    req.on('error', () => resolve(false))
  })
}

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const ping = () => {
      pingServer(url).then((ok) => {
        if (ok) {
          resolve()
          return
        }
        if (Date.now() - start > timeoutMs) {
          reject(new Error('Vite did not start on ' + url))
          return
        }
        setTimeout(ping, 200)
      })
    }
    ping()
  })
}

let vite = null
let startedVite = false
let electronProc = null
let shuttingDown = false

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  if (electronProc && !electronProc.killed) electronProc.kill()
  if (startedVite && vite && !vite.killed) vite.kill()
  process.exit(code)
}

;(async () => {
  const alreadyRunning = await pingServer(DEV_URL)
  if (!alreadyRunning) {
    startedVite = true
    vite = spawn(process.execPath, [viteBin], {
      cwd: root,
      stdio: 'inherit',
    })
    vite.on('exit', (code) => {
      if (!shuttingDown && code && code !== 0) shutdown(code)
    })
  }

  await waitForServer(DEV_URL)
  electronProc = spawn(electronPath, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_DEV: '1', VITE_DEV_SERVER_URL: DEV_URL },
  })
  electronProc.on('exit', (code) => shutdown(code ?? 0))
})().catch((err) => {
  console.error(err.message)
  shutdown(1)
})

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
