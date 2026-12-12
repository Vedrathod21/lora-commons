import { useEffect, useState } from 'react'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [isIOS, setIsIOS] = useState(false)

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    setIsInstalled(isStandalone)

    const ua = window.navigator.userAgent.toLowerCase()
    setIsIOS(/iphone|ipad|ipod/.test(ua))

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }
    const onAppInstalled = () => {
      setIsInstalled(true)
      setDeferredPrompt(null)
    }

    window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt)
    window.addEventListener('appinstalled', onAppInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt)
      window.removeEventListener('appinstalled', onAppInstalled)
    }
  }, [])

  async function install() {
    if (!deferredPrompt) return false
    await deferredPrompt.prompt()
    const { outcome } = await deferredPrompt.userChoice
    if (outcome === 'accepted') {
      setIsInstalled(true)
      setDeferredPrompt(null)
      return true
    }
    return false
  }

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  }
}

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall()
  const [showIOSGuide, setShowIOSGuide] = useState(false)

  if (isInstalled) return null

  if (isInstallable) {
    return (
      <button type="button" className="btn-sm" onClick={() => void install()}>
        Install App
      </button>
    )
  }

  if (isIOS) {
    return (
      <>
        <button type="button" className="btn-sm" onClick={() => setShowIOSGuide(true)}>
          Install iOS App
        </button>
        {showIOSGuide && (
          <div className="modal-backdrop" onClick={() => setShowIOSGuide(false)}>
            <div className="card modal-panel" style={{ maxWidth: '420px' }} onClick={e => e.stopPropagation()}>
              <h3 style={{ marginBottom: '0.6rem' }}>Install LoRA Commons on iOS</h3>
              <p className="muted" style={{ fontSize: '0.9rem', marginBottom: '1rem' }}>
                1. Tap the <strong>Share</strong> icon in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button type="button" className="btn-sm" onClick={() => setShowIOSGuide(false)}>
                Close
              </button>
            </div>
          </div>
        )}
      </>
    )
  }

  return null
}

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  )

  useEffect(() => {
    const goOnline = () => setIsOnline(true)
    const goOffline = () => setIsOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
    }
  }, [])

  if (isOnline) return null

  return (
    <div
      style={{
        position: 'fixed',
        bottom: '1rem',
        left: '1rem',
        zIndex: 90,
        padding: '0.55rem 0.9rem',
        borderRadius: '10px',
        background: 'var(--cd-surface)',
        border: '1px solid var(--cd-gold)',
        color: 'var(--cd-gold)',
        fontSize: '0.8rem',
        boxShadow: 'var(--cd-shadow)',
      }}
    >
      Offline Mode — Showing cached library & manifest data
    </div>
  )
}
