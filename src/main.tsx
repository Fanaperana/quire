import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ErrorBoundary } from './components/error-boundary';
import { TooltipProvider } from './components/ui';
import './index.css';
import { applyAppearance, loadAppearance, saveAppearance, stepScale } from './lib/appearance';
import { ConfirmProvider } from './lib/confirm';
import { applyTextColors, loadTextColors } from './lib/text-colors';
import { applyTheme, storedTheme } from './lib/theme';
import { ToastProvider } from './lib/toast';

applyAppearance(loadAppearance());
applyTextColors(loadTextColors());
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(storedTheme()));
// Ctrl/⌘ + = / - / 0: UI scale, saved like the Settings choice.
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const dir = e.key === '=' || e.key === '+' ? 1 : e.key === '-' ? -1 : e.key === '0' ? 0 : null;
  if (dir === null) return;
  e.preventDefault();
  saveAppearance(stepScale(loadAppearance(), dir));
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <TooltipProvider>
      <ToastProvider>
        <ConfirmProvider>
          {/* The last guard: an error outside a screen (sidebar, shell) shows a reload, not a blank window. */}
          <ErrorBoundary resetKey="" onHome={() => location.reload()} homeLabel="Reload Quire">
            <App />
          </ErrorBoundary>
        </ConfirmProvider>
      </ToastProvider>
    </TooltipProvider>
  </StrictMode>,
);
