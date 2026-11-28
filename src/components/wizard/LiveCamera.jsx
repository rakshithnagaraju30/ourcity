import { useEffect, useRef, useState } from 'react'

export default function LiveCamera({ canCapture, onCapture }) {
  const videoRef = useRef(null)
  const [status, setStatus] = useState('starting')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    let stream
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        if (!active) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        const video = videoRef.current
        const track = stream.getVideoTracks()[0]
        const zoom = track?.getCapabilities?.().zoom
        if (zoom && zoom.min <= 1 && zoom.max >= 1) {
          await track.applyConstraints({ advanced: [{ zoom: 1 }] }).catch(() => {})
        }
        if (!active) return
        video.muted = true
        video.srcObject = stream
        await video.play()
        if (active) setStatus('ready')
      } catch {
        if (active) setStatus('unavailable')
      }
    }
    start()
    return () => {
      active = false
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [attempt])

  function capture() {
    if (!canCapture || status !== 'ready') return
    const video = videoRef.current
    if (!video?.videoWidth) return
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight))
    canvas.width = Math.round(video.videoWidth * scale)
    canvas.height = Math.round(video.videoHeight * scale)
    const context = canvas.getContext('2d')
    if (!context) {
      setStatus('unavailable')
      return
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    setStatus('capturing')
    canvas.toBlob((blob) => {
      if (videoRef.current !== video) return
      if (blob) onCapture(new File([blob], 'report.jpg', { type: blob.type }))
      else setStatus('unavailable')
    }, 'image/jpeg', 0.9)
  }

  return (
    <div className="overflow-hidden rounded-2xl bg-slate-950 text-white">
      <div className="relative">
        <video ref={videoRef} autoPlay playsInline muted aria-label="Live camera preview"
          className="aspect-[4/5] max-h-[52dvh] w-full object-contain" />
        {status === 'starting' && <p role="status" className="absolute inset-0 grid place-items-center text-sm">Opening camera…</p>}
        {status === 'unavailable' && <p role="status" className="absolute inset-0 grid place-items-center px-6 text-center text-sm">Allow camera access in your browser, then try again.</p>}
        <span className="absolute bottom-3 right-3 rounded-full bg-slate-950/80 px-3 py-1 text-xs font-semibold">1×</span>
      </div>
      <div className="flex flex-wrap justify-center gap-3 p-4">
        <button type="button" onClick={capture} disabled={status !== 'ready' || !canCapture}
          aria-label="Take photo" className="relative grid size-16 place-items-center rounded-full border-2 border-white p-1 disabled:opacity-40">
          <span aria-hidden="true" className="size-full rounded-full bg-white" />
        </button>
        {status === 'unavailable' && <button type="button" onClick={() => { setStatus('starting'); setAttempt((value) => value + 1) }} className="px-2 text-sm font-medium underline">Retry camera</button>}
      </div>
    </div>
  )
}
