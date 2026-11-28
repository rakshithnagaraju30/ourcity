import { useEffect, useRef, useState } from 'react'
import { CameraIcon } from '../icons'

export default function LiveCamera({ onCapture, onOpenDeviceCamera }) {
  const videoRef = useRef(null)
  const [status, setStatus] = useState('starting')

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
  }, [])

  function capture() {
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
        {status === 'unavailable' && <p role="status" className="absolute inset-0 grid place-items-center px-6 text-center text-sm">Live preview unavailable. Open your device camera to take a photo.</p>}
      </div>
      <div className="flex flex-wrap justify-center gap-3 p-4">
        <button type="button" onClick={capture} disabled={status !== 'ready'}
          className="flex items-center gap-2 rounded-full bg-white px-5 py-3 font-semibold text-slate-900 disabled:opacity-50">
          <CameraIcon className="size-5" /> Take photo
        </button>
        {status !== 'ready' && <button type="button" onClick={onOpenDeviceCamera} className="px-2 text-sm font-medium underline">Open device camera</button>}
      </div>
    </div>
  )
}
