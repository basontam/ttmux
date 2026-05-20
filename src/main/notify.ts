// Windows Toast 通知
import { Notification } from 'electron'

export function showToast(title: string, body: string): void {
  try {
    if (!Notification.isSupported()) return
    new Notification({ title, body }).show()
  } catch (e) {
    console.warn('Toast notification failed:', e)
  }
}
