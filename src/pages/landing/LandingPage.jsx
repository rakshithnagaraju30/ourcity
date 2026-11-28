import { lazy, Suspense, useState } from 'react'
import OurCityWordmark from '../../components/OurCityWordmark'
import ReportFromPhone from '../../components/ReportFromPhone'
import { BinIcon, CameraIcon, CheckIcon, NavigationIcon, PinIcon, ShieldIcon } from '../../components/icons'
import { useCities } from '../../hooks/useCity'
import { useWards } from '../../hooks/useWards'
import { DEFAULT_CITY_SLUG } from '../../lib/region'
import { rankWards } from '../../lib/wardRanking'
import CityOutline from './CityOutline'
import './landing.css'

const LandingMap = lazy(() => import('./LandingMap'))
const coverage = [
  { slug: 'delhi', name: 'Delhi' },
  { slug: 'mumbai', name: 'Mumbai' },
]

function Arrow({ external = false }) {
  return <span aria-hidden="true">{external ? '↗' : '→'}</span>
}

function SectionHeading({ label, id, children }) {
  return <div className="oc-section-heading">
    <p className="oc-label">{label}</p>
    <h2 id={id}>{children}</h2>
  </div>
}

function Header({ mapHref, leaderboardHref }) {
  const [expanded, setExpanded] = useState(false)
  return <header className="oc-header">
    <a className="oc-skip" href="#main-content">Skip to content</a>
    <div className="oc-container oc-header-inner">
      <OurCityWordmark className="oc-wordmark" />
      <nav id="landing-navigation" aria-label="Main navigation" className={`oc-nav${expanded ? ' is-open' : ''}`} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          setExpanded(false)
          document.getElementById('landing-menu-button')?.focus()
        }
      }}>
        <a href={mapHref} onClick={() => setExpanded(false)}>Community Map</a>
        <a href="#how-it-works" onClick={() => setExpanded(false)}>How It Works</a>
        <a href={leaderboardHref} onClick={() => setExpanded(false)}>Ward Leaderboard</a>
        <a href="#awareness" onClick={() => setExpanded(false)}>Awareness</a>
        <a href="/office" onClick={() => setExpanded(false)}>Ward Office</a>
      </nav>
      <div className="oc-header-actions">
        <a className="oc-button oc-button-primary oc-header-cta" href={mapHref}>Open Map <Arrow external /></a>
        <button id="landing-menu-button" type="button" className="oc-menu-button" aria-expanded={expanded}
          aria-controls="landing-navigation" onClick={() => setExpanded((value) => !value)}>{expanded ? 'Close' : 'Menu'}</button>
      </div>
    </div>
  </header>
}

const steps = [
  { title: 'Report', Icon: CameraIcon, body: 'Take a photo on your phone and pin the spot with GPS.' },
  { title: 'Find', Icon: PinIcon, body: 'Cleanup crews see the report in their working ward and get driving directions.' },
  { title: 'Clean', Icon: BinIcon, body: 'An authorized worker clears the waste and uploads a photo with GPS.' },
  { title: 'Verify', Icon: CheckIcon, body: 'Compare the photos, confirm the cleanup, or flag a problem.' },
]

function Workflow() {
  return <section id="how-it-works" className="oc-section oc-container" aria-labelledby="oc-workflow-title">
    <SectionHeading id="oc-workflow-title" label="How it works">From a garbage spot to a cleaner street.</SectionHeading>
    <ol className="oc-steps">
      {steps.map(({ title, Icon, body }) => <li key={title}>
        <div className="oc-step-icon"><Icon className="size-6" /></div>
        <h3>{title}</h3>
        <p>{body}</p>
      </li>)}
    </ol>
  </section>
}

