export default function OurCityWordmark({ className = 'w-36' }) {
  return (
    <a href="/" aria-label="OurCity home" className={`inline-block shrink-0 ${className}`}>
      <img src={`${import.meta.env.BASE_URL}brand/ourcity-wordmark.png`} alt="OurCity" width="570" height="164" className="block h-auto w-full" />
    </a>
  )
}
