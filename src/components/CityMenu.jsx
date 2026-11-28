import FilterMenu from './FilterMenu'
import { PinIcon } from './icons'

export default function CityMenu({ cities, city, onChoose, label = 'Choose city', className, menuClassName }) {
  return <FilterMenu label={label} options={cities.map(({ slug, name }) => ({ value: slug, label: name }))}
    value={city?.slug} onChange={onChoose} includeAll={false}
    icon={<PinIcon className="size-4 shrink-0" />} className={className}
    buttonClassName="w-full" menuClassName={menuClassName ?? 'right-0 top-full mt-1 w-60 max-w-[calc(100vw-2rem)]'} />
}