function Evidence({ resolvedHref }) {
  const [position, setPosition] = useState(50)
  const image = `${import.meta.env.BASE_URL}landing/cleanup-comparison.webp`
  return <section className="oc-section oc-evidence" aria-labelledby="oc-evidence-title">
    <div className="oc-container oc-evidence-grid">
      <figure className="oc-comparison" aria-label="Illustration of litter beside a Delhi curb before and after cleaning">
        <div className="oc-comparison-image" style={{ '--position': `${position}%` }}>
          <div className="oc-before" aria-hidden="true"><img src={image} alt="" loading="lazy" decoding="async" /></div>
          <div className="oc-after" aria-hidden="true"><img src={image} alt="" loading="lazy" decoding="async" /></div>
          <span className="oc-photo-label oc-photo-before">Before</span>
          <span className="oc-photo-label oc-photo-after">After</span>
          <span className="oc-photo-divider" aria-hidden="true"><span>‹ ›</span></span>
          <input type="range" min="0" max="100" value={position} aria-label="Compare the example before and after photos"
            aria-valuetext={`${100 - position}% after`} onChange={(event) => setPosition(Number(event.target.value))} />
        </div>
        <figcaption><span>Illustrative example</span><span>Drag to compare</span></figcaption>
      </figure>
      <div className="oc-evidence-copy">
        <SectionHeading id="oc-evidence-title" label="Cleanup verification">Every cleanup has evidence.</SectionHeading>
        <p>When a crew submits proof, the report shows the original photo alongside the cleanup photo and location. It also shows whether the cleanup is awaiting verification or has been verified.</p>
        <ul className="oc-checklist">
          <li><CheckIcon className="size-5" /> Confirm that the same spot is clean.</li>
          <li><ShieldIcon className="size-5" /> Flag a wrong location, remaining waste, or unclear proof.</li>
        </ul>
        <p>Rejected cleanups reopen the report and return it to the crew’s task list.</p>
        <a className="oc-link" href={resolvedHref}>See resolved spots <Arrow /></a>
      </div>
    </div>
  </section>
}

function Experiences({ mapHref }) {
  return <section className="oc-section oc-container" aria-labelledby="oc-experiences-title">
    <SectionHeading id="oc-experiences-title" label="Who it helps">One platform, three connected experiences.</SectionHeading>
    <div className="oc-experiences">
      <article><PinIcon className="size-6" /><h3>Residents</h3>
        <p>Report waste or a missed collection, follow the spot on the map, and check cleanup evidence.</p>
        <a className="oc-link" href={mapHref}>Explore Community Map <Arrow /></a>
      </article>
      <article><NavigationIcon className="size-6" /><h3>Cleanup crews and drivers</h3>
        <p>Find ward tasks, get driving directions, and sign in with an office-issued account to submit cleanup proof.</p>
        <a className="oc-link" href={`${import.meta.env.BASE_URL}downloads/ourcity-cleanup-driver.apk`} download>Download Cleanup Driver App <Arrow /></a>
      </article>
      <article><ShieldIcon className="size-6" /><h3>Ward offices and departments</h3>
        <p>Manage assignments, review evidence and complaints, and monitor unresolved reports.</p>
        <a className="oc-link" href="/office">Access Ward Office <Arrow /></a>
      </article>
    </div>
  </section>
}

function Recurring({ slug }) {
  return <section className="oc-container oc-recurring-wrap" aria-labelledby="oc-recurring-title">
    <div className="oc-recurring">
      <div className="oc-recurring-copy">
        <SectionHeading id="oc-recurring-title" label="Recurring hotspots">A clean street should stay clean.</SectionHeading>
        <p>OurCity links repeat reports at the same location, so ward teams can see where waste keeps returning and investigate the cause.</p>
        <ol className="oc-lifecycle">
          {['Reported', 'Cleaned', 'Garbage returns', 'Recurring hotspot'].map((step) => <li key={step}>{step}</li>)}
        </ol>
        <a className="oc-link" href={`/chronic/${slug}`}>Explore recurring spots <Arrow /></a>
      </div>
      <div className="oc-recurring-map"><CityOutline slug={slug} inverse /></div>
    </div>
  </section>
}

function CityInsights({ city, wards, slug, leaderboardHref }) {
  const [leadingWard] = rankWards(wards?.features ?? [], null, 'unresolved')
  const links = [
    [leaderboardHref, 'Ward leaderboard', 'Compare unresolved reports by ward and see where cleanup is needed.'],
    [`/missed-collection-analytics?city=${slug}`, 'Missed collection analytics', 'See which wards have reported gaps in door-to-door collection.'],
    ['/analytics', 'City and ward performance', 'Explore public summaries of reports, resolutions and ward performance.'],
  ]
  return <section className="oc-section oc-container oc-insights" aria-labelledby="oc-insights-title">
    <div>
      <SectionHeading id="oc-insights-title" label="Public data">Understand your city’s cleanliness.</SectionHeading>
      {leadingWard?.count > 0 && <a className="oc-ward-preview" href={`/map?city=${slug}&ward=${encodeURIComponent(leadingWard.ward.properties.code)}`}>
        <PinIcon className="size-5" />
        <span>
          <strong>{leadingWard.ward.properties.name} · {city.name}</strong>
          <span>{leadingWard.count.toLocaleString('en-IN')} unresolved reports in this ward</span>
        </span>
        <Arrow external />
      </a>}
    </div>
    <ul>{links.map(([href, title, body]) => <li key={href}>
      <a href={href}><span><strong>{title}</strong><span>{body}</span></span><Arrow external /></a>
    </li>)}</ul>
  </section>
}

