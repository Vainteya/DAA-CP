// Application shell and routing.
//
// Nine pages, each with its own URL, so a particular result can be linked to
// and the browser's back button behaves the way people expect.

import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, Link } from 'react-router-dom';

import { RunsProvider } from './lib/RunsProvider';
import { AlgorithmsPage } from './pages/AlgorithmsPage';
import { BenchmarkPage } from './pages/BenchmarkPage';
import { ComparisonPage } from './pages/ComparisonPage';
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
  { to: '/comparison', label: 'Comparison' },
  { to: '/benchmark', label: 'Benchmark' },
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
      {/* Three bars of decreasing height: a file, then the same file compressed. */}
      <svg
        className="brand__mark"
        width="20"
        height="20"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <rect x="2" y="3" width="4" height="14" rx="1.4" fill="var(--series-huffman)" />
        <rect x="8" y="6" width="4" height="11" rx="1.4" fill="var(--series-lzw)" />
        <rect x="14" y="10" width="4" height="7" rx="1.4" fill="var(--series-lz77)" />
      </svg>
      Compression Lab
    </Link>
  );
}

export function App() {
  return (
    <RunsProvider>
      <div className="app">
        <header className="masthead">
          <div className="masthead__inner">
            <BrandMark />
            <nav className="nav" aria-label="Main">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  className={({ isActive }) =>
                    isActive ? 'nav__link nav__link--active' : 'nav__link'
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
            <ThemeToggle />
          </div>
        </header>

        <main className="page">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/compress" element={<CompressPage />} />
            <Route path="/results" element={<ResultsPage />} />
            <Route path="/results/:runId" element={<ResultsPage />} />
            <Route path="/restore" element={<RestorePage />} />
            <Route path="/comparison" element={<ComparisonPage />} />
            <Route path="/benchmark" element={<BenchmarkPage />} />
            <Route path="/visualizer" element={<VisualizerPage />} />
            <Route path="/algorithms" element={<AlgorithmsPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </main>

        <footer className="site-footer">
          Compression Lab &middot; Huffman, LZW, LZ77 and LZ77 + Huffman implemented in C++ and
          measured on your own files.
        </footer>
      </div>
    </RunsProvider>
  );
}
