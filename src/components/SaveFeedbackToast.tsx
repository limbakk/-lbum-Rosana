import { X } from 'lucide-react';
import type { UploadFeedbackMessage } from '../types/album';

interface SaveFeedbackToastProps {
  message: UploadFeedbackMessage | null;
  onDismiss: () => void;
}

export function SaveFeedbackToast({ message, onDismiss }: SaveFeedbackToastProps) {
  if (!message) {
    return null;
  }

  const isError = message.tone === 'error' || message.tone === 'warning';
  const borderClass =
    message.tone === 'error'
      ? 'border-danger-border/55'
      : message.tone === 'warning'
        ? 'border-warning/55'
        : 'border-accent/35';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-5 pb-[env(safe-area-inset-bottom)]"
      data-testid="save-feedback-toast"
      data-tone={message.tone}
    >
      <div
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        className={`pointer-events-auto flex w-full max-w-[420px] items-start justify-between gap-4 border ${borderClass} bg-surface/96 px-4 py-3 text-ink shadow-[0_14px_38px_var(--theme-shadow)] backdrop-blur-sm animate-toast-in`}
      >
        <div className="min-w-0 flex-1">
          <p className="font-editorial text-[15.5px] leading-snug tracking-[0.015em] text-ink">
            {message.text}
          </p>
          {message.detail && (
            <p className="mt-0.5 font-editorial text-[13.5px] leading-snug text-ink-muted">
              {message.detail}
            </p>
          )}
          {message.actionLabel && message.onAction && (
            <button
              type="button"
              onClick={message.onAction}
              data-testid="toast-action-btn"
              className="press-feedback mt-2.5 inline-flex min-h-[34px] items-center border border-accent/45 bg-transparent px-3.5 py-1 font-editorial text-[13.5px] tracking-[0.04em] text-accent transition-colors hover:border-accent/80 hover:bg-accent/10 focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {message.actionLabel}
            </button>
          )}
        </div>

        {message.dismissible && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Cerrar notificación"
            className="press-feedback -mr-1 -mt-1 inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center text-ink-muted hover:text-ink focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <X className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
