import { useRef, useState } from 'react'
import { XIcon } from './icons'

export default function ReportFromPhone({ city, className, label = 'Report from your phone' }) {
  const dialogRef = useRef(null)
  const [qr, setQr] = useState(null)
  const url = new URL('/map', window.location.origin)
  url.searchParams.set('city', city.slug)
  url.searchParams.set('report', '1')
  const reportLink = url.href
  const currentQr = qr?.link === reportLink ? qr : null

  async function open() {
    dialogRef.current.showModal()
    if (currentQr?.image) return
    setQr(null)
    try {
      const { default: QRCode } = await import('qrcode')
      const image = await QRCode.toDataURL(reportLink, { width: 252, margin: 4 })
      setQr({ link: reportLink, image })
    } catch {
      setQr({ link: reportLink, image: null })
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={open}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-5">
          <rect x="6" y="2" width="12" height="20" rx="2" />
          <path d="M6 5h12M6 19h12" />
        </svg>
        {label}
      </button>
      <dialog ref={dialogRef} aria-labelledby="phone-report-title"
        className="pointer-events-auto fixed inset-auto right-5 bottom-24 m-0 w-[min(22rem,calc(100vw-2.5rem))] max-h-[calc(100dvh-7rem)] overflow-auto rounded-3xl bg-brand-deep p-6 text-white shadow-2xl backdrop:bg-slate-950/30">
        <form method="dialog" className="absolute right-3 top-3">
          <button aria-label="Close QR code" className="flex size-9 items-center justify-center rounded-full hover:bg-brand-blue"><XIcon /></button>
        </form>
        <h2 id="phone-report-title" className="pr-9 text-xl font-bold">Report from your phone</h2>
        <p className="mt-2 text-sm text-slate-300">Scan the QR code with your phone’s camera to start a report in {city.name}.</p>
        <div className="mx-auto my-5 flex aspect-square w-full max-w-[252px] items-center justify-center overflow-hidden rounded-2xl bg-white text-center text-sm text-slate-700">
          {currentQr?.image
            ? <img src={currentQr.image} width="252" height="252" alt="QR code to open the OurCity report form" />
            : <p role="status" className="p-4">{currentQr ? 'Use the link below to open the report form.' : 'Preparing QR code…'}</p>}
        </div>
        <a href={reportLink} className="block text-center text-sm font-medium text-brand-light underline underline-offset-4">Open report form</a>
      </dialog>
    </>
  )
}
