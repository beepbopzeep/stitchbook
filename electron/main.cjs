const { app, BrowserWindow } = require('electron')
const path = require('path')

const isDev = process.env.ELECTRON_DEV === '1' || process.env.ELECTRON_DEV === 'true'
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173'

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
  })

  if (isDev) {
    loadDevServer(win)
  } else {
    win.loadFile(path.join(app.getAppPath(), 'dist/index.html'))
  }
}

function loadDevServer(win, attemptsLeft = 40) {
  win.loadURL(DEV_URL).catch(() => {
    if (attemptsLeft <= 1) return
    setTimeout(() => loadDevServer(win, attemptsLeft - 1), 250)
  })
}

app.whenReady().then(() => {
  createWindow()
})

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
