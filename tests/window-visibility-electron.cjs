const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
app.setPath('userData', process.env.TTMUX_TEST_USER_DATA)
class HiddenWindow extends BrowserWindow {
  constructor() { super({ show: false }) }
  show() {}
}
app.whenReady().then(() => {
  const win = new HiddenWindow()
  console.log('窗口显示方法归属', JSON.stringify({ ownShow: Object.hasOwn(win, 'show'),
    overrideEffective: win.show === HiddenWindow.prototype.show, visible: win.isVisible() }))
  // Electron 原生方法可能定义在实例上，必须覆盖实例方法，不能只重写子类原型。
  win.show = () => {}
  win.showInactive = () => {}
  win.show()
  assert.equal(win.isVisible(), false)
  win.destroy()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
