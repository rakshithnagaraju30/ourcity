export default function CityPublicNav({ slug, current }) {
  const city = encodeURIComponent(slug)
  const links = [
    ['Community map', `/?city=${city}`],
    ['City analytics', `/analytics/${city}`],
    ['Recurring spots', `/chronic/${city}`],
    ['All cities', '/analytics'],
  ]
  return (
    <nav aria-label="Public information" className="mb-6 flex flex-wrap gap-x-5 gap-y-2 border-b border-slate-200 pb-4 text-sm">
      {links.map(([label, href]) => <a key={href} href={href} aria-current={current === label ? 'page' : undefined}
        className={current === label ? 'font-semibold text-slate-900' : 'text-sky-800 underline underline-offset-4'}>{label}</a>)}
    </nav>
  )
}
