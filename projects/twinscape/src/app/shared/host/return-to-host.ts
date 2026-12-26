/** The host's confirm dialog, raised over a window event so Twinscape needn't import IoTility code. */
interface HostDialogRequest {
  handled: boolean;
  config: {
    type: 'question';
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
  };
  respond: (confirmed: boolean) => void;
}

const RETURN_DIALOG: HostDialogRequest['config'] = {
  type: 'question',
  title: 'Return to IoTility?',
  message: 'Are you sure you want to leave Twinscape and return to IoTility?',
  confirmText: 'Back to IoTility',
  cancelText: 'Stay in Twinscape',
};

/** Asks before leaving Twinscape; falls back to the browser's confirm when no host answers the event. */
export function confirmReturnToHost(view: Window | null): Promise<boolean> {
  if (!view) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const detail: HostDialogRequest = { handled: false, config: RETURN_DIALOG, respond: resolve };
    view.dispatchEvent(new CustomEvent('iotility:feedback-dialog', { detail }));
    if (!detail.handled) resolve(view.confirm(RETURN_DIALOG.message));
  });
}
