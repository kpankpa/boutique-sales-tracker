export default function BrandLoader({ label = 'Loading Sneakwise', fullScreen = false, compact = false }) {
  const className = [
    'brand-loader',
    fullScreen ? 'brand-loader-full' : '',
    compact ? 'brand-loader-compact' : ''
  ].filter(Boolean).join(' ');

  return (
    <div className={className} role="status" aria-live="polite">
      <img className="brand-loader-logo" src="/sneakwise-Logo-nobg.png" alt="" />
      <span className="brand-loader-label">{label}</span>
      <span className="brand-loader-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </div>
  );
}
