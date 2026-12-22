import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-indicator"
      className="pointer-events-none fixed bottom-4 left-4 z-40 inline-flex items-center gap-2 border border-accent/45 bg-surface/95 px-3.5 py-2 font-editorial text-[13.5px] text-ink-soft shadow-[0_10px_28px_var(--theme-shadow)] backdrop-blur-sm"
    >
      <WifiOff className="h-3.5 w-3.5 stroke-[1.5] text-accent" aria-hidden="true" />
      <span>Sin conexión — usando tu álbum local</span>
    </div>
  );
}
