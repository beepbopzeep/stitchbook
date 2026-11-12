const { app, BrowserWindow, Menu, shell } = require('electron')
const path = require('path')

const isDev = process.env.ELECTRON_DEV === '1' || process.env.ELECTRON_DEV === 'true'
const DEV_URL = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173'
const isMac = process.platform === 'darwin'

// Only one copy of Stitchbook may run at a time — two windows writing to the
// same local database could overwrite each other's sales.
if (!app.requestSingleInstanceLock()) {
  app.quit()
}

// Always keep data in the same folder ("Stitchbook"), whether the app runs
// from source (npm run electron:dev) or from the installed build. Earlier dev
// runs used a folder named after the npm package, so copy that data over once.
function useStableDataFolder() {
  const fs = require('fs')
  const appData = app.getPath('appData')
  const target = path.join(appData, 'Stitchbook')
  try {
    const targetDb = path.join(target, 'IndexedDB')
    const legacy = path.join(appData, 'stichbook-app', 'IndexedDB')
    if (!fs.existsSync(targetDb) && fs.existsSync(legacy)) {
      fs.mkdirSync(target, { recursive: true })
      fs.cpSync(legacy, targetDb, { recursive: true })
    }
  } catch (err) {
    console.error('Could not migrate old data folder', err)
  }
  app.setPath('userData', target)
}
useStableDataFolder()

let mainWindow = null

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'Stitchbook',
    backgroundColor: '#f5f5f4',
    show: false,
    autoHideMenuBar: !isMac,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
    mainWindow.focus()
  })

  // Keep the app on its own page; open any external link in the real browser.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(DEV_URL) : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  if (isDev) {
    loadDevServer(mainWindow)
  } else {
    mainWindow.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'))
  }

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function loadDevServer(win, attemptsLeft = 40) {
  win.loadURL(DEV_URL).catch(() => {
    if (attemptsLeft <= 1) return
    setTimeout(() => loadDevServer(win, attemptsLeft - 1), 250)
  })
}

function buildMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [{ label: 'Print…', accelerator: 'CmdOrCtrl+P', click: () => mainWindow?.webContents.print() }, { type: 'separator' }, isMac ? { role: 'close' } : { role: 'quit' }],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        ...(isDev ? [{ role: 'toggleDevTools' }] : []),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  }
})

app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('com.stitchbook.app')
  buildMenu()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})
