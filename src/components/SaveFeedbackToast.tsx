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
      ? 'border-[#b96858]/55'
      : message.tone === 'warning'
        ? 'border-[#c89f54]/55'
        : 'border-[#c2a266]/35';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-5 z-40 flex justify-center px-5 pb-[env(safe-area-inset-bottom)]"
      data-testid="save-feedback-toast"
      data-tone={message.tone}
    >
      <div
        role={isError ? 'alert' : 'status'}
        aria-live={isError ? 'assertive' : 'polite'}
        className={`pointer-events-auto flex w-full max-w-[420px] items-start justify-between gap-4 border ${borderClass} bg-[#0e0d0b]/96 px-4 py-3 text-[#f2ebdc] shadow-[0_14px_38px_rgba(0,0,0,0.72)] backdrop-blur-sm animate-toast-in`}
      >
        <div className="min-w-0 flex-1">
          <p className="font-editorial text-[15.5px] leading-snug tracking-[0.015em] text-[#f2ebdc]">
            {message.text}
          </p>
          {message.detail && (
            <p className="mt-0.5 font-editorial text-[13.5px] leading-snug text-[#a99f8c]">
              {message.detail}
            </p>
          )}
        </div>

        {message.dismissible && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Cerrar notificación"
            className="press-feedback -mr-1 -mt-1 inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center text-[#a19784] hover:text-[#f2ebdc] focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#c2a266]"
          >
            <X className="h-4 w-4 stroke-[1.5]" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
