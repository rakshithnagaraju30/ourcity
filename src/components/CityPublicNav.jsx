import OurCityWordmark from './OurCityWordmark'

export default function CityPublicNav({ slug, current }) {
  const city = encodeURIComponent(slug)
  const links = [
    ['Community map', `/map?city=${city}`],
    ['City analytics', `/analytics/${city}`],
    ['Recurring spots', `/chronic/${city}`],
    ['All cities', '/analytics'],
  ]
  return (
    <nav aria-label="Public information" className="mb-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-brand-border pb-4 text-sm">
      <OurCityWordmark className="w-28" />
      {links.map(([label, href]) => <a key={href} href={href} aria-current={current === label ? 'page' : undefined}
        className={current === label ? 'font-semibold text-brand-deep' : 'text-brand-blue underline underline-offset-4'}>{label}</a>)}
    </nav>
  )
}