function CityCoverage({ cities }) {
  return <section className="oc-section oc-coverage" aria-labelledby="oc-coverage-title">
    <div className="oc-container">
      <SectionHeading id="oc-coverage-title" label="Ward map coverage">Explore supported cities.</SectionHeading>
      <div className="oc-cities">{coverage.map(({ slug, name }) => <a key={slug} href={`/map?city=${slug}`} className="oc-city-card">
        <div className="oc-city-image"><CityOutline slug={slug} /></div>
        <div><span><strong>{cities.find((city) => city.slug === slug)?.name ?? name}</strong><span>Explore ward map</span></span><Arrow external /></div>
      </a>)}</div>
    </div>
  </section>
}

function Awareness() {
  return <section id="awareness" className="oc-section oc-container oc-awareness" aria-labelledby="oc-awareness-title">
    <SectionHeading id="oc-awareness-title" label="Community responsibility">A cleaner street starts with everyday habits.</SectionHeading>
    <ul>
      <li><strong>Sort at home.</strong> Keep wet and dry waste separate for collection.</li>
      <li><strong>Use designated collection points.</strong> Keep waste off roadsides, footpaths and drains.</li>
      <li><strong>Look after shared spaces.</strong> Report a problem when you see it and help verify the cleanup.</li>
    </ul>
  </section>
}

function Footer({ mapHref }) {
  return <>
    <section className="oc-closing" aria-labelledby="oc-closing-title">
      <div className="oc-container">
        <h2 id="oc-closing-title">Your City. Your Responsibility. <span>OurCity.</span></h2>
        <p>Every reported spot is a step towards cleaner streets and more accountable communities.</p>
        <a className="oc-button oc-button-primary" href={mapHref}>Open Community Map <Arrow /></a>
      </div>
    </section>
    <footer className="oc-footer">
      <div className="oc-container">
        <OurCityWordmark className="oc-wordmark" />
        <nav aria-label="Footer navigation">
          <a href={mapHref}>Community Map</a><a href="/work/">Worker Portal</a><a href="/office">Ward Office</a>
          <a href="https://github.com/rakshithnagaraju30/ourcity">Project on GitHub <Arrow external /></a>
        </nav>
        <details>
          <summary>Reporting privacy</summary>
          <p>Public reports are anonymous. Submitted photos and report locations are visible on the community map. A device identifier helps prevent duplicate votes.</p>
        </details>
      </div>
    </footer>
  </>
}

export default function LandingPage() {
  const { city, cities, choose, error } = useCities({ syncUrl: false })
  const { wards, outline } = useWards(city)
  const reportCity = city ?? coverage.find(({ slug }) => slug === DEFAULT_CITY_SLUG)
  const slug = encodeURIComponent(reportCity.slug)
  const mapHref = `/map?city=${slug}`
  const leaderboardHref = `/leaderboard?city=${slug}`

  return <div className="oc-landing">
    <Header mapHref={mapHref} leaderboardHref={leaderboardHref} />
    <main id="main-content" tabIndex={-1}>
      <section className="oc-hero" aria-labelledby="oc-hero-title">
        <div className="oc-container oc-hero-inner">
          <div className="oc-hero-copy">
            <p className="oc-label">Community-powered waste management</p>
            <h1 id="oc-hero-title">Report a garbage spot.<br /><span>Track its cleanup.</span></h1>
            <p>Use your phone to report garbage with a photo and GPS location. Follow the spot on your ward map and see the cleanup proof when the work is done.</p>
            <div className="oc-hero-actions">
              <a href={mapHref} className="oc-button oc-button-primary">Open Community Map <Arrow /></a>
              <a href={`${mapHref}&report=1`} className="oc-button oc-button-outline oc-mobile-report"><CameraIcon className="size-5" /> Report a Spot</a>
              <ReportFromPhone city={reportCity} label="Scan to Report" className="oc-button oc-button-outline oc-desktop-report" />
            </div>
          </div>
          <Suspense fallback={<div className="oc-map-frame oc-preview-placeholder" role="status">Loading the community map…</div>}>
            <LandingMap city={city} cities={cities} choose={choose} mapHref={mapHref} cityError={error} wards={wards} outline={outline} />
          </Suspense>
        </div>
      </section>
      <Workflow />
      <Evidence resolvedHref={`${mapHref}&status=cleared`} />
      <Experiences mapHref={mapHref} />
      <Recurring slug={slug} />
      <CityInsights city={city} wards={wards} slug={slug} leaderboardHref={leaderboardHref} />
      <CityCoverage cities={cities} />
      <Awareness />
      <Footer mapHref={mapHref} />
    </main>
  </div>
}
