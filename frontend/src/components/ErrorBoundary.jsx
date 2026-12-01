/**
 * ErrorBoundary — wraps each Cesium layer so a crash in one layer
 * doesn't take down the entire globe UI.
 *
 * `silent` layers used to disappear without a trace (that is how a broken
 * aircraft layer went unnoticed in October 2026). Now every caught error is
 * reported to Google Analytics as an `exception` event, and silent layers
 * show a small dismissible notice with a reload button instead of nothing.
 */
import React from 'react';

const LABELS = {
  AircraftLayer: 'Aircraft', ShipLayer: 'Warships', DangerZoneLayer: 'Danger zones',
  NewsLayer: 'News pins', ConflictLayer: 'Conflict events', FIRMSLayer: 'Fires',
  MilitaryBasesLayer: 'Military bases', CameraLayer: 'Cameras',
};

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null, dismissed: false };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    const name = this.props.name || 'Layer';
    console.error('[ErrorBoundary]', name, error, info?.componentStack);
    try {
      window.gtag?.('event', 'exception', {
        description: `${name}: ${String(error?.message || error).slice(0, 120)}`,
        fatal: false,
      });
    } catch { /* analytics optional */ }
  }

  render() {
    const { error, dismissed } = this.state;
    if (!error) return this.props.children;
    const label = LABELS[this.props.name] || this.props.name || 'A map layer';

    if (this.props.silent) {
      if (dismissed) return null;
      return (
        <div
          role="status"
          className="hud-panel fixed bottom-24 left-4 z-[45] px-3 py-2 flex items-center gap-3 font-sans text-[12px]"
          style={{ borderLeft: '3px solid #f87171' }}
        >
          <span className="text-slate-200">{label} could not be displayed.</span>
          <button type="button" onClick={() => window.location.reload()} className="text-hud-green hover:text-white font-medium">
            Reload
          </button>
          <button type="button" aria-label="Dismiss" onClick={() => this.setState({ dismissed: true })} className="text-hud-muted hover:text-white">
            ✕
          </button>
        </div>
      );
    }

    return (
      <div
        className="hud-panel fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2 max-w-xs text-center font-sans text-[12px] text-red-300"
        style={{ borderLeft: '3px solid #f87171' }}
      >
        ⚠ {label} error — reload to retry
        <br />
        <span className="text-red-400/70 text-[11px]">{error.message}</span>
      </div>
    );
  }
}

export default ErrorBoundary;
