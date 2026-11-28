import { useEffect, useRef } from 'react'
import { CheckIcon } from './icons'

// Dropdown under the top bar listing the cities the app covers.
export default function CityPicker({ cities, currentSlug, onChoose, onClose }) {
  const listRef = useRef(null)

  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"], button')?.focus()
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <>
      {/* Tap anywhere else to close. */}
      <button type="button" aria-label="Close city list" tabIndex={-1} onClick={onClose} className="fixed inset-0 z-[15] cursor-default" />
      <div
        id="city-picker"
        ref={listRef}
        className="relative z-[16] mx-4 mt-2 w-auto max-w-xs overflow-hidden rounded-xl border border-neutral-200 bg-white p-1 shadow-lg"
      >
        <p className="px-3 pt-2 pb-1 text-xs text-neutral-400">Choose a city</p>
        <ul>
          {cities.map((c) => {
            const current = c.slug === currentSlug
            return (
              <li key={c.slug}>
                <button
                  type="button"
                  aria-current={current}
                  onClick={() => {
                    onChoose(c.slug)
                    onClose()
                  }}
                  className={`flex h-12 w-full items-center justify-between rounded-lg px-3 text-left text-base ${
                    current ? 'font-medium text-neutral-900' : 'text-neutral-900 hover:bg-neutral-50'
                  }`}
                >
                  {c.name}
                  {current && <CheckIcon className="size-5 text-neutral-900" />}
                </button>
              </li>
            )
          })}
        </ul>
      </div>
    </>
  )
}
