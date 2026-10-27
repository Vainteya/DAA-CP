// Application shell and routing.
//
// Seven pages, each with its own URL, so a particular result can be linked to
// and the browser's back button behaves the way people expect.

import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, Link, useLocation } from 'react-router-dom';

import { SNAPPY_SPRING } from './components/sys/motion';
import { ScrambleText } from './components/sys/ScrambleText';
import { engineStatus } from './components/sys/SysMeta';
import { RunsProvider, useRuns } from './lib/RunsProvider';
import { formatNumber } from './lib/format';
import { AlgorithmsPage } from './pages/AlgorithmsPage';
import { CompressPage } from './pages/CompressPage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RestorePage } from './pages/RestorePage';
import { ResultsPage } from './pages/ResultsPage';
import { VisualizerPage } from './pages/VisualizerPage';

const NAV_ITEMS = [
  { to: '/', label: 'Home' },
  { to: '/compress', label: 'Compress' },
  { to: '/results', label: 'Results' },
  { to: '/restore', label: 'Restore' },
  { to: '/visualizer', label: 'Visualizer' },
  { to: '/algorithms', label: 'How it works' },
  { to: '/history', label: 'History' },
];

type Theme = 'light' | 'dark' | null;

function readStoredTheme(): Theme {
  try {
    const stored = localStorage.getItem('compression-lab-theme');
    return stored === 'light' || stored === 'dark' ? stored : null;
  } catch {
    return null;
  }
}

function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    if (theme === null) {
      delete document.documentElement.dataset.theme;
    } else {
      document.documentElement.dataset.theme = theme;
    }
    try {
      if (theme === null) {
        localStorage.removeItem('compression-lab-theme');
      } else {
        localStorage.setItem('compression-lab-theme', theme);
      }
    } catch {
      // Storage can be unavailable; the toggle still works for this visit.
    }
  }, [theme]);

  // Starts from whatever is on screen now, so the first click always flips it.
  const showingDark =
    theme === 'dark' ||
    (theme === null && window.matchMedia?.('(prefers-color-scheme: dark)').matches);

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={() => setTheme(showingDark ? 'light' : 'dark')}
      aria-label={showingDark ? 'Switch to light theme' : 'Switch to dark theme'}
      title={showingDark ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {showingDark ? (
          <>
            <circle cx="12" cy="12" r="4.2" fill="currentColor" />
            <g stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6" />
            </g>
          </>
        ) : (
          <path
            d="M20 14.2A8.4 8.4 0 1 1 9.8 4a6.9 6.9 0 0 0 10.2 10.2Z"
            fill="currentColor"
          />
        )}
      </svg>
    </button>
  );
}

function BrandMark() {
  return (
    <Link className="brand" to="/">
      {/* An orange block and three falling bars: a file, then the same file compressed. */}
      <svg
        className="brand__mark"
        width="22"
        height="22"
        viewBox="0 0 22 22"
        fill="none"
        aria-hidden="true"
      >
        <rect width="22" height="22" fill="var(--accent)" />
        <rect x="4" y="5" width="4" height="12" fill="var(--ink)" />
        <rect x="9" y="8" width="4" height="9" fill="var(--ink)" />
        <rect x="14" y="11" width="4" height="6" fill="var(--ink)" />
      </svg>
      <ScrambleText text="COMPRESSION.LAB" />
    </Link>
  );
}

/** The thin system strip above the menu. Every reading in it comes from the API. */
function SystemStrip() {
  const { health, runs, uploading } = useRuns();
  const engine = engineStatus(health);
  return (
    <div className="sys-strip">
      <div className="sys-strip__inner">
        <span>SYS.INT // LOSSLESS COMPRESSION LAB</span>
        <span className={`sys-strip__status sys-meta__status--${engine.tone}`}>
          <span className="sys-meta__dot" aria-hidden="true" />
          ENGINE: {engine.label}
          {health?.engineVersion ? ` · v${health.engineVersion}` : ''}
        </span>
        <span>RUNS: {formatNumber(runs.length)}</span>
        <span>{uploading ? 'JOB: RUNNING' : 'JOB: IDLE'}</span>
      </div>
    </div>
  );
}

/** Each page rises in on route change; leaving pages fade out quickly. */
function AnimatedRoutes() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={location.pathname}
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0, transition: SNAPPY_SPRING }}
        exit={{ opacity: 0, transition: { duration: 0.08 } }}
      >
        <Routes location={location}>
          <Route path="/" element={<HomePage />} />
          <Route path="/compress" element={<CompressPage />} />
          <Route path="/results" element={<ResultsPage />} />
          <Route path="/results/:runId" element={<ResultsPage />} />
          <Route path="/restore" element={<RestorePage />} />
          <Route path="/visualizer" element={<VisualizerPage />} />
          <Route path="/algorithms" element={<AlgorithmsPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <RunsProvider>
        <div className="app">
          <header className="masthead">
            <SystemStrip />
            <div className="masthead__inner">
              <BrandMark />
              <nav className="nav" aria-label="Main">
                {NAV_ITEMS.map((item, index) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    className={({ isActive }) =>
                      isActive ? 'nav__link nav__link--active' : 'nav__link'
                    }
                  >
                    <span className="nav__index" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <ScrambleText text={item.label.toUpperCase()} durationMs={360} />
                  </NavLink>
                ))}
              </nav>
              <ThemeToggle />
            </div>
          </header>

          <main className="page">
            <AnimatedRoutes />
          </main>

          <footer className="site-footer">
            <span>COMPRESSION.LAB // Huffman, LZW, LZ77, LZ77 + Huffman and a per-block adaptive codec, implemented in C++</span>
            <span>Every figure on this site is measured on your own files.</span>
          </footer>
        </div>
      </RunsProvider>
    </MotionConfig>
  );
}
